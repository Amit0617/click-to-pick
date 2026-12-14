/**
 * Pure MJCF scene composition.
 *
 * Generic scenes are expressed as SceneDefinitions and composed from registered
 * non-robot assets. The legacy workcell API below is intentionally only an adapter.
 */
import { SceneAssetRegistry } from "./AssetRegistry";
import type { SceneAsset, SceneCompositionResult, SceneDefinition } from "./SceneModel";
import { applyVariationRules, generateSeparatedPoints, type CircleExclusion } from "./VariationEngine";
import type { AnnulusRegion } from "./VariationEngine";

export interface SceneComponent {
  id: string;
  worldbodyXml: string;
}

export interface SceneComponentDefinition {
  id: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
}
export type SceneComponentToggles = Record<string, boolean>;

export const SCENE_COMPONENTS: SceneComponentDefinition[] = [
  { id: "stacking-cube-population", label: "Cube population", description: "Generate movable cubes from the active variation profile.", defaultEnabled: true },
  { id: "stacking-destination", label: "Stacking destination", description: "Add the destination platform and its keep-out clearance.", defaultEnabled: true },
  { id: "single-pick-object", label: "Single object and tray", description: "Add the single-cube pick-and-place example and tray.", defaultEnabled: true },
];

export const DEFAULT_SCENE_COMPONENTS: SceneComponentToggles = {
  "stacking-cube-population": true,
  "stacking-destination": true,
  "single-pick-object": true,
};

export interface CircleKeepOutZone extends CircleExclusion {}
export interface AnnulusSpawnRegion extends AnnulusRegion {}

export interface SceneVariationProfile {
  id: string;
  objectCount: number;
  spawnRegion: AnnulusSpawnRegion;
  keepOutZones: CircleKeepOutZone[];
  minimumSeparation: number;
  objectHeight: number;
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
  spawnRegion: { center: [0, 0], minRadius: 0.35, maxRadius: 0.8 },
  keepOutZones: [{ id: "stack-base-clearance", center: [0.6, 0], radius: 0.35 }],
  minimumSeparation: Math.sqrt(0.004),
  objectHeight: 0.02,
  maxAttemptsPerObject: 500,
  seed: 1,
};

const CUBE_COLORS = ["0.8 0.1 0.1 1", "0.0 0.8 0.8 1", "0.1 0.8 0.1 1", "0.8 0.8 0.1 1"];

export { createSeededRandom } from "./VariationEngine";

export function generateCubePlacements(profile: SceneVariationProfile, seed = profile.seed): CubePlacement[] {
  if (!Number.isFinite(profile.objectHeight)) throw new Error("Scene variation objectHeight must be finite");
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
    z: profile.objectHeight,
  }));
}

/** Remove generated blocks only; authored MJCF remains untouched. */
export function stripGeneratedSceneComponents(xml: string): string {
  return xml.replace(
    /\s*<!-- scene-component:start:[a-z0-9][a-z0-9._:-]* -->[\s\S]*?<!-- scene-component:end:[a-z0-9][a-z0-9._:-]* -->/gi,
    "",
  );
}

export function composeSceneXml(baseXml: string, components: SceneComponent[]): string {
  const authoredXml = stripGeneratedSceneComponents(baseXml);
  if (components.length === 0) return authoredXml;
  const closingWorldbody = /<\/worldbody\s*>/i;
  if (!/<worldbody\b[^>]*>/i.test(authoredXml) || !closingWorldbody.test(authoredXml)) {
    throw new Error("Cannot compose scene: MJCF must contain a complete <worldbody> element");
  }
  const componentXml = components.map(component => {
    if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(component.id)) {
      throw new Error("Scene component ids must be stable XML-comment-safe identifiers");
    }
    return `\n    <!-- scene-component:start:${component.id} -->\n    ${component.worldbodyXml}\n    <!-- scene-component:end:${component.id} -->`;
  }).join("");
  return authoredXml.replace(closingWorldbody, `${componentXml}\n  </worldbody>`);
}

function numeric(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Scene asset parameter "${name}" must be finite`);
  return value;
}

export function createDefaultSceneAssetRegistry(): SceneAssetRegistry {
  const registry = new SceneAssetRegistry();
  const population: SceneAsset = {
    id: "stacking-cube-population",
    kind: "population",
    label: "Cube population",
    description: "A reproducible population of free-joint manipulation cubes.",
    build(parameters, context) {
      const profile = parameters.profile as SceneVariationProfile;
      if (!profile || !profile.spawnRegion || !Array.isArray(profile.keepOutZones)) {
        throw new Error("Cube population requires a valid variation profile");
      }
      const placements = generateCubePlacements(profile, context.seed);
      const worldbodyXml = placements.map((placement, index) => {
        const color = CUBE_COLORS[index % CUBE_COLORS.length];
        return `<body name="${placement.name}" pos="${placement.x.toFixed(3)} ${placement.y.toFixed(3)} ${placement.z.toFixed(3)}"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body>`;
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

/** Generic deterministic composer. Assets know how to build themselves; this function knows only the scene contract. */
export function composeSceneDefinition(
  authoredXml: string,
  definition: SceneDefinition,
  registry: SceneAssetRegistry,
  seed: number,
): SceneCompositionResult {
  const components: SceneComponent[] = [];
  const seen = new Set<string>();
  const buildEntities = applyVariationRules(definition.entities, definition.variation ?? [], "build", seed);
  for (const entity of buildEntities) {
    if (entity.enabled === false) continue;
    if (!entity.id.trim() || seen.has(entity.id)) throw new Error(`Scene entity id "${entity.id}" is empty or duplicated`);
    seen.add(entity.id);
    const asset = registry.require(entity.asset);
    const fragment = asset.build(entity.parameters ?? {}, {
      sceneId: definition.id,
      entityId: entity.id,
      seed,
    });
    if (!fragment || typeof fragment.worldbodyXml !== "string") {
      throw new Error(`Scene asset "${asset.id}" did not return worldbody XML`);
    }
    const safeId = entity.id.replace(/[^a-zA-Z0-9_]/g, "_");
    let worldbodyXml = fragment.worldbodyXml;
    if (entity.pose) {
      const position = entity.pose.position ?? [0, 0, 0];
      if (!position.every(Number.isFinite)) throw new Error(`Scene entity "${entity.id}" has a non-finite position`);
      const quaternion = entity.pose.quaternion;
      if (quaternion && (!quaternion.every(Number.isFinite) || Math.hypot(...quaternion) < 1e-9)) {
        throw new Error(`Scene entity "${entity.id}" has an invalid quaternion`);
      }
      const pos = position.map(value => value.toFixed(6)).join(" ");
      const quat = quaternion ? ` quat="${quaternion.map(value => value.toFixed(8)).join(" ")}"` : "";
      worldbodyXml = `<body name="scene_anchor_${safeId}" pos="${pos}"${quat}>${worldbodyXml}</body>`;
    }
    components.push({ id: entity.id, worldbodyXml });
  }
  return {
    xml: composeSceneXml(authoredXml, components),
    sceneId: definition.id,
    seed,
    entityIds: components.map(component => component.id),
  };
}

const DEFAULT_REGISTRY = createDefaultSceneAssetRegistry();

/**
 * Compatibility adapter for the current UI/runtime. Stacking is a scene definition
 * assembled from reusable assets; the generic composer has no stacking-specific logic.
 */
export function composeDefaultWorkcell(
  authoredXml: string,
  isStacking: boolean,
  variationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION,
  seed = variationProfile.seed,
  componentToggles: SceneComponentToggles = DEFAULT_SCENE_COMPONENTS,
): string {
  const entities = isStacking
    ? [
        {
          id: "stacking-cube-population",
          asset: "stacking-cube-population",
          enabled: componentToggles["stacking-cube-population"] !== false,
          parameters: {
            profile: componentToggles["stacking-destination"] === false
              ? { ...variationProfile, keepOutZones: variationProfile.keepOutZones.filter(zone => zone.id !== "stack-base-clearance") }
              : variationProfile,
          },
        },
        {
          id: "stacking-destination",
          asset: "stacking-destination",
          enabled: componentToggles["stacking-destination"] !== false,
          parameters: { x: 0.6, y: 0, z: 0 },
        },
      ]
    : [
        { id: "single-pick-object", asset: "single-pick-object", enabled: componentToggles["single-pick-object"] !== false },
      ];
  return composeSceneDefinition(
    authoredXml,
    { id: isStacking ? "default-stacking-workcell" : "default-single-pick-workcell", version: 1, entities },
    DEFAULT_REGISTRY,
    seed,
  ).xml;
}
