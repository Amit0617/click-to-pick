import type { VariationRule } from "./VariationEngine";

/**
 * Serializable scene-domain model.
 *
 * Deliberately excludes robots, robot-mounted hardware, controllers and transport.
 * A SimulationConfiguration owns a SceneDefinition and RobotInstances separately.
 */
export type SceneAssetKind = "geometry" | "fixture" | "object" | "population" | "environment";

export interface ScenePose {
  position?: readonly [number, number, number];
  quaternion?: readonly [number, number, number, number];
}

export interface SceneEntity {
  /** Stable identity within a scene; never derive identity from array position. */
  id: string;
  asset: string;
  enabled?: boolean;
  pose?: ScenePose;
  parameters?: Record<string, unknown>;
}

export interface SceneDefinition {
  id: string;
  version: 1;
  entities: SceneEntity[];
  variation?: VariationRule[];
  metadata?: Record<string, string | number | boolean>;
}

export interface SceneFragment {
  /** MJCF children inserted into the root worldbody. */
  worldbodyXml: string;
  /** True when the asset has already applied its scene pose to world-space bodies. */
  handlesPose?: boolean;
}

export interface SceneBuildContext {
  sceneId: string;
  entityId: string;
  seed: number;
  pose?: ScenePose;
}

export interface SceneAssetParameterDefinition {
  key: string;
  label: string;
  type: "number";
  defaultValue: number;
  step: number;
  min?: number;
  max?: number;
}

export interface SceneAsset<P extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  kind: SceneAssetKind;
  label: string;
  description: string;
  parameterDefinitions?: readonly SceneAssetParameterDefinition[];
  build(parameters: P, context: SceneBuildContext): SceneFragment;
}

export interface SceneCompositionResult {
  xml: string;
  sceneId: string;
  seed: number;
  entityIds: string[];
}

export function createSceneEntityId(assetId: string, variant?: "copy"): string {
  const slug = assetId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "scene-item";
  const suffix = Math.random().toString(36).slice(2, 9).padEnd(7, "0");
  return slug + (variant ? "-" + variant : "") + "-" + suffix;
}

/** Create a readable copy ID, adding a numbered suffix only on collision. */
export function createSceneCopyId(sourceId: string, existingIds: readonly string[]): string {
  const base = sourceId + "-copy";
  const used = new Set(existingIds);
  if (!used.has(base)) return base;
  let index = 1;
  while (used.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

/** Normalize a user-provided entity name into an XML-comment-safe internal ID. */
export function normalizeSceneEntityId(value: string, existingIds: readonly string[], currentId: string): string {
  const base = value.trim().toLowerCase().replace(/[^a-z0-9._:-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base || !/^[a-z0-9][a-z0-9._:-]*$/i.test(base)) throw new Error("Use a non-empty name beginning with a letter or number.");
  const used = new Set(existingIds.filter(id => id !== currentId));
  if (!used.has(base)) return base;
  let index = 1;
  while (used.has(base + "-" + index)) index += 1;
  return base + "-" + index;
}
