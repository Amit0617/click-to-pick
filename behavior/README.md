# Behavior-tree execution

Click-to-Pick uses Mistreevous as the behavior-tree runtime. The runtime is
kept behind `BehaviorTreeRunner`; it does not own MuJoCo state, Three.js
objects, IK solving, or actuator commands.

## Current status

- Mistreevous is installed as the behavior-tree runtime.
- `BehaviorTreeRunner` provides a small adapter for stepping, inspecting, and
  resetting a tree.
- `DEFAULT_PICK_AND_PLACE_TREE` captures the intended high-level action order.
- The existing `SequenceAnimator` remains the active execution path for now.
  This is deliberate: replacing the working motion pipeline before its
  primitives have been separated would risk regressions in IK and grasping.

## Action contract

The tree's agent/blackboard supplies action functions such as
`MoveAboveTarget`, `MoveToGrasp`, and `CloseGripper`.

An action should be non-blocking. It should initiate an operation once, return
`State.RUNNING` while that operation is in progress, then return
`State.SUCCEEDED` or `State.FAILED` when it completes. For asynchronous work,
Mistreevous also supports a Promise resolving to a terminal state.

Actions should delegate to reusable robotics capabilities rather than
reimplementing them. In particular, IK remains in `IkSystem`, and the existing
joint interpolation and actuator behavior should be extracted into reusable
motion/action services before the legacy animator is retired.

## Planned migration

1. Keep current pick-and-place behavior as the regression baseline.
2. Extract target resolution (live body IDs vs. supplied 3D positions), tray
   placement, pose planning, joint interpolation, and gripper commands from
   `SequenceAnimator` into independently callable services/actions.
3. Implement the blackboard/agent that binds the action identifiers in
   `DEFAULT_PICK_AND_PLACE_TREE` to those services.
4. Tick the tree from the simulation loop only while simulation execution is
   advancing; expose node state changes to the diagnostics console.
5. Move the default workflow to a scenario/configuration and add repeat,
   retry, and recovery branches only after the straight-line behavior matches
   the current baseline.
6. Add an editor after the runtime contract and serialized scenario format are
   stable. The editor should edit tree definitions, not own execution logic.

## Important runtime semantics

Mistreevous `step()` advances the tree; it does not advance MuJoCo physics.
Long-running robotics actions must report their own completion state. Resetting
the tree resets tree-node state only; action implementations must also cancel
or safely settle any motion they started.
