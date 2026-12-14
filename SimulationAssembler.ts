import {
  composeDefaultWorkcell,
  type SceneComponentToggles,
  type SceneVariationProfile,
} from "./scene/DefaultWorkcell";

export type ScenePresetId = "stacking-workcell" | "single-pick-workcell";

export interface SimulationAssemblyInput {
  /** Robot model MJCF after robot-specific runtime patches and dependency loading. */
  robotModelXml: string;
  scenePreset: ScenePresetId;
  variation: SceneVariationProfile;
  components: SceneComponentToggles;
  seed?: number;
}

export interface SimulationAssemblyResult {
  mjcf: string;
  scenePreset: ScenePresetId;
  seed: number;
}

/**
 * Application boundary that combines a separately loaded robot model with the
 * selected environment preset. It does not own robot loading or MuJoCo runtime state.
 */
export function assembleSimulation(input: SimulationAssemblyInput): SimulationAssemblyResult {
  const seed = input.seed ?? input.variation.seed;
  const mjcf = composeDefaultWorkcell(
    input.robotModelXml,
    input.scenePreset === "stacking-workcell",
    input.variation,
    seed,
    input.components,
  );
  return { mjcf, scenePreset: input.scenePreset, seed };
}
