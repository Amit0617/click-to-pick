# Behavior-tree execution

Click-to-Pick uses Mistreevous as its behavior-tree runtime. The runtime is
kept behind `BehaviorTreeRunner`; it does not own MuJoCo state, Three.js
objects, IK solving, or actuator commands.

## Current implementation

- `BehaviorTreeRunner` supports loading MDSL definitions, stepping the tree,
  inspecting node state, and resetting the tree.
- `MujocoSim.loadBehaviorTree()`, `startBehaviorTree()`, and
  `stopBehaviorTree()` expose workflow lifecycle controls.
- The default public `pickupItems()` path always loads the regression-baseline
  workflow, which delegates to the existing `SequenceAnimator`.
- The behavior-tree agent also exposes `MoveToPose`, `OpenGripper`, and
  `CloseGripper` actions for independently composed workflows.
- `RobotMotionController` uses the existing `IkSystem.solve()` and advances
  joint/visual interpolation from the simulation loop.
- `GripperController` owns timed gripper actuator commands.
- `PickAndPlacePlanner` resolves grasp-plane and tray/drop-off targets independently of execution, and is shared by the legacy animator while the behavior-tree workflow is migrated.
- The animator now reports setup and IK failures instead of silently
  continuing with unchanged joint targets.

## Primitive action interface

The current primitive action signatures are. `MoveToPose` keeps its first four arguments backward-compatible; orientation arguments are optional:

| Action | Arguments | Result |
|---|---|---|
| `MoveToPose` | `x, y, z, durationSeconds, roll, pitch, yaw` | Promise resolving to SUCCEEDED/FAILED |
| `OpenGripper` | `durationSeconds` | Promise resolving to SUCCEEDED/FAILED |
| `CloseGripper` | `durationSeconds` | Promise resolving to SUCCEEDED/FAILED |
| `ExecutePickAndPlaceBatch` | none | Runs the legacy complete task |

The motion action accepts an optional TCP orientation as XYZ Euler angles in radians; omitted angles default to the existing downward orientation (`roll = π`, `pitch = 0`, `yaw = 0`). It fails if
there is no MuJoCo data, another motion is active, the duration is invalid, or
IK cannot find a pose solution. The gripper actions fail if the actuator is
missing or another timed gripper action is active.

See `PRIMITIVE_ACTION_EXAMPLE_TREE` in `defaultPickAndPlace.ts` for a small
MDSL example. It is a diagnostic example, not a safe object-aware grasp
workflow: it does not perform collision checking or calculate object-specific
grasp/drop poses.

## Failure and cancellation semantics

- An IK failure in `SequenceAnimator` stops the legacy sequence and resolves
  the behavior-tree action as FAILED.
- Motion and gripper actions resolve only after their simulation-time updates
  complete.
- `stopBehaviorTree()` and simulation reset cancel active operations and
  resolve their pending actions as FAILED.
- Mistreevous tree reset alone does not cancel external robot motion; the
  `MujocoSim` lifecycle methods perform both operations.
- The simulation loop advances actions only while the simulation is unpaused.

## Next migration steps

1. Extend `PickAndPlacePlanner` with robot/scene-specific grasp and placement strategies; the current cube/tray geometry has been extracted from `SequenceAnimator`.
2. Build a complete object-aware workflow from primitive actions and compare
   its behavior against the current default task.
3. Add gripper calibration and orientation arguments to the action schema.
4. Add structured execution history and failure/recovery nodes.
5. Build the IDE editor against the action catalog and serialized MDSL/JSON
   workflow format once the runtime contract is stable.

## Runtime semantics

Mistreevous `step()` advances behavior-tree nodes; it does not advance MuJoCo
physics. Long-running actions return promises that resolve to
`State.SUCCEEDED` or `State.FAILED`. Their controllers are advanced by the
simulation loop independently of the tree.


## Editor-draft safety

Loading a new MDSL definition constructs the replacement tree before swapping
it in. If parsing or validation throws, the previously loaded tree remains
intact rather than being reset by an invalid draft.
