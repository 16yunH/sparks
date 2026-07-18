import { CELESTIAL_BODIES, DEFAULT_SIMULATION_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import { getBodyCenterStatesAtTt } from "../ephemeris/planetEphemeris.js";
import { add, normalize, scale } from "../math/vector3.js";
import type { Vector3 } from "../math/vector3.js";
import {
  STANDARD_GRAVITY,
  computeJ2AccelerationContribution,
  computePointMassGravityAcceleration,
  computeThrustAcceleration
} from "./forces.js";
import { integrateDormandPrince54 } from "./integrators/dormandPrince54.js";
import {
  type BodyStateProvider,
  type DynamicsReferenceFrame,
  type IntegratorTuning,
  type PropulsionCommand,
  type SimulationState,
  type SimulatorOptions,
  type SpacecraftState,
  type TrajectoryPoint
} from "./types.js";
import { MAX_TRAJECTORY_SAMPLE_COUNT } from "./trajectoryLimits.js";

export { MAX_TRAJECTORY_SAMPLE_COUNT } from "./trajectoryLimits.js";

const DEFAULT_INTEGRATOR_TUNING: IntegratorTuning = {
  absTolerance: 1e-3,
  relTolerance: 1e-7,
  minStepSeconds: 0.01,
  maxStepSeconds: 300,
  initialStepSeconds: 1
};

interface NormalizedSimulatorOptions {
  gravitationalBodies: BodyId[];
  referenceFrame: DynamicsReferenceFrame;
  includeJ2: boolean;
  j2PoleDirections: Partial<Record<BodyId, Vector3>>;
  integrator: IntegratorTuning;
  bodyStateProvider: BodyStateProvider;
}

function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite`);
  }
}

function validateSimulationState(state: SimulationState, label: string): void {
  assertFiniteNumber(state.ttSecondsSinceJ2000, `${label}.ttSecondsSinceJ2000`);
  assertFiniteNumber(state.spacecraft.position.x, `${label}.spacecraft.position.x`);
  assertFiniteNumber(state.spacecraft.position.y, `${label}.spacecraft.position.y`);
  assertFiniteNumber(state.spacecraft.position.z, `${label}.spacecraft.position.z`);
  assertFiniteNumber(state.spacecraft.velocity.x, `${label}.spacecraft.velocity.x`);
  assertFiniteNumber(state.spacecraft.velocity.y, `${label}.spacecraft.velocity.y`);
  assertFiniteNumber(state.spacecraft.velocity.z, `${label}.spacecraft.velocity.z`);
  assertFiniteNumber(state.spacecraft.mass, `${label}.spacecraft.mass`);
  if (state.spacecraft.mass <= 0) {
    throw new Error(`${label}.spacecraft.mass must be greater than 0`);
  }
}

function validateIntegratorTuning(integrator: IntegratorTuning): void {
  assertFiniteNumber(integrator.absTolerance, "integrator.absTolerance");
  if (integrator.absTolerance <= 0) {
    throw new Error("integrator.absTolerance must be greater than 0");
  }

  assertFiniteNumber(integrator.relTolerance, "integrator.relTolerance");
  if (integrator.relTolerance < 0) {
    throw new Error("integrator.relTolerance must be at least 0");
  }

  assertFiniteNumber(integrator.minStepSeconds, "integrator.minStepSeconds");
  if (integrator.minStepSeconds <= 0) {
    throw new Error("integrator.minStepSeconds must be greater than 0");
  }

  assertFiniteNumber(integrator.maxStepSeconds, "integrator.maxStepSeconds");
  if (integrator.maxStepSeconds < integrator.minStepSeconds) {
    throw new Error("integrator.maxStepSeconds must be greater than or equal to integrator.minStepSeconds");
  }

  if (integrator.initialStepSeconds !== undefined) {
    assertFiniteNumber(integrator.initialStepSeconds, "integrator.initialStepSeconds");
    if (integrator.initialStepSeconds <= 0) {
      throw new Error("integrator.initialStepSeconds must be greater than 0");
    }
    if (
      integrator.initialStepSeconds < integrator.minStepSeconds ||
      integrator.initialStepSeconds > integrator.maxStepSeconds
    ) {
      throw new Error("integrator.initialStepSeconds must be between the minimum and maximum step sizes");
    }
  }
}

function validatePropulsionCommands(commands: readonly PropulsionCommand[]): void {
  commands.forEach((command, index) => {
    const label = `commands[${index}]`;
    if (!(["thrust", "acceleration", "impulse"] as string[]).includes(command.mode)) {
      throw new Error(`${label}.mode must be thrust, acceleration, or impulse`);
    }
    assertFiniteNumber(command.startTime, `${label}.startTime`);
    assertFiniteNumber(command.endTime, `${label}.endTime`);
    if (command.mode === "impulse" && command.endTime !== command.startTime) {
      throw new Error(`${label} impulse startTime and endTime must match`);
    }
    if (command.mode !== "impulse" && command.endTime <= command.startTime) {
      throw new Error(`${label}.endTime must be greater than startTime`);
    }

    assertFiniteNumber(command.magnitude, `${label}.magnitude`);
    if (command.magnitude < 0) {
      throw new Error(`${label}.magnitude must be at least 0`);
    }

    assertFiniteNumber(command.directionInertial.x, `${label}.directionInertial.x`);
    assertFiniteNumber(command.directionInertial.y, `${label}.directionInertial.y`);
    assertFiniteNumber(command.directionInertial.z, `${label}.directionInertial.z`);
    if (
      command.magnitude > 0 &&
      command.directionInertial.x === 0 &&
      command.directionInertial.y === 0 &&
      command.directionInertial.z === 0
    ) {
      throw new Error(`${label}.directionInertial must be non-zero when magnitude is greater than 0`);
    }

    if (command.mode === "thrust" && command.ispSeconds === undefined) {
      throw new Error(`${label}.ispSeconds is required for thrust mode`);
    }

    if (command.ispSeconds !== undefined) {
      assertFiniteNumber(command.ispSeconds, `${label}.ispSeconds`);
      if (command.ispSeconds <= 0) {
        throw new Error(`${label}.ispSeconds must be greater than 0`);
      }
    }
  });
}

function validateBodyStates(bodyStates: ReturnType<BodyStateProvider>, requestedBodyIds: readonly BodyId[]): void {
  for (const bodyId of requestedBodyIds) {
    const bodyState = bodyStates[bodyId];
    if (!bodyState) {
      throw new Error(`bodyStateProvider did not return a state for ${bodyId}`);
    }

    assertFiniteNumber(bodyState.position.x, `bodyStates.${bodyId}.position.x`);
    assertFiniteNumber(bodyState.position.y, `bodyStates.${bodyId}.position.y`);
    assertFiniteNumber(bodyState.position.z, `bodyStates.${bodyId}.position.z`);
    assertFiniteNumber(bodyState.velocity.x, `bodyStates.${bodyId}.velocity.x`);
    assertFiniteNumber(bodyState.velocity.y, `bodyStates.${bodyId}.velocity.y`);
    assertFiniteNumber(bodyState.velocity.z, `bodyStates.${bodyId}.velocity.z`);
  }
}

export class SolarSystemSimulator {
  private readonly options: NormalizedSimulatorOptions;

  constructor(options: SimulatorOptions) {
    if (options.gravitationalBodies.length === 0) {
      throw new Error("gravitationalBodies cannot be empty");
    }

    const integrator = {
      ...DEFAULT_INTEGRATOR_TUNING,
      ...options.integrator
    };
    validateIntegratorTuning(integrator);

    const analyticalPoleDirections = Object.fromEntries(
      options.gravitationalBodies.flatMap((bodyId) => {
        const pole = CELESTIAL_BODIES[bodyId].j2PoleDirectionEclipticJ2000;
        return pole ? [[bodyId, pole]] : [];
      })
    ) as Partial<Record<BodyId, Vector3>>;
    const j2PoleDirections = {
      ...(options.bodyStateProvider ? {} : analyticalPoleDirections),
      ...options.j2PoleDirections
    };

    if (options.includeJ2) {
      for (const bodyId of options.gravitationalBodies) {
        if (!CELESTIAL_BODIES[bodyId].j2) {
          continue;
        }
        const pole = j2PoleDirections[bodyId];
        if (!pole) {
          throw new Error(`j2PoleDirections.${bodyId} is required when using a custom bodyStateProvider`);
        }
        assertFiniteNumber(pole.x, `j2PoleDirections.${bodyId}.x`);
        assertFiniteNumber(pole.y, `j2PoleDirections.${bodyId}.y`);
        assertFiniteNumber(pole.z, `j2PoleDirections.${bodyId}.z`);
        if (pole.x === 0 && pole.y === 0 && pole.z === 0) {
          throw new Error(`j2PoleDirections.${bodyId} must be non-zero`);
        }
      }
    }

    this.options = {
      gravitationalBodies: options.gravitationalBodies ?? [...DEFAULT_SIMULATION_BODIES],
      referenceFrame: options.referenceFrame ?? { kind: "body-centered", originBodyId: "sun" },
      includeJ2: options.includeJ2 ?? false,
      j2PoleDirections,
      integrator,
      bodyStateProvider: options.bodyStateProvider ?? getBodyCenterStatesAtTt
    };
  }

  /**
   * Propagates a post-event state to another post-event state. Forward
   * propagation applies impulses in (currentTime, targetTime]; backwards
   * propagation reverses impulses in (targetTime, currentTime].
   */
  simulateToTime(
    currentState: SimulationState,
    targetTtSecondsSinceJ2000: number,
    commands: readonly PropulsionCommand[] = []
  ): SimulationState {
    validateSimulationState(currentState, "currentState");
    assertFiniteNumber(targetTtSecondsSinceJ2000, "targetTtSecondsSinceJ2000");
    validatePropulsionCommands(commands);

    if (targetTtSecondsSinceJ2000 === currentState.ttSecondsSinceJ2000) {
      return {
        ttSecondsSinceJ2000: currentState.ttSecondsSinceJ2000,
        spacecraft: { ...currentState.spacecraft }
      };
    }

    const segmentBoundaries = this.buildSegmentBoundaries(
      currentState.ttSecondsSinceJ2000,
      targetTtSecondsSinceJ2000,
      commands
    );
    const direction = Math.sign(targetTtSecondsSinceJ2000 - currentState.ttSecondsSinceJ2000);

    let evolvingState: SimulationState = {
      ttSecondsSinceJ2000: currentState.ttSecondsSinceJ2000,
      spacecraft: { ...currentState.spacecraft }
    };

    for (const segmentTarget of segmentBoundaries) {
      if (direction < 0) {
        // A state at an event timestamp is defined as post-event. Undo the
        // event before crossing that timestamp while propagating backwards.
        evolvingState = this.applyImpulseCommandsAtTime(evolvingState, commands, direction);
      }

      evolvingState = this.integrateSegment(evolvingState, segmentTarget, commands);

      if (direction > 0) {
        // Forward propagation owns the right-hand boundary: events in
        // (fromTime, toTime] are applied exactly once.
        evolvingState = this.applyImpulseCommandsAtTime(evolvingState, commands, direction);
      }
    }

    return evolvingState;
  }

  simulateTrajectory(
    initialState: SimulationState,
    horizonSeconds: number,
    sampleIntervalSeconds: number,
    commands: readonly PropulsionCommand[] = []
  ): TrajectoryPoint[] {
    validateSimulationState(initialState, "initialState");
    assertFiniteNumber(horizonSeconds, "horizonSeconds");
    assertFiniteNumber(sampleIntervalSeconds, "sampleIntervalSeconds");
    validatePropulsionCommands(commands);

    if (horizonSeconds < 0) {
      throw new Error("horizonSeconds must be >= 0");
    }
    if (sampleIntervalSeconds <= 0) {
      throw new Error("sampleIntervalSeconds must be > 0");
    }

    const trajectoryEndTime = initialState.ttSecondsSinceJ2000 + horizonSeconds;
    if (!Number.isFinite(trajectoryEndTime)) {
      throw new Error("trajectory end time must be finite");
    }
    const totalSteps = Math.ceil(horizonSeconds / sampleIntervalSeconds);
    if (!Number.isSafeInteger(totalSteps) || totalSteps + 1 > MAX_TRAJECTORY_SAMPLE_COUNT) {
      throw new Error(`trajectory must contain at most ${MAX_TRAJECTORY_SAMPLE_COUNT} samples`);
    }

    const sampleTimes = new Set<number>([initialState.ttSecondsSinceJ2000]);
    for (let step = 1; step <= totalSteps; step += 1) {
      const elapsed = Math.min(step * sampleIntervalSeconds, horizonSeconds);
      sampleTimes.add(initialState.ttSecondsSinceJ2000 + elapsed);
    }
    for (const command of commands) {
      if (
        command.mode === "impulse" &&
        command.startTime > initialState.ttSecondsSinceJ2000 &&
        command.startTime <= trajectoryEndTime
      ) {
        sampleTimes.add(command.startTime);
      }
    }
    if (sampleTimes.size > MAX_TRAJECTORY_SAMPLE_COUNT) {
      throw new Error(`trajectory must contain at most ${MAX_TRAJECTORY_SAMPLE_COUNT} samples including impulses`);
    }

    const orderedSampleTimes = [...sampleTimes].sort((left, right) => left - right);
    const points: TrajectoryPoint[] = [
      {
        ttSecondsSinceJ2000: initialState.ttSecondsSinceJ2000,
        spacecraft: { ...initialState.spacecraft }
      }
    ];
    let current = initialState;
    for (const sampleTime of orderedSampleTimes.slice(1)) {
      current = this.simulateToTime(current, sampleTime, commands);
      points.push({
        ttSecondsSinceJ2000: current.ttSecondsSinceJ2000,
        spacecraft: { ...current.spacecraft }
      });
    }

    return points;
  }

  private buildSegmentBoundaries(fromTime: number, toTime: number, commands: readonly PropulsionCommand[]): number[] {
    const direction = Math.sign(toTime - fromTime);
    const boundaries = new Set<number>([toTime]);

    for (const command of commands) {
      if (direction > 0) {
        if (command.startTime > fromTime && command.startTime < toTime) {
          boundaries.add(command.startTime);
        }
        if (command.endTime > fromTime && command.endTime < toTime) {
          boundaries.add(command.endTime);
        }
      } else {
        if (command.startTime < fromTime && command.startTime > toTime) {
          boundaries.add(command.startTime);
        }
        if (command.endTime < fromTime && command.endTime > toTime) {
          boundaries.add(command.endTime);
        }
      }
    }

    return [...boundaries].sort((a, b) => direction * (a - b));
  }

  private integrateSegment(
    currentState: SimulationState,
    segmentTargetTime: number,
    commands: readonly PropulsionCommand[]
  ): SimulationState {
    if (segmentTargetTime === currentState.ttSecondsSinceJ2000) {
      return currentState;
    }

    this.assertPropellantAvailableForSegment(currentState, segmentTargetTime, commands);

    const initialVector = this.spacecraftStateToArray(currentState.spacecraft);
    const derivative = (time: number, stateVector: readonly number[]): number[] => {
      const spacecraft = this.arrayToSpacecraftState(stateVector);
      const bodyStates = this.options.bodyStateProvider(time, this.options.gravitationalBodies);
      validateBodyStates(bodyStates, this.options.gravitationalBodies);

      let acceleration = computePointMassGravityAcceleration(
        spacecraft.position,
        bodyStates,
        this.options.gravitationalBodies,
        this.options.referenceFrame
      );

      if (this.options.includeJ2) {
        for (const bodyId of this.options.gravitationalBodies) {
          const body = CELESTIAL_BODIES[bodyId];
          if (!body.j2) {
            continue;
          }

          const bodyState = bodyStates[bodyId];
          if (!bodyState) {
            continue;
          }

          const poleDirection = this.options.j2PoleDirections[bodyId];
          if (!poleDirection) {
            throw new Error(`j2PoleDirections.${bodyId} is required when J2 is enabled`);
          }

          acceleration = add(
            acceleration,
            computeJ2AccelerationContribution(spacecraft.position, bodyState, bodyId, poleDirection)
          );
        }
      }

      const activeCommand = this.findActiveCommand(commands, time);
      const thrust = computeThrustAcceleration(spacecraft, activeCommand);
      const totalAcceleration = add(acceleration, thrust.acceleration);

      return [
        spacecraft.velocity.x,
        spacecraft.velocity.y,
        spacecraft.velocity.z,
        totalAcceleration.x,
        totalAcceleration.y,
        totalAcceleration.z,
        thrust.massFlowRate
      ];
    };

    const result = integrateDormandPrince54(
      currentState.ttSecondsSinceJ2000,
      segmentTargetTime,
      initialVector,
      derivative,
      {
        absTolerance: this.options.integrator.absTolerance,
        relTolerance: this.options.integrator.relTolerance,
        minStepSeconds: this.options.integrator.minStepSeconds,
        maxStepSeconds: this.options.integrator.maxStepSeconds,
        initialStepSeconds: this.options.integrator.initialStepSeconds
      }
    );

    return {
      ttSecondsSinceJ2000: segmentTargetTime,
      spacecraft: this.arrayToSpacecraftState(result.state)
    };
  }

  private findActiveCommand(commands: readonly PropulsionCommand[], time: number): PropulsionCommand | undefined {
    for (const command of commands) {
      if (command.mode === "impulse") {
        continue;
      }

      if (time >= command.startTime && time < command.endTime) {
        return command;
      }
    }
    return undefined;
  }

  private assertPropellantAvailableForSegment(
    currentState: SimulationState,
    segmentTargetTime: number,
    commands: readonly PropulsionCommand[]
  ): void {
    const durationSeconds = segmentTargetTime - currentState.ttSecondsSinceJ2000;
    if (durationSeconds <= 0) {
      return;
    }

    const midpoint = currentState.ttSecondsSinceJ2000 + durationSeconds / 2;
    const activeCommand = this.findActiveCommand(commands, midpoint);
    if (!activeCommand || activeCommand.mode !== "thrust" || activeCommand.magnitude === 0) {
      return;
    }

    const ispSeconds = activeCommand.ispSeconds;
    const consumedMass = (activeCommand.magnitude * durationSeconds) / (ispSeconds * STANDARD_GRAVITY);
    if (consumedMass >= currentState.spacecraft.mass) {
      throw new Error("Spacecraft propellant exhausted during finite burn");
    }
  }

  private applyImpulseCommandsAtTime(
    state: SimulationState,
    commands: readonly PropulsionCommand[],
    direction: number
  ): SimulationState {
    if (direction === 0) {
      return state;
    }

    let updatedSpacecraft = { ...state.spacecraft };
    let impulseApplied = false;

    for (const command of commands) {
      if (command.mode !== "impulse") {
        continue;
      }

      if (command.startTime !== state.ttSecondsSinceJ2000) {
        continue;
      }

      const directionUnit = normalize(command.directionInertial);
      const deltaV = Math.max(0, command.magnitude);
      if (deltaV <= 0) {
        continue;
      }

      const signedDeltaVelocity = scale(directionUnit, deltaV * direction);
      updatedSpacecraft = {
        ...updatedSpacecraft,
        velocity: add(updatedSpacecraft.velocity, signedDeltaVelocity),
        mass: this.computeMassAfterImpulse(updatedSpacecraft.mass, deltaV, command.ispSeconds, direction)
      };
      impulseApplied = true;
    }

    if (!impulseApplied) {
      return state;
    }

    return {
      ttSecondsSinceJ2000: state.ttSecondsSinceJ2000,
      spacecraft: updatedSpacecraft
    };
  }

  private computeMassAfterImpulse(
    currentMass: number,
    deltaV: number,
    ispSeconds: number | undefined,
    direction: number
  ): number {
    if (!ispSeconds || ispSeconds <= 0 || deltaV <= 0) {
      return currentMass;
    }

    const massRatio = Math.exp(deltaV / (ispSeconds * STANDARD_GRAVITY));
    const finalMass = direction > 0 ? currentMass / massRatio : currentMass * massRatio;
    if (direction > 0 && (!Number.isFinite(finalMass) || finalMass <= 0)) {
      throw new Error("Spacecraft propellant exhausted during impulse");
    }
    if (!Number.isFinite(finalMass)) {
      throw new Error("Spacecraft mass became non-finite while reversing an impulse");
    }
    return finalMass;
  }

  private spacecraftStateToArray(spacecraft: SpacecraftState): number[] {
    return [
      spacecraft.position.x,
      spacecraft.position.y,
      spacecraft.position.z,
      spacecraft.velocity.x,
      spacecraft.velocity.y,
      spacecraft.velocity.z,
      spacecraft.mass
    ];
  }

  private arrayToSpacecraftState(values: readonly number[]): SpacecraftState {
    if (!Number.isFinite(values[6]) || values[6] <= 0) {
      throw new Error("Spacecraft propellant exhausted during finite burn");
    }

    return {
      position: { x: values[0], y: values[1], z: values[2] },
      velocity: { x: values[3], y: values[4], z: values[5] },
      mass: values[6]
    };
  }
}
