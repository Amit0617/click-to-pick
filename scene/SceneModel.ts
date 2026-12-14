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
  metadata?: Record<string, string | number | boolean>;
}

export interface SceneFragment {
  /** MJCF children inserted into the root worldbody. */
  worldbodyXml: string;
  /** Optional declarations required by the fragment. */
  assetXml?: string;
  defaultXml?: string;
}

export interface SceneBuildContext {
  sceneId: string;
  entityId: string;
  seed: number;
}

export interface SceneAsset<P extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  kind: SceneAssetKind;
  label: string;
  description: string;
  build(parameters: P, context: SceneBuildContext): SceneFragment;
}

export interface SceneCompositionResult {
  xml: string;
  sceneId: string;
  seed: number;
  entityIds: string[];
}
