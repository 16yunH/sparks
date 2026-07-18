import { describe, expect, it, vi } from "vitest";
import type { PropulsionCommand } from "../src/dynamics/types.js";
import {
  commandsFromManeuverNodes,
  createManeuverNodesFromCommands,
  isManeuverAtMissionEpoch,
  MISSION_EPOCH_NODE_TOLERANCE_SECONDS
} from "../clients/web/src/maneuverNodes.js";
import { searchClosestHohmannWindow } from "../clients/web/src/hohmannWindow.js";

describe("web maneuver nodes", () => {
  it("classifies mission-epoch nodes on both sides of the documented tolerance", () => {
    const epoch = 1_000;
    expect(isManeuverAtMissionEpoch(epoch, epoch)).toBe(true);
    expect(isManeuverAtMissionEpoch(epoch + MISSION_EPOCH_NODE_TOLERANCE_SECONDS, epoch)).toBe(true);
    expect(isManeuverAtMissionEpoch(epoch - MISSION_EPOCH_NODE_TOLERANCE_SECONDS * 0.9, epoch)).toBe(true);
    expect(isManeuverAtMissionEpoch(epoch + MISSION_EPOCH_NODE_TOLERANCE_SECONDS * 1.1, epoch)).toBe(false);
  });

  it("turns impulsive planner commands into editable nodes and preserves the next id", () => {
    const commands: PropulsionCommand[] = [
      {
        startTime: 20,
        endTime: 20,
        mode: "impulse",
        magnitude: 120,
        ispSeconds: 350,
        directionInertial: { x: 0, y: 3, z: 4 }
      },
      {
        startTime: 10,
        endTime: 10,
        mode: "impulse",
        magnitude: 80,
        directionInertial: { x: 0, y: 0, z: 0 }
      }
    ];

    const batch = createManeuverNodesFromCommands(commands, {
      source: "lambert",
      prefix: "L",
      firstNodeId: 7
    });

    expect(batch.nextNodeId).toBe(9);
    expect(batch.nodes).toMatchObject([
      {
        id: "node-7",
        label: "L-1",
        source: "lambert",
        startTime: 20,
        magnitude: 120,
        ispSeconds: 350
      },
      {
        id: "node-8",
        label: "L-2",
        source: "lambert",
        startTime: 10,
        magnitude: 80,
        ispSeconds: 320,
        directionInertial: { x: 1, y: 0, z: 0 }
      }
    ]);
    expect(batch.nodes[0]?.directionInertial.x).toBeCloseTo(0);
    expect(batch.nodes[0]?.directionInertial.y).toBeCloseTo(0.6);
    expect(batch.nodes[0]?.directionInertial.z).toBeCloseTo(0.8);
  });

  it("turns edited nodes back into chronological impulse commands", () => {
    const batch = createManeuverNodesFromCommands(
      [
        {
          startTime: 20,
          endTime: 20,
          mode: "impulse",
          magnitude: 120,
          ispSeconds: 350,
          directionInertial: { x: 1, y: 0, z: 0 }
        },
        {
          startTime: 10,
          endTime: 10,
          mode: "impulse",
          magnitude: 80,
          ispSeconds: 340,
          directionInertial: { x: 0, y: 1, z: 0 }
        }
      ],
      { source: "lambert", prefix: "L", firstNodeId: 1 }
    );

    expect(commandsFromManeuverNodes(batch.nodes)).toEqual([
      {
        startTime: 10,
        endTime: 10,
        mode: "impulse",
        magnitude: 80,
        ispSeconds: 340,
        directionInertial: { x: 0, y: 1, z: 0 }
      },
      {
        startTime: 20,
        endTime: 20,
        mode: "impulse",
        magnitude: 120,
        ispSeconds: 350,
        directionInertial: { x: 1, y: 0, z: 0 }
      }
    ]);
  });

  it("rejects finite-burn commands because maneuver nodes represent impulses", () => {
    expect(() =>
      createManeuverNodesFromCommands(
        [
          {
            startTime: 10,
            endTime: 20,
            mode: "thrust",
            magnitude: 100,
            ispSeconds: 300,
            directionInertial: { x: 1, y: 0, z: 0 }
          }
        ],
        { source: "lambert", prefix: "L", firstNodeId: 1 }
      )
    ).toThrow(/impulse/i);
  });
});

describe("web Hohmann window search", () => {
  it("includes both ends of the search and picks the smallest absolute phase error", () => {
    const assess = vi.fn((departureTime: number) => ({
      departureTime,
      phaseAngleErrorRadians: departureTime === 120 ? -0.1 : departureTime === 130 ? 0.03 : -0.02
    }));

    const result = searchClosestHohmannWindow(
      {
        startTime: 120,
        searchDurationSeconds: 20,
        stepSeconds: 10
      },
      assess
    );

    expect(assess.mock.calls.map(([time]) => time)).toEqual([120, 130, 140]);
    expect(result.departureTime).toBe(140);
    expect(result.assessment.phaseAngleErrorRadians).toBe(-0.02);
  });

  it("rejects a non-finite phase assessment instead of presenting a bogus window", () => {
    expect(() =>
      searchClosestHohmannWindow(
        {
          startTime: 120,
          searchDurationSeconds: 20,
          stepSeconds: 10
        },
        () => ({ phaseAngleErrorRadians: Number.NaN })
      )
    ).toThrow(/finite phase/i);
  });
});
