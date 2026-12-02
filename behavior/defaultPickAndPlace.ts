/**
 * Transitional default scenario.
 *
 * The existing animator remains the regression baseline for the full task.
 * New workflows can instead compose the reusable action primitives exposed
 * by MujocoSim's behavior-tree agent.
 */
export const DEFAULT_PICK_AND_PLACE_TREE = `root {
  action [ExecutePickAndPlaceBatch]
}`;

/**
 * A small diagnostic workflow demonstrating the primitive action interface.
 * It is intentionally not the default pick-and-place task: it does not include
 * object-aware grasp planning, collision checking, or drop-off placement.
 */
export const PRIMITIVE_ACTION_EXAMPLE_TREE = `root {
  sequence {
    action [MoveToPose, 0.35, 0.0, 0.45, 1.5]
    action [OpenGripper, 0.5]
    action [MoveToPose, 0.35, 0.0, 0.30, 0.8]
    action [CloseGripper, 0.5]
  }
}`;

export const PICK_AND_PLACE_ACTIONS = [
  "MoveToPose",
  "OpenGripper",
  "CloseGripper",
  "ExecutePickAndPlaceBatch",
] as const;

export type PickAndPlaceAction = (typeof PICK_AND_PLACE_ACTIONS)[number];

export const ROBOT_ACTION_CATALOG = [
  {
    name: "MoveToPose",
    category: "motion",
    description: "Move the TCP to a Cartesian pose using the active IK solver.",
    arguments: [
      { name: "x", type: "number", unit: "m", required: true },
      { name: "y", type: "number", unit: "m", required: true },
      { name: "z", type: "number", unit: "m", required: true },
      { name: "duration", type: "number", unit: "s", default: 1 },
      { name: "roll", type: "number", unit: "rad", default: 3.14159 },
      { name: "pitch", type: "number", unit: "rad", default: 0 },
      { name: "yaw", type: "number", unit: "rad", default: 0 },
    ],
  },
  {
    name: "OpenGripper",
    category: "end-effector",
    description: "Command the gripper open and hold the command for a duration.",
    arguments: [{ name: "duration", type: "number", unit: "s", default: 0.5 }],
  },
  {
    name: "CloseGripper",
    category: "end-effector",
    description: "Command the gripper closed and hold the command for a duration.",
    arguments: [{ name: "duration", type: "number", unit: "s", default: 0.5 }],
  },
  {
    name: "ExecutePickAndPlaceBatch",
    category: "compatibility",
    description: "Run the existing complete pick-and-place sequence.",
    arguments: [],
  },
] as const;
