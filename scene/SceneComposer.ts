/**
 * Scene composition primitives.
 *
 * Authored MJCF is the source of truth. Generated components and episode
 * variation are layered onto it at load/apply time and never written back into
 * the authored document.
 */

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
  {
    id: "stacking-cube-population",
    label: "Cube population",
    description: "Generate the movable cubes from the active variation profile.",
    defaultEnabled: true,
  },
  {
    id: "stacking-destination",
    label: "Stacking destination",
    description: "Add the destination platform and its keep-out clearance.",
    defaultEnabled: true,
  },
  {
    id: "single-pick-object",
    label: "Single object and tray",
    description: "Add the single-cube pick-and-place example and tray.",
    defaultEnabled: true,
  },
];

export const DEFAULT_SCENE_COMPONENTS: SceneComponentToggles = {
  "stacking-cube-population": true,
  "stacking-destination": true,
  "single-pick-object": true,
};

export interface CircleKeepOutZone {
  id: string;
  center: readonly [number, number];
  radius: number;
}

export interface AnnulusSpawnRegion {
  center: readonly [number, number];
  minRadius: number;
  maxRadius: number;
}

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
  keepOutZones: [
    { id: "stack-base-clearance", center: [0.6, 0], radius: 0.35 },
  ],
  minimumSeparation: Math.sqrt(0.004),
  objectHeight: 0.02,
  maxAttemptsPerObject: 500,
  seed: 1,
};

const CUBE_COLORS = [
  "0.8 0.1 0.1 1",
  "0.0 0.8 0.8 1",
  "0.1 0.8 0.1 1",
  "0.8 0.8 0.1 1",
];

export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function centerXIsFinite(center: readonly [number, number]): boolean {
  return Number.isFinite(center[0]) && Number.isFinite(center[1]);
}

export function generateCubePlacements(
  profile: SceneVariationProfile,
  seed = profile.seed,
): CubePlacement[] {
  const random = createSeededRandom(seed);
  const placements: CubePlacement[] = [];
  const [centerX, centerY] = profile.spawnRegion.center;
  const { minRadius, maxRadius } = profile.spawnRegion;

  if (!Number.isInteger(profile.objectCount) || profile.objectCount < 0) {
    throw new Error("Scene variation objectCount must be a non-negative integer");
  }
  if (!Number.isFinite(minRadius) || !Number.isFinite(maxRadius) || minRadius < 0 || maxRadius <= minRadius) {
    throw new Error("Scene variation spawn region must have maxRadius > minRadius >= 0");
  }
  if (!Number.isInteger(seed)) throw new Error("Scene variation seed must be an integer");
  if (!centerXIsFinite(profile.spawnRegion.center)) throw new Error("Scene variation spawn center must be finite");
  if (!Number.isFinite(profile.minimumSeparation) || profile.minimumSeparation < 0) {
    throw new Error("Scene variation minimumSeparation must be a non-negative number");
  }
  if (!Number.isInteger(profile.maxAttemptsPerObject) || profile.maxAttemptsPerObject < 1) {
    throw new Error("Scene variation maxAttemptsPerObject must be a positive integer");
  }
  if (!Number.isFinite(profile.objectHeight)) throw new Error("Scene variation objectHeight must be finite");
  for (const zone of profile.keepOutZones) {
    if (!Number.isFinite(zone.center[0]) || !Number.isFinite(zone.center[1]) || !Number.isFinite(zone.radius) || zone.radius < 0) {
      throw new Error(`Keep-out zone "${zone.id}" must have a non-negative radius`);
    }
  }

  for (let index = 0; index < profile.objectCount; index++) {
    let accepted: { x: number; y: number } | null = null;

    for (let attempt = 0; attempt < profile.maxAttemptsPerObject; attempt++) {
      const radius = Math.sqrt(
        random() * (maxRadius * maxRadius - minRadius * minRadius) + minRadius * minRadius,
      );
      const angle = random() * Math.PI * 2;
      const x = centerX + radius * Math.cos(angle);
      const y = centerY + radius * Math.sin(angle);

      const blocked = profile.keepOutZones.some(zone => {
        const dx = x - zone.center[0];
        const dy = y - zone.center[1];
        return dx * dx + dy * dy < zone.radius * zone.radius;
      });
      if (blocked) continue;

      const tooClose = placements.some(existing =>
        (existing.x - x) ** 2 + (existing.y - y) ** 2 < profile.minimumSeparation ** 2,
      );
      if (tooClose) continue;

      accepted = { x, y };
      break;
    }

    if (!accepted) {
      throw new Error(
        `Unable to place cube${index}: constraints exhausted ${profile.maxAttemptsPerObject} attempts (seed ${seed})`,
      );
    }

    placements.push({
      index,
      name: `cube${index}`,
      x: accepted.x,
      y: accepted.y,
      z: profile.objectHeight,
    });
  }
  return placements;
}

/** Remove only generated blocks; authored MJCF remains untouched. */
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

export function composeDefaultWorkcell(
  authoredXml: string,
  isStacking: boolean,
  variationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION,
  seed = variationProfile.seed,
  componentToggles: SceneComponentToggles = DEFAULT_SCENE_COMPONENTS,
): string {
  if (isStacking) {
    const components: SceneComponent[] = [];
    if (componentToggles["stacking-cube-population"] !== false) {
      const effectiveProfile = componentToggles["stacking-destination"] === false
        ? { ...variationProfile, keepOutZones: variationProfile.keepOutZones.filter(zone => zone.id !== "stack-base-clearance") }
        : variationProfile;
      const placements = generateCubePlacements(effectiveProfile, seed);
      const cubes = placements.map((placement, index) => {
        const color = CUBE_COLORS[index % CUBE_COLORS.length];
        return `<body name="${placement.name}" pos="${placement.x.toFixed(3)} ${placement.y.toFixed(3)} ${placement.z.toFixed(3)}"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body>`;
      }).join("");
      components.push({ id: "stacking-cube-population", worldbodyXml: cubes });
    }
    if (componentToggles["stacking-destination"] !== false) {
      components.push({
        id: "stacking-destination",
        worldbodyXml: '<body name="stack_base" pos="0.6 0 0.0"><geom type="box" size="0.1 0.1 0.005" rgba="0.3 0.3 0.3 1"/></body>',
      });
    }
    return composeSceneXml(authoredXml, components);
  }

  if (componentToggles["single-pick-object"] === false) return stripGeneratedSceneComponents(authoredXml);
  const singleCubeAndTray = '<body name="cube" pos="0.4 -0.1 0.04"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="1 0 0 1" mass="0.05" friction="2 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body><body name="tray" pos="0.4 0.2 0.0"><geom type="box" size="0.16 0.16 0.005" pos="0 0 0.005" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.16 0.005 0.02" pos="0 0.16 0.02" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.005 0.16 0.02" pos="-0.16 0 0.02" rgba="0.8 0.8 0.8 1"/></body>';
  return composeSceneXml(authoredXml, [{ id: "single-pick-object", worldbodyXml: singleCubeAndTray }]);
}
