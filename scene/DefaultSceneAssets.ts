import { SceneAssetRegistry } from "./AssetRegistry";
import type { SceneAsset } from "./SceneModel";
import { generateSeparatedPoints } from "./VariationEngine";

interface StackingVariationProfile {
  objectCount: number;
  spawnRegion: { center: readonly [number, number]; minRadius: number; maxRadius: number };
  keepOutZones: { id: string; center: readonly [number, number]; radius: number }[];
  minimumSeparation: number;
  objectHeight: number;
  maxAttemptsPerObject: number;
}

const CUBE_COLORS = ["0.8 0.1 0.1 1", "0.0 0.8 0.8 1", "0.1 0.8 0.1 1", "0.8 0.8 0.1 1"];

function numeric(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Scene asset parameter "${name}" must be finite`);
  return value;
}

/** Example assets for the default workcell; the generic composer knows nothing about them. */
export function createDefaultSceneAssetRegistry(): SceneAssetRegistry {
  const registry = new SceneAssetRegistry();
  const population: SceneAsset = {
    id: "stacking-cube-population",
    kind: "population",
    label: "Cube population",
    description: "A reproducible population of free-joint manipulation cubes.",
    build(parameters, context) {
      const profile = parameters.profile as StackingVariationProfile;
      if (!profile || !profile.spawnRegion || !Array.isArray(profile.keepOutZones)) {
        throw new Error("Cube population requires a valid variation profile");
      }
      if (!Number.isFinite(profile.objectHeight)) throw new Error("Cube population objectHeight must be finite");
      const placements = generateSeparatedPoints({
        count: profile.objectCount,
        region: profile.spawnRegion,
        exclusions: profile.keepOutZones,
        minimumSeparation: profile.minimumSeparation,
        maxAttemptsPerPoint: profile.maxAttemptsPerObject,
      }, context.seed);
      const worldbodyXml = placements.map((placement, index) => {
        const color = CUBE_COLORS[index % CUBE_COLORS.length];
        return `<body name="cube${index}" pos="${placement.x.toFixed(3)} ${placement.y.toFixed(3)} ${profile.objectHeight.toFixed(3)}"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body>`;
      }).join("");
      return { worldbodyXml };
    },
  };
  const destination: SceneAsset = {
    id: "stacking-destination",
    kind: "fixture",
    label: "Stacking destination",
    description: "Static platform used as the stacking target.",
    build(parameters) {
      const x = numeric(parameters.x ?? 0.6, "x");
      const y = numeric(parameters.y ?? 0, "y");
      const z = numeric(parameters.z ?? 0, "z");
      return { worldbodyXml: `<body name="stack_base" pos="${x} ${y} ${z}"><geom type="box" size="0.1 0.1 0.005" rgba="0.3 0.3 0.3 1"/></body>` };
    },
  };
  const singlePick: SceneAsset = {
    id: "single-pick-object",
    kind: "object",
    label: "Single pick object and tray",
    description: "Single-cube pick-and-place example geometry.",
    build() {
      return { worldbodyXml: '<body name="cube" pos="0.4 -0.1 0.04"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="1 0 0 1" mass="0.05" friction="2 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body><body name="tray" pos="0.4 0.2 0.0"><geom type="box" size="0.16 0.16 0.005" pos="0 0 0.005" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.16 0.005 0.02" pos="0 0.16 0.02" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.005 0.16 0.02" pos="-0.16 0 0.02" rgba="0.8 0.8 0.8 1"/></body>' };
    },
  };
  return registry.register(population).register(destination).register(singlePick);
}

/** Read-only catalog for the default example workcell. */
export function listDefaultSceneAssets() {
  return createDefaultSceneAssetRegistry().list();
}
