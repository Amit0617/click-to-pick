# Robotics Studio

A browser-based robotics development workspace built around MuJoCo WebAssembly, Three.js, behavior-tree workflows, and object-aware manipulation.

## Workspace

The application is organized as a small robotics IDE around the live simulation viewport:

- **Overview** — runtime state and shortcuts into the main tools.
- **Workcell** — inspect MuJoCo objects in world coordinates, retain body identity, and export a JSON scene snapshot.
- **Workflows** — author Mistreevous MDSL behavior trees, browse the robot action catalog, load or execute workflows, save reusable skills in browser storage, and export definitions as `.mdsl`.
- **Experiments** — run sequential ground-truth trials, inspect per-trial pass/fail and duration, and export CSV metrics.
- **Hardware** — connect to a ROS 2 rosbridge WebSocket and inspect read-only `/joint_states` telemetry.
- **Console** — inspect chronological workflow/action/target/grasp events and failure diagnostics.
- **Targeting / perception** — select objects manually, use Gemini spatial reasoning, or bypass perception with MuJoCo ground truth.

The top workspace bar exposes simulation pause, reset, and speed controls. The existing targeting panel remains available on the right.

## Runtime architecture

```mermaid
flowchart TB
  UI[Robotics Studio UI]
  IDE[Workcell · Workflow · Experiments · Console]
  SIM[MuJoCoSim orchestration]
  BT[BehaviorTreeRunner / Mistreevous]
  IK[IK system]
  MOTION[RobotMotionController]
  GRIPPER[GripperController]
  PHYSICS[MuJoCo WASM physics]
  RENDER[Three.js renderer]
  UI --> IDE
  IDE --> SIM
  SIM --> BT
  SIM --> IK
  BT --> MOTION
  BT --> GRIPPER
  MOTION --> PHYSICS
  GRIPPER --> PHYSICS
  PHYSICS --> RENDER
  RENDER --> UI
```

## Execution and diagnostics

Execution events are recorded independently of UI polling in a bounded in-memory history. Async action outcomes are recorded when their promises resolve, including controller errors such as an unreachable IK pose. Ground-truth object events preserve the MuJoCo body ID so a failure can be attributed to a specific object.

A failed action currently fails the active workflow. Automatic retries, recovery branches, and continue-on-failure policies are intentionally not enabled by default.

## Local development

Requirements: Node.js 18+ and pnpm.

```bash
pnpm install
pnpm dev
```

Set `API_KEY` (Gemini API key) in `.env.local` to enable Gemini spatial reasoning. The simulator and manual/ground-truth targeting do not require the Gemini key.

Build:

```bash
pnpm build
```

## Current scope and extension points

The current workspace is a simulation-first IDE. The loaded scene is the Franka Panda workcell. ROS 2 integration currently supports read-only joint telemetry through rosbridge; no hardware motion commands are published. Robot profile switching, persistent visual fixture/geometry editing, and deployment to physical controllers remain future work. These should be added behind explicit robot, scene, and transport adapters rather than coupling hardware-specific behavior to the browser simulation loop.

See [behavior/README.md](behavior/README.md) for the action contract and behavior-tree execution semantics.
