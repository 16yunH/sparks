import { CELESTIAL_BODIES, DEFAULT_SIMULATION_BODIES, type BodyId } from "../constants/planetaryConstants.js";
import { getBodyStatesAtTt } from "../ephemeris/planetEphemeris.js";
import { add, normalize, scale } from "../math/vector3.js";
import {
  STANDARD_GRAVITY,
  computeJ2AccelerationContribution,
  computePointMassGravityAcceleration,
  computeThrustAcceleration
} from "./forces.js";
import { integrateDormandPrince54 } from "./integrators/dormandPrince54.js";
import {
  type BodyStateProvider,
  type IntegratorTuning,
  type PropulsionCommand,
  type SimulationState,
  type SimulatorOptions,
  type SpacecraftState,
  type TrajectoryPoint
} from "./types.js";

const DEFAULT_INTEGRATOR_TUNING: IntegratorTuning = {
  absTolerance: 1e-3,
  relTolerance: 1e-7,
  minStepSeconds: 0.01,
  maxStepSeconds: 300,
  initialStepSeconds: 1
};

interface NormalizedSimulatorOptions {
  gravitationalBodies: BodyId[];
  includeJ2: boolean;
  integrator: IntegratorTuning;
  bodyStateProvider: BodyStateProvider;
}

export class SolarSystemSimulator {
  private readonly options: NormalizedSimulatorOptions;
  private static readonly IMPULSE_TIME_EPSILON_SECONDS = 1e-6;

  constructor(options: SimulatorOptions) {
    if (options.gravitationalBodies.length === 0) {
      throw new Error("gravitationalBodies cannot be empty");
    }

    this.options = {
      gravitationalBodies: options.gravitationalBodies ?? [...DEFAULT_SIMULATION_BODIES],
      includeJ2: options.includeJ2 ?? false,
      integrator: {
        ...DEFAULT_INTEGRATOR_TUNING,
        ...options.integrator
      },
      bodyStateProvider: options.bodyStateProvider ?? getBodyStatesAtTt
    };
  }

  simulateToTime(
    currentState: SimulationState,
    targetTtSecondsSinceJ2000: number,
    commands: readonly PropulsionCommand[] = []
  ): SimulationState {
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
      evolvingState = this.applyImpulseCommandsAtTime(evolvingState, commands, direction);
      evolvingState = this.integrateSegment(evolvingState, segmentTarget, commands);
    }

    evolvingState = this.applyImpulseCommandsAtTime(evolvingState, commands, direction);

    return evolvingState;
  }

  simulateTrajectory(
    initialState: SimulationState,
    horizonSeconds: number,
    sampleIntervalSeconds: number,
    commands: readonly PropulsionCommand[] = []
  ): TrajectoryPoint[] {
    if (horizonSeconds < 0) {
      throw new Error("horizonSeconds must be >= 0");
    }
    if (sampleIntervalSeconds <= 0) {
      throw new Error("sampleIntervalSeconds must be > 0");
    }

    const points: TrajectoryPoint[] = [
      {
        ttSecondsSinceJ2000: initialState.ttSecondsSinceJ2000,
        spacecraft: { ...initialState.spacecraft }
      }
    ];

    let current = initialState;
    const totalSteps = Math.ceil(horizonSeconds / sampleIntervalSeconds);

    for (let step = 1; step <= totalSteps; step += 1) {
      const elapsed = Math.min(step * sampleIntervalSeconds, horizonSeconds);
      const sampleTime = initialState.ttSecondsSinceJ2000 + elapsed;
      current = this.simulateToTime(current, sampleTime, commands);
      points.push({
        ttSecondsSinceJ2000: current.ttSecondsSinceJ2000,
        spacecraft: { ...current.spacecraft }
      });
    }

    return points;
  }

  private buildSegmentBoundaries(
    fromTime: number,
    toTime: number,
    commands: readonly PropulsionCommand[]
  ): number[] {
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

    const initialVector = this.spacecraftStateToArray(currentState.spacecraft);
    const derivative = (time: number, stateVector: readonly number[]): number[] => {
      const spacecraft = this.arrayToSpacecraftState(stateVector);
      const bodyStates = this.options.bodyStateProvider(time, this.options.gravitationalBodies);

      let acceleration = computePointMassGravityAcceleration(
        spacecraft.position,
        bodyStates,
        this.options.gravitationalBodies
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

          acceleration = add(acceleration, computeJ2AccelerationContribution(spacecraft.position, bodyState, bodyId));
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

      if (
        Math.abs(command.startTime - state.ttSecondsSinceJ2000) >
        SolarSystemSimulator.IMPULSE_TIME_EPSILON_SECONDS
      ) {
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
        mass: this.computeMassAfterImpulse(updatedSpacecraft.mass, deltaV, command.ispSeconds)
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

  private computeMassAfterImpulse(currentMass: number, deltaV: number, ispSeconds: number | undefined): number {
    if (!ispSeconds || ispSeconds <= 0 || deltaV <= 0) {
      return currentMass;
    }

    const finalMass = currentMass / Math.exp(deltaV / (ispSeconds * STANDARD_GRAVITY));
    return Math.max(finalMass, 1);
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
    return {
      position: { x: values[0], y: values[1], z: values[2] },
      velocity: { x: values[3], y: values[4], z: values[5] },
      mass: Math.max(values[6], 1)
    };
  }
}