import {
  composeDefaultWorkcell,
  createDefaultWorkcellDefinition,
  type SceneComponentToggles,
  type SceneVariationProfile,
} from "./scene/DefaultWorkcell";
import { createDefaultSceneAssetRegistry } from "./scene/DefaultSceneAssets";
import { composeSceneDefinition } from "./scene/SceneComposer";
import type { SceneDefinition } from "./scene/SceneModel";

export type ScenePresetId = "stacking-workcell" | "single-pick-workcell";

export interface SimulationAssemblyInput {
  /** Robot model MJCF after robot-specific runtime patches and dependency loading. */
  robotModelXml: string;
  scenePreset: ScenePresetId;
  variation: SceneVariationProfile;
  components: SceneComponentToggles;
  seed?: number;
  /** Authoritative editable scene; when supplied, legacy preset fields are compatibility metadata only. */
  sceneDefinition?: SceneDefinition;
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
  const definition = input.sceneDefinition ?? createDefaultWorkcellDefinition(
    input.scenePreset === "stacking-workcell", input.variation, input.components,
  );
  const mjcf = input.sceneDefinition
    ? composeSceneDefinition(input.robotModelXml, definition, createDefaultSceneAssetRegistry(), seed).xml
    : composeDefaultWorkcell(
        input.robotModelXml,
        input.scenePreset === "stacking-workcell",
        input.variation,
        seed,
        input.components,
      );
  return { mjcf, scenePreset: input.scenePreset, seed };
}
