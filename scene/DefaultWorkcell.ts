import { SceneAssetRegistry } from "./AssetRegistry";
import { createSceneEntityId, type SceneDefinition, type SceneEntity } from "./SceneModel";
import { createDefaultSceneAssetRegistry, getDefaultAssetParameters } from "./DefaultSceneAssets";
import { composeSceneDefinition } from "./SceneComposer";
import { createSeededRandom, generateSeparatedPoints, type CircleExclusion } from "./VariationEngine";
import type { AnnulusRegion, SpreadRegion } from "./VariationEngine";

export interface SceneComponentDefinition {
  id: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
}
export type SceneComponentToggles = Record<string, boolean>;

export const SCENE_COMPONENTS: SceneComponentDefinition[] = [
  { id: "object-population", label: "Object population", description: "Generate movable objects using the configured distribution strategy.", defaultEnabled: true },
  { id: "stacking-destination", label: "Stacking destination", description: "Add the destination platform and its keep-out clearance.", defaultEnabled: true },
  { id: "single-pick-object", label: "Single object and tray", description: "Add the single-cube pick-and-place example and tray.", defaultEnabled: true },
];

export const DEFAULT_SCENE_COMPONENTS: SceneComponentToggles = {
  "object-population": true,
  "stacking-destination": true,
  "single-pick-object": true,
};

export interface CircleKeepOutZone extends CircleExclusion {}
export interface AnnulusSpawnRegion extends AnnulusRegion {}

export interface SceneVariationProfile {
  id: string;
  objectCount: number;
  strategy?: "random" | "grid" | "jittered-grid" | "random-annulus";
  spreadRegion?: SpreadRegion;
  shape?: "box" | "sphere" | "cylinder";
  itemGeometry: { sizeX?: number; sizeY?: number; sizeZ?: number; radius?: number; height?: number };
  gridSpacing?: number;
  jitterFraction?: number;
  spawnRegion: AnnulusSpawnRegion;
  keepOutZones: CircleKeepOutZone[];
  minimumSeparation: number;
  maxAttemptsPerObject: number;
  seed: number;
}

export interface CubePlacement {
  index: number;
  name: string;
  x: number;
  y: number;
  z: number;
}

export const DEFAULT_STACKING_VARIATION: SceneVariationProfile = {
  id: "stacking-cubes-v1",
  objectCount: 20,
  strategy: "random",
  spreadRegion: { shape: "circle", center: [0, 0], radius: 0.8 },
  shape: "box",
  itemGeometry: getDefaultAssetParameters("primitive-box"),
  gridSpacing: 0.08,
  jitterFraction: 0.1,
  spawnRegion: { center: [0, 0], minRadius: 0, maxRadius: 0.8 },
  keepOutZones: [
    { id: "robot-base-clearance", center: [0, -0.12], radius: 0.35, shape: "circle" },
    { id: "stack-base-clearance", center: [0.6, 0], radius: 0.125, shape: "square", size: 0.25 },
  ],
  minimumSeparation: Math.sqrt(0.004),
  maxAttemptsPerObject: 500,
  seed: 1,
};

export { createSeededRandom };

export function generateCubePlacements(profile: SceneVariationProfile, seed = profile.seed): CubePlacement[] {
  const points = generateSeparatedPoints({
    count: profile.objectCount,
    region: profile.spawnRegion,
    exclusions: profile.keepOutZones,
    minimumSeparation: profile.minimumSeparation,
    maxAttemptsPerPoint: profile.maxAttemptsPerObject,
  }, seed);
  return points.map((point, index) => ({
    index,
    name: `cube${index}`,
    x: point.x,
    y: point.y,
    z: 0,
  }));
}

/**
 * Shared constructor for preset and user-created populations.
 * IDs are unique per scene instance and persisted with the scene definition.
 */
export function createPopulationSceneEntity(options: {
  variationProfile?: SceneVariationProfile;
  id?: string;
  enabled?: boolean;
  position?: readonly [number, number, number];
  objectCount?: number;
  shape?: "box" | "sphere" | "cylinder";
} = {}): SceneEntity {
  const profile = structuredClone(options.variationProfile ?? DEFAULT_STACKING_VARIATION);
  const id = options.id ?? createSceneEntityId("object-population");
  const shape = options.shape ?? profile.shape ?? "box";
  const geometryAssetId = shape === "sphere"
    ? "primitive-sphere"
    : shape === "cylinder"
      ? "primitive-cylinder"
      : "primitive-box";
  const itemGeometry = options.shape && options.shape !== profile.shape
    ? getDefaultAssetParameters(geometryAssetId)
    : profile.itemGeometry;
  return {
    id,
    asset: "object-population",
    enabled: options.enabled ?? true,
    pose: { position: options.position ?? [0, 0, shape === "sphere"
      ? (itemGeometry.radius ?? 0.05)
      : shape === "cylinder"
        ? (itemGeometry.height ?? 0.1) / 2
        : (itemGeometry.sizeZ ?? 0.1) / 2] },
    parameters: {
      distribution: { ...profile, objectCount: options.objectCount ?? profile.objectCount, shape, itemGeometry },
      color: "#71849d",
      alpha: 1,
      mass: 0.05,
      friction: 1.2,
      condim: 4,
    },
  };
}

/** Translate the current example preset into the serializable scene model. */
export function createDefaultWorkcellDefinition(
  isStacking: boolean,
  variationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION,
  componentToggles: SceneComponentToggles = DEFAULT_SCENE_COMPONENTS,
): SceneDefinition {
  const entities: SceneDefinition["entities"] = isStacking
    ? [
        createPopulationSceneEntity({
          enabled: componentToggles["object-population"] !== false,
          variationProfile: componentToggles["stacking-destination"] === false
            ? { ...variationProfile, keepOutZones: variationProfile.keepOutZones.filter(zone => zone.id !== "stack-base-clearance") }
            : variationProfile,
        }),
        {
          id: createSceneEntityId("stacking-destination"),
          asset: "stacking-destination",
          enabled: componentToggles["stacking-destination"] !== false,
          // The entity pose is the sole source of placement.
          pose: { position: [0.6, 0, 0] },
          parameters: { sizeX: 0.2, sizeY: 0.2, sizeZ: 0.01, color: "#4d4d4d", alpha: 1 },
        },
      ]
    : [
        { id: "single-pick-object", asset: "single-pick-object", enabled: componentToggles["single-pick-object"] !== false },
      ];
  return {
    id: isStacking ? "default-stacking-workcell" : "default-single-pick-workcell",
    version: 1,
    entities,
  };
}

/** Compatibility adapter: compile the current example preset through the generic scene composer. */
export function composeDefaultWorkcell(
  authoredXml: string,
  isStacking: boolean,
  variationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION,
  seed = variationProfile.seed,
  componentToggles: SceneComponentToggles = DEFAULT_SCENE_COMPONENTS,
): string {
  const definition = createDefaultWorkcellDefinition(isStacking, variationProfile, componentToggles);
  const registry = createDefaultSceneAssetRegistry();
  return composeSceneDefinition(authoredXml, definition, registry, seed).xml;
}
