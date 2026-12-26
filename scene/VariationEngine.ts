/**
 * Deterministic variation primitives shared by scene build and episode reset.
 * Build-phase variation may alter topology and therefore requires recompilation.
 * Reset-phase variation must only update state already represented by the compiled model.
 */

export type VariationPhase = "build" | "reset";

export interface UniformDistribution {
  type: "uniform";
  min: number;
  max: number;
}

export interface ChoiceDistribution<T = string> {
  type: "choice";
  values: readonly T[];
}

export type Distribution<T = number> = UniformDistribution | ChoiceDistribution<T>;

export interface VariationRule<T = unknown> {
  id: string;
  phase: VariationPhase;
  targetEntityIds: readonly string[];
  property: string;
  distribution: Distribution<T>;
}

export interface AnnulusRegion {
  center: readonly [number, number];
  minRadius: number;
  maxRadius: number;
}

export interface CircleExclusion {
  id: string;
  center: readonly [number, number];
  radius: number;
}

export interface SeparatedPointOptions {
  count: number;
  region: AnnulusRegion;
  exclusions?: readonly CircleExclusion[];
  minimumSeparation: number;
  maxAttemptsPerPoint?: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export function createSeededRandom(seed: number): () => number {
  if (!Number.isInteger(seed)) throw new Error("Variation seed must be an integer");
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleDistribution<T>(distribution: Distribution<T>, random: () => number): T | number {
  if (distribution.type === "choice") {
    if (distribution.values.length === 0) throw new Error("Choice distribution requires at least one value");
    return distribution.values[Math.floor(random() * distribution.values.length)];
  }
  if (!Number.isFinite(distribution.min) || !Number.isFinite(distribution.max) || distribution.max < distribution.min) {
    throw new Error("Uniform distribution requires finite max >= min");
  }
  return distribution.min + random() * (distribution.max - distribution.min);
}

/** Deterministic centered grid placement with radial bounds, exclusions and clearance. */
export function generateGridPoints(options: SeparatedPointOptions): Point2D[] {
  const { count, region, minimumSeparation } = options;
  if (!Number.isInteger(count) || count < 0) throw new Error("Point count must be a non-negative integer");
  if (!Number.isFinite(minimumSeparation) || minimumSeparation < 0) throw new Error("Minimum separation must be non-negative");
  if (region.maxRadius <= 0 || region.minRadius < 0 || region.maxRadius <= region.minRadius) {
    throw new Error("Grid region requires maxRadius > minRadius >= 0");
  }
  if (count === 0) return [];
  const spacing = Math.max(minimumSeparation, 0.001);
  const side = Math.max(1, Math.ceil(Math.sqrt(count) * 2));
  const candidates: Point2D[] = [];
  for (let row = -side; row <= side; row++) {
    for (let column = -side; column <= side; column++) {
      const x = region.center[0] + column * spacing;
      const y = region.center[1] + row * spacing;
      const radius = Math.hypot(x - region.center[0], y - region.center[1]);
      if (radius < region.minRadius || radius > region.maxRadius) continue;
      if ((options.exclusions ?? []).some(zone => Math.hypot(x - zone.center[0], y - zone.center[1]) < zone.radius)) continue;
      candidates.push({ x, y });
    }
  }
  candidates.sort((a, b) => Math.hypot(a.x - region.center[0], a.y - region.center[1]) - Math.hypot(b.x - region.center[0], b.y - region.center[1]));
  if (candidates.length < count) throw new Error(`Grid distribution can fit only ${candidates.length} items with the current region and exclusions`);
  return candidates.slice(0, count);
}

/** Area-uniform annulus sampling with exclusion zones and pairwise clearance. */
export function generateSeparatedPoints(
  options: SeparatedPointOptions,
  seed: number,
): Point2D[] {
  const { count, region, minimumSeparation } = options;
  const maxAttempts = options.maxAttemptsPerPoint ?? 500;
  if (!Number.isInteger(count) || count < 0) throw new Error("Point count must be a non-negative integer");
  if (!Number.isFinite(region.minRadius) || !Number.isFinite(region.maxRadius) ||
      region.minRadius < 0 || region.maxRadius <= region.minRadius) {
    throw new Error("Annulus requires maxRadius > minRadius >= 0");
  }
  if (!region.center.every(Number.isFinite)) throw new Error("Annulus center must be finite");
  for (const zone of options.exclusions ?? []) {
    if (!zone.center.every(Number.isFinite) || !Number.isFinite(zone.radius) || zone.radius < 0) {
      throw new Error(`Exclusion zone "${zone.id}" must have a finite center and non-negative radius`);
    }
  }
  if (!Number.isFinite(minimumSeparation) || minimumSeparation < 0) throw new Error("Minimum separation must be non-negative");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new Error("maxAttemptsPerPoint must be positive");

  const random = createSeededRandom(seed);
  const points: Point2D[] = [];
  for (let index = 0; index < count; index++) {
    let accepted: Point2D | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const radius = Math.sqrt(random() * (region.maxRadius ** 2 - region.minRadius ** 2) + region.minRadius ** 2);
      const angle = random() * Math.PI * 2;
      const point = {
        x: region.center[0] + radius * Math.cos(angle),
        y: region.center[1] + radius * Math.sin(angle),
      };
      const excluded = (options.exclusions ?? []).some(zone =>
        Math.hypot(point.x - zone.center[0], point.y - zone.center[1]) < zone.radius,
      );
      const crowded = points.some(other =>
        Math.hypot(point.x - other.x, point.y - other.y) < minimumSeparation,
      );
      if (!excluded && !crowded) { accepted = point; break; }
    }
    if (!accepted) {
      throw new Error(`Unable to place point ${index}: constraints exhausted ${maxAttempts} attempts (seed ${seed})`);
    }
    points.push(accepted);
  }
  return points;
}

/** Sample only rules for the requested lifecycle phase; never mutate the input entities. */
export function applyVariationRules<T extends { id: string; parameters?: Record<string, unknown> }>(
  entities: readonly T[],
  rules: readonly VariationRule[],
  phase: VariationPhase,
  seed: number,
): T[] {
  const random = createSeededRandom(seed);
  const result = entities.map(entity => ({ ...entity, parameters: { ...(entity.parameters ?? {}) } }));
  for (const rule of rules) {
    if (rule.phase !== phase) continue;
    for (const entity of result) {
      if (!rule.targetEntityIds.includes(entity.id)) continue;
      entity.parameters![rule.property] = sampleDistribution(rule.distribution, random);
    }
  }
  return result;
}
