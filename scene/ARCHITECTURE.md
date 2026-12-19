# Scene architecture

## Domain boundary

The scene subsystem describes the simulated environment, not the robot.

**Scene-owned:** static geometry, floors, walls, tables, fixtures, bins, shelves, conveyors, movable objects, object populations, and environment variation.

**Robot-owned:** robot MJCF/model, world placement, joints, actuators, end effectors, robot-mounted hardware, TCP, IK, motion control, and hardware/ROS mappings. A robot is not a scene asset.

The application-level simulation configuration composes these domains:

```ts
interface SimulationConfiguration {
  scene: SceneDefinition;
  robots: RobotInstance[];
}
```

`RobotLoader` loads the selected robot model independently. `SimulationAssembler` then combines that model MJCF with the selected scene output for MuJoCo compilation. The assembler may merge their MJCF into one MuJoCo model, but neither domain owns the other's configuration. Scene definitions should remain reusable across different robot choices.

## Guiding principles

1. **Keep the domain boundary strict.** Do not register robots or robot-mounted devices in the scene asset registry. A separately mounted environmental device may be modeled as a scene fixture only when it is genuinely part of the workcell environment.
2. **Prefer declarative scene data.** A scene is a serializable `SceneDefinition` containing stable entity IDs, asset references, poses, parameters, and explicit build/reset variation rules. Avoid making React state or raw MJCF the canonical scene model.
3. **Assets are reusable builders.** An asset owns its MJCF fragment and parameter interpretation. It must not fetch files, mutate the live MuJoCo model, or reach into UI state.
4. **Composition is deterministic and pure.** Given the same scene definition, registered assets, and seed, composition produces the same MJCF. Fail on unknown assets and invalid parameters; do not silently omit entities.
5. **Variation has explicit lifecycle phases.** Build variation is sampled during composition and can change entity parameters, count, or topology; such changes require recompilation. Reset variation is sampled by the runtime adapter and may change only state already supported by the compiled model. Never hide a rebuild inside an episode reset.
6. **Seeds are first-class.** Every generated layout is reproducible from its seed. Reset advances the episode seed deliberately; it does not use ambient `Math.random()`.
7. **Authored MJCF is preserved.** Generated fragments are layered onto authored MJCF and marked so recomposition does not duplicate them. Never write generated output back into the authored source.
8. **Keep MuJoCo at the boundary.** Composition produces MJCF and metadata. A runtime adapter owns compilation, model installation, body/joint lookup, and live state updates.
9. **Stable identity beats spatial guessing.** Generated objects receive stable names/IDs within a composition. Runtime body IDs are model-local and must not be persisted as scene identity.
10. **Build the default workcell first.** The existing Panda stacking task remains a fixture/example built from generic scene assets, not a special case in the core composer.

## Intended pipeline

```
SceneDefinition + SceneAssetRegistry
              |
              v
      SceneComposer (pure)
              |
       authored MJCF + generated fragments
              |
              v
       Simulation assembler <---- Robot configuration
              |
              v
       MuJoCo compile / runtime adapter
              |
       reset-phase variation on live state
```

## Current migration strategy

The Scene workspace maintains an editable `SceneDefinition` draft, lists registered assets from `listDefaultSceneAssets`, and supports adding/removing assets, toggling entities, and editing supported parameters in a persistent right-side inspector. The asset palette uses one shared Three.js renderer to show lit 3D previews rather than CSS silhouettes. The applied definition is passed through `MujocoSim` to `SimulationAssembler`; when present, the assembler uses the generic `SceneComposer` directly. The default asset catalog includes primitives, work surfaces, drop plates, and open-top pick bins. A pick bin emits free-joint object bodies in a deterministic grid, with the bin world translation applied by the asset builder; generated item bodies use the `cube_` prefix so existing ground-truth targeting can enumerate them. Primitive box/cylinder/sphere/plate assets can optionally compile as dynamic free-joint bodies; dynamic bodies are emitted at world scope because MuJoCo free joints cannot be nested under scene anchor bodies. Material color/alpha, mass, contact dimension, and sliding/torsional/rolling friction are compiled into MJCF. Legacy cube scatter remains a separate population asset.

## Deliberate non-goals for this stage

- No robot registry in the scene subsystem.
- No visual programming language for scene construction.
- No generic arbitrary-MJCF AST/editor rewrite.
- No runtime mutation of topology during reset.
- No durable project-level persistence or schema-generated inspector yet; the current right-side inspector has explicit controls for the supported asset types.
