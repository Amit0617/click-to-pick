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
  radius?: number;
  shape?: "circle" | "square" | "rectangle";
  size?: number;
  width?: number;
  depth?: number;
}
type ExclusionRegion = CircleExclusion;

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

/**
 * Rectangular regions retain the serialized `depth` key for compatibility;
 * it represents the Y-axis length (X is width) in the scene UI.
 */
export type SpreadRegion =
  | { shape: "circle"; center: readonly [number, number]; radius: number }
  | { shape: "square"; center: readonly [number, number]; size: number }
  | { shape: "rectangle"; center: readonly [number, number]; width: number; depth: number };

export interface PlacementOptions {
  count: number;
  region: SpreadRegion;
  exclusions?: readonly CircleExclusion[];
  minimumSeparation: number;
  spacing?: number;
  maxAttemptsPerPoint?: number;
}

function isInsideRegion(point: Point2D, region: SpreadRegion): boolean {
  const dx = point.x - region.center[0], dy = point.y - region.center[1];
  if (region.shape === "circle") {
    const radius = Math.hypot(dx, dy);
    return radius <= region.radius;
  }
  if (region.shape === "square") return Math.abs(dx) <= region.size / 2 && Math.abs(dy) <= region.size / 2;
  return Math.abs(dx) <= region.width / 2 && Math.abs(dy) <= region.depth / 2;
}

function isInsideExclusion(point: Point2D, zone: ExclusionRegion): boolean {
  const dx = Math.abs(point.x - zone.center[0]), dy = Math.abs(point.y - zone.center[1]);
  if (zone.shape === "square") {
    const half = (zone.size ?? (zone.radius ?? 0) * 2) / 2;
    return dx < half && dy < half;
  }
  if (zone.shape === "rectangle") {
    return dx < (zone.width ?? (zone.radius ?? 0) * 2) / 2 && dy < (zone.depth ?? (zone.radius ?? 0) * 2) / 2;
  }
  return Math.hypot(dx, dy) < (zone.radius ?? 0);
}
function isAvailable(point: Point2D, accepted: readonly Point2D[], options: PlacementOptions): boolean {
  if (!isInsideRegion(point, options.region)) return false;
  if ((options.exclusions ?? []).some(zone => isInsideExclusion(point, zone))) return false;
  return accepted.every(other => Math.hypot(point.x - other.x, point.y - other.y) >= options.minimumSeparation);
}

function validatePlacementOptions(options: PlacementOptions): void {
  if (!Number.isInteger(options.count) || options.count < 0) throw new Error("Point count must be a non-negative integer");
  if (!Number.isFinite(options.minimumSeparation) || options.minimumSeparation < 0) throw new Error("Minimum separation must be non-negative");
  if (options.spacing !== undefined && (!Number.isFinite(options.spacing) || options.spacing <= 0)) throw new Error("Grid spacing must be greater than zero");
  const { region } = options;
  if (!region.center.every(Number.isFinite)) throw new Error("Spread region center must be finite");
  if (region.shape === "circle") {
    if (!Number.isFinite(region.radius) || region.radius <= 0) throw new Error("Circle region radius must be greater than zero");
  } else if (region.shape === "square") {
    if (!Number.isFinite(region.size) || region.size <= 0) throw new Error("Square region size must be greater than zero");
  } else if (!Number.isFinite(region.width) || !Number.isFinite(region.depth) || region.width <= 0 || region.depth <= 0) {
    throw new Error("Rectangle region width and length must be greater than zero");
  }
  for (const zone of options.exclusions ?? []) {
    if (!zone.center.every(Number.isFinite)) throw new Error(`Exclusion zone "${zone.id}" must have a finite center`);
    if ((zone.shape ?? "circle") === "circle" && (!Number.isFinite(zone.radius) || (zone.radius ?? -1) < 0)) {
      throw new Error(`Circular exclusion "${zone.id}" must have a non-negative radius`);
    }
    if (zone.shape === "square" && (!Number.isFinite(zone.size ?? (zone.radius ?? 0) * 2) || (zone.size ?? (zone.radius ?? 0) * 2) <= 0)) {
      throw new Error(`Square exclusion "${zone.id}" must have a positive side length`);
    }
    if (zone.shape === "rectangle" && (!Number.isFinite(zone.width ?? (zone.radius ?? 0) * 2) || !Number.isFinite(zone.depth ?? (zone.radius ?? 0) * 2) || (zone.width ?? (zone.radius ?? 0) * 2) <= 0 || (zone.depth ?? (zone.radius ?? 0) * 2) <= 0)) {
      throw new Error(`Rectangular exclusion "${zone.id}" must have positive width and length`);
    }
  }
}

/** Area-uniform random placement inside a circle/annulus or rectangular region. */
export function generateRandomPoints(options: PlacementOptions, seed: number): Point2D[] {
  validatePlacementOptions(options);
  if (options.count === 0) return [];
  const random = createSeededRandom(seed);
  const accepted: Point2D[] = [];
  const maxAttempts = options.maxAttemptsPerPoint ?? 500;
  for (let index = 0; index < options.count; index++) {
    let point: Point2D | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const region = options.region;
      const candidate = region.shape === "circle"
        ? (() => {
            const radius = Math.sqrt(random()) * region.radius;
            const angle = random() * Math.PI * 2;
            return { x: region.center[0] + radius * Math.cos(angle), y: region.center[1] + radius * Math.sin(angle) };
          })()
        : region.shape === "square"
          ? { x: region.center[0] + (random() - 0.5) * region.size, y: region.center[1] + (random() - 0.5) * region.size }
          : { x: region.center[0] + (random() - 0.5) * region.width, y: region.center[1] + (random() - 0.5) * region.depth };
      if (isAvailable(candidate, accepted, options)) { point = candidate; break; }
    }
    if (!point) {
      throw new Error(
        `Placement capacity exceeded: placed ${index} of ${options.count} objects before exhausting ${maxAttempts} attempts for object ${index + 1} (seed ${seed}). Reduce the item count or minimum separation, or enlarge the spread region / relax keep-out zones.`,
      );
    }
    accepted.push(point);
  }
  return accepted;
}

function buildGridCandidates(options: PlacementOptions): Point2D[] {
  const region = options.region;
  const spacing = Math.max(options.spacing ?? options.minimumSeparation, 0.001);
  const halfWidth = region.shape === "circle" ? region.radius : region.shape === "square" ? region.size / 2 : region.width / 2;
  const halfDepth = region.shape === "circle" ? region.radius : region.shape === "square" ? region.size / 2 : region.depth / 2;
  const columns = Math.ceil(halfWidth / spacing) + 1;
  const rows = Math.ceil(halfDepth / spacing) + 1;
  const candidates: Point2D[] = [];
  for (let row = -rows; row <= rows; row++) {
    for (let column = -columns; column <= columns; column++) {
      const point = { x: region.center[0] + column * spacing, y: region.center[1] + row * spacing };
      if (isInsideRegion(point, region) && !(options.exclusions ?? []).some(zone => isInsideExclusion(point, zone))) {
        candidates.push(point);
      }
    }
  }
  candidates.sort((a, b) => Math.hypot(a.x - region.center[0], a.y - region.center[1]) - Math.hypot(b.x - region.center[0], b.y - region.center[1]));
  return candidates;
}

/** Centered lattice clipped to the selected spread region and exclusion zones. */
export function generateGridPoints(options: PlacementOptions): Point2D[] {
  validatePlacementOptions(options);
  if (options.count === 0) return [];
  const remaining = buildGridCandidates(options);
  const accepted: Point2D[] = [];
  // Farthest-point sampling chooses a well-spread subset while enforcing
  // minimumSeparation as a hard clearance, independently of grid pitch.
  while (accepted.length < options.count) {
    let bestIndex = -1;
    let bestDistance = -1;
    for (let index = 0; index < remaining.length; index++) {
      const candidate = remaining[index];
      if (accepted.some(point => Math.hypot(candidate.x - point.x, candidate.y - point.y) < options.minimumSeparation)) continue;
      const nearest = accepted.length === 0
        ? Math.hypot(candidate.x - options.region.center[0], candidate.y - options.region.center[1])
        : Math.min(...accepted.map(point => Math.hypot(candidate.x - point.x, candidate.y - point.y)));
      if (nearest > bestDistance) { bestDistance = nearest; bestIndex = index; }
    }
    if (bestIndex < 0) {
      throw new Error(`Placement capacity exceeded: grid spacing ${options.spacing ?? options.minimumSeparation} m and minimum separation ${options.minimumSeparation} m allow only ${accepted.length} of ${options.count} requested objects in this region. Reduce item count or minimum separation, increase grid spacing, or enlarge the region / relax keep-out zones.`);
    }
    accepted.push(remaining[bestIndex]);
    remaining.splice(bestIndex, 1);
  }
  return accepted;
}

/** Grid layout with bounded deterministic jitter; clearance is still enforced. */
export function generateJitteredGridPoints(options: PlacementOptions, seed: number, jitterFraction = 0.25): Point2D[] {
  validatePlacementOptions(options);
  if (!Number.isFinite(jitterFraction) || jitterFraction < 0 || jitterFraction > 0.49) throw new Error("Jitter fraction must be between 0 and 0.49");
  if (options.count === 0) return [];
  const spacing = Math.max(options.spacing ?? options.minimumSeparation, 0.001);
  const basePoints = generateGridPoints({ ...options, spacing });
  const safeJitterFraction = Math.min(jitterFraction, Math.max(0, (1 - options.minimumSeparation / spacing) / 2));
  const random = createSeededRandom(seed);
  const accepted: Point2D[] = [];
  for (const base of basePoints) {
    const candidate = {
      x: base.x + (random() - 0.5) * spacing * 2 * safeJitterFraction,
      y: base.y + (random() - 0.5) * spacing * 2 * safeJitterFraction,
    };
    accepted.push(isAvailable(candidate, accepted, options) ? candidate : base);
  }
  return accepted;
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
    if (!zone.center.every(Number.isFinite)) {
      throw new Error(`Exclusion zone "${zone.id}" must have a finite center`);
    }
    const shape = zone.shape ?? "circle";
    if (shape === "circle" && (!Number.isFinite(zone.radius) || (zone.radius ?? -1) < 0)) {
      throw new Error(`Circular exclusion "${zone.id}" must have a non-negative radius`);
    }
    if (shape === "square" && (!Number.isFinite(zone.size ?? (zone.radius ?? 0) * 2) || (zone.size ?? (zone.radius ?? 0) * 2) <= 0)) {
      throw new Error(`Square exclusion "${zone.id}" must have a positive side length`);
    }
    if (shape === "rectangle" && (!Number.isFinite(zone.width ?? (zone.radius ?? 0) * 2) || !Number.isFinite(zone.depth ?? (zone.radius ?? 0) * 2) || (zone.width ?? (zone.radius ?? 0) * 2) <= 0 || (zone.depth ?? (zone.radius ?? 0) * 2) <= 0)) {
      throw new Error(`Rectangular exclusion "${zone.id}" must have positive width and length`);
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
      const excluded = (options.exclusions ?? []).some(zone => isInsideExclusion(point, zone));
      const crowded = points.some(other =>
        Math.hypot(point.x - other.x, point.y - other.y) < minimumSeparation,
      );
      if (!excluded && !crowded) { accepted = point; break; }
    }
    if (!accepted) {
      throw new Error(`Placement capacity exceeded: placed ${index} of ${count} objects before exhausting ${maxAttempts} attempts for object ${index + 1}. Reduce the item count or minimum separation, enlarge the spread region, or relax keep-out zones.`);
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
