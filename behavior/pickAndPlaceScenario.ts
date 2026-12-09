import * as THREE from "three";
import { resolvePickAndPlaceTargets } from "./PickAndPlacePlanner";

export interface PickAndPlaceScenarioOptions {
  positions: THREE.Vector3[];
  bodyIds?: Array<number | null>;
  trayPosition: THREE.Vector3;
  isStacking: boolean;
  droppedCount?: number;
  markerIds?: number[];
  initialHeight?: number;
}

const number = (value: number): string => {
  if (!Number.isFinite(value)) throw new Error("Scenario contains a non-finite coordinate");
  return Number(value.toFixed(6)).toString();
};

const action = (name: string, args: Array<number | string> = []): string =>
  `action [${name}${args.length ? `, ${args.join(", ")}` : ""}]`;

/**
 * Build an object-aware pick-and-place behavior tree from target positions.
 * Geometry comes from the same planner used by the legacy SequenceAnimator.
 */
export function buildPickAndPlaceScenario(options: PickAndPlaceScenarioOptions): string {
  if (options.positions.length === 0) throw new Error("At least one pick target is required");
  if (options.bodyIds && options.bodyIds.length !== options.positions.length) {
    throw new Error("Target body ID metadata must align with target positions");
  }

  const multiplier = options.isStacking ? 0.8 : 2;
  const nodes: string[] = [];
  options.positions.forEach((position, index) => {
    const plan = resolvePickAndPlaceTargets(
      position, options.trayPosition, options.isStacking,
      (options.droppedCount ?? 0) + index, true,
    );
    const move = (x: number, y: number, z: number, duration: number, cylindrical = false) =>
      action("MoveToPose", [
        number(x), number(y), number(z), number(duration * multiplier),
        number(Math.PI), "0", "0", String(cylindrical),
      ]);

    nodes.push("sequence {");
    nodes.push(`  ${move(plan.cube.x, plan.cube.y, options.initialHeight ?? 0.45, 2, true)}`);
    nodes.push(`  ${move(plan.cube.x, plan.cube.y, plan.cube.z + 0.2, 2)}`);
    nodes.push(`  ${action("OpenGripper", [number(0.5 * multiplier)])}`);
    nodes.push(`  ${move(plan.cube.x, plan.cube.y, plan.cube.z, 4)}`);
    nodes.push(`  ${action("Wait", [number(2 * multiplier)])}`);
    const bodyId = options.bodyIds?.[index] ?? null;
    if (bodyId !== null) {
      nodes.push(`  ${action("BeginGraspVerification", [String(bodyId)])}`);
    }
    nodes.push(`  ${action("CloseGripper", [number(0.5 * multiplier)])}`);
    nodes.push(`  ${action("Wait", [number(1 * multiplier)])}`);
    nodes.push(`  ${move(plan.cube.x, plan.cube.y, plan.cube.z + 0.2, 2)}`);
    if (bodyId !== null) {
      nodes.push(`  ${action("VerifyGrasp", [String(bodyId), "0.015", "0.1"])}`);
    }
    nodes.push(`  ${move(plan.drop.x, plan.drop.y, plan.hoverZ, 8, true)}`);
    if (bodyId !== null) {
      nodes.push(`  ${action("VerifyObjectRetained", [String(bodyId), "0.015"])}`);
    }
    nodes.push(`  ${move(plan.drop.x, plan.drop.y, plan.dropZ, 2)}`);
    nodes.push(`  ${action("Wait", [number(0.5 * multiplier)])}`);
    nodes.push(`  ${action("OpenGripper", [number(0.5 * multiplier)])}`);
    nodes.push(`  ${action("Wait", [number(1 * multiplier)])}`);
    nodes.push(`  ${move(plan.drop.x, plan.drop.y, plan.hoverZ, 2)}`);
    nodes.push(`  ${action("CompleteTarget", [
      String(options.markerIds?.[index] ?? -1),
      String(bodyId ?? -1),
    ])}`);
    nodes.push("}");
  });

  nodes.push("sequence {");
  nodes.push(`  ${action("MoveToHome", ["2"])}`);
  nodes.push(`  ${action("OpenGripper", ["0.5"])}`);
  nodes.push(`  ${action("CompleteBatch")}`);
  nodes.push("}");

  return `root {\n  sequence {\n${nodes.map((node) => `    ${node.replace(/\n/g, "\n    ")}`).join("\n")}\n  }\n}`;
}

/** MDSL template; deployment replaces the target-count token with the acquired collection size. */
export const TARGET_LOOP_TEMPLATE = `root {
  sequence {
    action [AcquireTargets, "ground-truth"]
    repeat [25] {
      selector {
        sequence {
          action [CheckTargetAvailable]
          sequence {
            action [SelectNextTarget]
            action [MoveCurrentTarget, "approach", 2, true]
            action [MoveCurrentTarget, "pregrasp", 2]
            action [OpenGripper, 1]
            action [MoveCurrentTarget, "grasp", 4]
            action [Wait, 2]
            action [BeginCurrentGraspVerification]
            action [CloseGripper, 1]
            action [Wait, 1]
            action [MoveCurrentTarget, "lift", 2]
            action [VerifyCurrentGrasp]
            action [MoveCurrentTarget, "transfer", 8, true]
            action [VerifyCurrentObjectRetained]
            action [MoveCurrentTarget, "place", 2]
            action [Wait, 0.5]
            action [OpenGripper, 1]
            action [Wait, 1]
            action [MoveCurrentTarget, "retreat", 2]
            action [CompleteCurrentTarget]
          }
        }
        action [StopTargetLoop]
      }
    }
    sequence {
      action [MoveToHome, 2]
      action [OpenGripper, 0.5]
      action [CompleteBatch]
    }
  }
}`;

export function buildTargetLoopScenario(targetCount: number): string {
  if (!Number.isInteger(targetCount) || targetCount < 1) {
    throw new Error("Acquire at least one target before running this workflow");
  }
  return TARGET_LOOP_TEMPLATE.replace("{{TARGET_COUNT}}", String(targetCount));
}
