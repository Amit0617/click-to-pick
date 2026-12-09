/**
 * Compatibility workflow for callers that explicitly need the legacy animator.
 * The public pickupItems() path now builds an object-aware behavior tree using
 * the same planner and reusable motion/gripper/wait actions.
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
  "MoveToHome",
  "OpenGripper",
  "CloseGripper",
  "BeginGraspVerification",
  "VerifyGrasp",
  "VerifyObjectRetained",
  "Wait",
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
      { name: "cylindrical", type: "boolean", default: false },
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
    name: "MoveToHome",
    category: "motion",
    description: "Move to the configured robot home joint pose without solving IK.",
    arguments: [{ name: "duration", type: "number", unit: "s", default: 2 }],
  },
  {
    name: "BeginGraspVerification",
    category: "verification",
    description: "Snapshot a previously resolved MuJoCo cube body ID before attempting a grasp.",
    arguments: [{ name: "bodyId", type: "number", required: true }],
  },
  {
    name: "VerifyGrasp",
    category: "verification",
    description: "Verify the same identified cube body was lifted successfully.",
    arguments: [
      { name: "bodyId", type: "number", required: true },
      { name: "minimumLift", type: "number", unit: "m", default: 0.015 },
      { name: "maximumHorizontalDrift", type: "number", unit: "m", default: 0.1 },
    ],
  },
  {
    name: "VerifyObjectRetained",
    category: "verification",
    description: "Check by stable body ID that the same cube remains elevated after transfer.",
    arguments: [
      { name: "bodyId", type: "number", required: true },
      { name: "minimumLift", type: "number", unit: "m", default: 0.015 },
    ],
  },
  {
    name: "Wait",
    category: "timing",
    description: "Wait for a duration measured in simulation time.",
    arguments: [{ name: "duration", type: "number", unit: "s", required: true }],
  },
  {
    name: "AcquireTargets",
    category: "targeting",
    description: "Acquire objects when execution reaches this node. The provider determines how targets are obtained.",
    arguments: [{ name: "provider", type: "enum", default: "ground-truth", options: ["ground-truth", "click-to-pick", "gemini-flash-latest", "gemini-robotics-er-2-preview"] }],
  },
  {
    name: "EndTargetLoop",
    category: "targeting",
    description: "Close the acquired-target iteration scope so subsequent actions run normally.",
    arguments: [],
  },
  {
    name: "SelectNextTarget",
    category: "targeting",
    description: "Bind the next acquired target as the current loop item.",
    arguments: [],
  },
  {
    name: "MoveCurrentTarget",
    category: "motion",
    description: "Move relative to the current target: approach, pregrasp, grasp, lift, transfer, place, or retreat.",
    arguments: [
      { name: "stage", type: "string", required: true },
      { name: "duration", type: "number", unit: "s", default: 2 },
      { name: "cylindrical", type: "boolean", default: false },
    ],
  },
  {
    name: "BeginCurrentGraspVerification",
    category: "verification",
    description: "Snapshot the current ground-truth body identity before closing the gripper.",
    arguments: [],
  },
  {
    name: "VerifyCurrentGrasp",
    category: "verification",
    description: "Verify that the current identified object was lifted.",
    arguments: [],
  },
  {
    name: "VerifyCurrentObjectRetained",
    category: "verification",
    description: "Verify that the same identified object remains held during transfer.",
    arguments: [],
  },
  {
    name: "CompleteCurrentTarget",
    category: "targeting",
    description: "Record successful placement and advance the target collection.",
    arguments: [],
  },
  {
    name: "ExecutePickAndPlaceBatch",
    category: "compatibility",
    description: "Run the existing complete pick-and-place sequence.",
    arguments: [],
  },
] as const;
