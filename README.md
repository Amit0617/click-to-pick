# Robotics Studio

A browser-based robotics development workspace built around MuJoCo WebAssembly, Three.js, behavior-tree workflows, and object-aware manipulation.

## Workspace

The application is organized as a small robotics IDE around the live simulation viewport:

- **Scene** — author an environment from reusable primitives and fixtures, manage entities in the hierarchy, configure pick bins and their contents, and edit live free-joint object transforms. The asset palette includes boxes, cylinders, spheres, work surfaces, drop plates, and pick bins.
- **Robot** — inspect the active Franka Panda model, TCP, gripper, and IK backend. Unsupported profile switching is deliberately disabled rather than simulated in the UI.
- **Workflow** — author Mistreevous MDSL behavior trees, browse the robot action catalog, load or execute workflows, save reusable skills in browser storage, and export definitions as `.mdsl`.
- **Experiments** — run sequential ground-truth trials, inspect per-trial pass/fail and duration, and export CSV metrics.
- **Console dock** — persistent chronological workflow/action/target/grasp events and failure diagnostics below the 3D viewport.
- **Targeting / perception** — select objects manually, use Gemini spatial reasoning, or bypass perception with MuJoCo ground truth.

The IDE opens directly into the Scene workspace. The top bar exposes targeting, simulation pause, reset, speed, and theme controls. The central 3D viewport stays visible while the explorer and console remain available.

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

## Scene architecture

The scene subsystem is independent of robot configuration. See [scene/ARCHITECTURE.md](scene/ARCHITECTURE.md) for the domain boundary, lifecycle rules, and migration strategy.

- `scene/SceneModel.ts` defines serializable scene definitions, entities, and asset contracts.
- `scene/AssetRegistry.ts` registers reusable non-robot scene assets.
- `scene/VariationEngine.ts` provides deterministic seeded distributions and separated object placement.
- `scene/SceneComposer.ts` is the generic MJCF composer. `scene/DefaultSceneAssets.ts` and `scene/DefaultWorkcell.ts` provide the current stacking and single-pick example assets/preset.
- `SimulationConfiguration.ts` defines the application-level configuration that references one scene and a separate list of robot instances. `SimulationAssembler.ts` combines the selected scene preset with the separately loaded robot model.

The generic scene model is the composition foundation. The Scene workspace keeps an editable `SceneDefinition` draft and applies it through `SimulationAssembler`. The asset palette uses a shared Three.js renderer for lit 3D previews of boxes, cylinders, spheres, work surfaces, drop plates, and open-top pick bins. A persistent right-side inspector edits entity transforms, dimensions, RGBA appearance, and MuJoCo contact settings. Primitive objects can be switched between static fixtures and free-joint dynamic bodies with editable mass, contact dimension, and the full sliding/torsional/rolling friction triplet. A bin can generate a specified count of free-joint box, sphere, or cylinder objects in a deterministic grid, with per-item color, mass, and friction; each generated item is a separate runtime body and is exposed to ground-truth targeting. The legacy cube-scatter population remains available as a separate distribution operation. Robot loading no longer generates scene assets: `RobotLoader` loads and patches the robot model, then `SimulationAssembler` composes the supplied scene definition. Scene export includes the declarative definition and a runtime snapshot. Persistent scene projects, arbitrary mesh import, richer packing/distribution strategies, and direct viewport editing of static draft entities remain follow-up work. Do not add robot-specific behavior to the scene registry.

## Current scope and extension points

The current workspace is a simulation-first IDE. The loaded scene is the Franka Panda workcell. Arbitrary mesh import, hierarchy groups/parenting, undo/redo, persistent scene projects, direct viewport placement of static draft entities, robot profile switching, and deployment to physical controllers remain future work. Static scene entities are configured in the right-side inspector and applied by recompiling the MJCF; dynamic primitives and generated bin contents are free-joint runtime objects. These capabilities should be extended behind explicit robot, scene, and transport adapters rather than coupling hardware-specific behavior to the browser simulation loop.

See [behavior/README.md](behavior/README.md) for the action contract and behavior-tree execution semantics.
