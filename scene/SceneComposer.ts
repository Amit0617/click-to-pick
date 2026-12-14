/**
 * Scene composition primitives.
 *
 * Scene composition is deliberately independent of MuJoCo WASM, React, and
 * RobotLoader. It turns authored MJCF plus reusable worldbody components and
 * a variation profile into a complete MJCF document.
 */

export interface SceneComponent {
  id: string;
  worldbodyXml: string;
}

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
  spawnRegion: {
    center: [0, 0],
    minRadius: 0.35,
    maxRadius: 0.8,
  },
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

/** Small deterministic PRNG. A local instance prevents coupling to Math.random. */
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

function isInsideKeepOutZone(
  x: number,
  y: number,
  zones: CircleKeepOutZone[],
): boolean {
  return zones.some(([cx, cy] => {
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy < zones.find(zone => zone.center[0] === cx && zone.center[1] === cy)!.radius ** 2;
  }));
}

/**
 * Generate non-overlapping placements from a profile.
 * Throws rather than silently returning fewer objects when constraints cannot
 * be satisfied; incomplete workcells are much harder to debug downstream.
 */
export function generateCubePlacements(
  profile: SceneVariationProfile,
  seed = profile.seed,
): CubePlacement[] {
  const random = createSeededRandom(seed);
  const placements: CubePlacement[] = [];
  const [centerX, centerY] = profile.spawnRegion.center;
  const { minRadius, maxRadius } = profile.spawnRegion;

  if (profile.objectCount < 0 || !Number.isInteger(profile.objectCount)) {
    throw new Error("Scene variation objectCount must be a non-negative integer");
  }
  if (minRadius < 0 || maxRadius <= minRadius) {
    throw new Error("Scene variation spawn region must have maxRadius > minRadius >= 0");
  }
  if (profile.minimumSeparation < 0) {
    throw new Error("Scene variation minimumSeparation cannot be negative");
  }

  for (let index = 0; index < profile.objectCount; index++) {
    let accepted: { x: number; y: number } | null = null;

    for (let attempt = 0; attempt < profile.maxAttemptsPerObject; attempt++) {
      // Uniform density over annular area, rather than uniform radius.
      const radius = Math.sqrt(
        random() * (maxRadius * maxRadius - minRadius * minRadius) +
        minRadius * minRadius,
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
        (existing.x - x) ** 2 + (existing.y - y) ** 2 <
          profile.minimumSeparation ** 2,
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

/** Append reusable components to an authored MJCF worldbody. */
export function composeSceneXml(
  baseXml: string,
  components: SceneComponent[],
): string {
  if (components.length === 0) return baseXml;
  const closingWorldbody = /<\\/worldbody\\s*>/i;
  if (!/<worldbody\\b[^>]*>/i.test(baseXml) || !closingWorldbody.test(baseXml)) {
    throw new Error("Cannot compose scene: MJCF must contain a complete <worldbody> element");
  }

  const componentXml = components.map(component => {
    if (!component.id.trim()) throw new Error("Scene components require a stable id");
    return `\\n    <!-- scene-component:${component.id} -->\\n    ${component.worldbodyXml}`;
  }).join("");

  return baseXml.replace(closingWorldbody, `${componentXml}\\n  </worldbody>`);
}

/** Compose the demo workcell from independent, named scene components. */
export function composeDefaultWorkcell(
  baseXml: string,
  isStacking: boolean,
  seed = DEFAULT_STACKING_VARIATION.seed,
): string {
  if (isStacking) {
    const placements = generateCubePlacements(DEFAULT_STACKING_VARIATION, seed);
    const cubes = placements.map((placement, index) => {
      const color = CUBE_COLORS[index % CUBE_COLORS.length];
      return `<body name="${placement.name}" pos="${placement.x.toFixed(3)} ${placement.y.toFixed(3)} ${placement.z.toFixed(3)}"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body>`;
    }).join("");
    const stackBase = '<body name="stack_base" pos="0.6 0 0.0"><geom type="box" size="0.1 0.1 0.005" rgba="0.3 0.3 0.3 1"/></body>';

    return composeSceneXml(baseXml, [
      { id: "stacking-cube-population", worldbodyXml: cubes },
      { id: "stacking-destination", worldbodyXml: stackBase },
    ]);
  }

  const singleCubeAndTray = '<body name="cube" pos="0.4 -0.1 0.04"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="1 0 0 1" mass="0.05" friction="2 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body><body name="tray" pos="0.4 0.2 0.0"><geom type="box" size="0.16 0.16 0.005" pos="0 0 0.005" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.16 0.005 0.02" pos="0 0.16 0.02" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.005 0.16 0.02" pos="-0.16 0 0.02" rgba="0.8 0.8 0.8 1"/></body>';
  return composeSceneXml(baseXml, [
    { id: "single-pick-object", worldbodyXml: singleCubeAndTray },
  ]);
}
