# Behavior-tree execution

Click-to-Pick uses Mistreevous as its behavior-tree runtime. The runtime is
kept behind `BehaviorTreeRunner`; it does not own MuJoCo state, Three.js
objects, IK solving, or actuator commands.

## Current implementation

- `BehaviorTreeRunner` supports loading MDSL definitions, stepping the tree,
  inspecting node state, and resetting the tree.
- `MujocoSim.loadBehaviorTree()`, `startBehaviorTree()`, and
  `stopBehaviorTree()` expose workflow lifecycle controls.
- The public `pickupItems()` path now builds an object-aware behavior tree
  from the supplied targets and current tray/stacking configuration.
- `pickAndPlaceScenario.ts` expands each target into approach, open, lower,
  grasp, wait, lift, transfer, release, retreat, and completion actions.
- The scenario builder uses `PickAndPlacePlanner`, shared with the legacy
  `SequenceAnimator`, so stacking coordinates and grasp-height compensation
  stay consistent.
- The behavior-tree agent exposes Cartesian `MoveToPose`, explicit
  joint-space `MoveToHome`, `OpenGripper`, `CloseGripper`, and
  simulation-time `Wait` actions.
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
| `MoveToPose` | `x, y, z, durationSeconds, roll, pitch, yaw, cylindrical` | Promise resolving to SUCCEEDED/FAILED |
| `MoveToHome` | `durationSeconds` | Interpolates to the configured seven-joint home pose |
| `OpenGripper` | `durationSeconds` | Promise resolving to SUCCEEDED/FAILED |
| `CloseGripper` | `durationSeconds` | Promise resolving to SUCCEEDED/FAILED |
| `Wait` | `durationSeconds` | Promise resolving after simulation time elapses |
| `CompleteTarget` | `markerId` | Removes the completed target marker and advances stacking count |
| `CompleteBatch` | none | Invokes the batch completion callback |
| `ExecutePickAndPlaceBatch` | none | Legacy compatibility action |

The Cartesian motion action accepts an optional TCP orientation as XYZ Euler angles in radians; omitted angles default to the existing downward orientation (`roll = π`, `pitch = 0`, `yaw = 0`). The final `cylindrical` argument enables cylindrical interpolation for long workspace transits. `MoveToHome` deliberately uses the configured joint target rather than IK, matching the legacy animator's home behavior. Motion fails if
there is no MuJoCo data, another motion is active, the duration is invalid, or
IK cannot find a pose solution. The gripper actions fail if the actuator is
missing or another timed gripper action is active.

See `PRIMITIVE_ACTION_EXAMPLE_TREE` in `defaultPickAndPlace.ts` for a small
MDSL example. It remains a diagnostic example, not a complete object-aware
workflow. The generated default scenario uses target-specific grasp/drop poses,
and verifies ground-truth body lift when the target carries a stable MuJoCo body ID. It does not yet perform collision-aware path planning.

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

1. Add grasp verification and recovery branches (the current workflow assumes
   the close-gripper action successfully grasps the cube).
2. Add collision-aware path planning and robot-specific motion calibration.
3. Add structured execution history, per-object metrics, and failure details.
4. Build the IDE editor against the action catalog and serialized MDSL/JSON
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


## Grasp verification

The generated pick-and-place scenario snapshots the nearest named `cube*` body
immediately before closing the gripper. After the lift, `VerifyGrasp` checks
that this same body has risen by at least 15 mm and remains within 100 mm of
the planned grasp XY. A failed check fails the scenario before transfer, so a
missed grasp is no longer counted as a successful pick.

This first verification pass deliberately uses MuJoCo world-body positions
rather than contact-pair bindings, whose representation differs across WASM
builds. It is a conservative pickup check, not proof of stable finger contact:
a cube pushed upward while remaining near the grasp column could still pass.
Bounded retry/recovery and richer contact-based diagnostics remain follow-up
work.
