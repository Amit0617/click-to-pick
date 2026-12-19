/**
 * Generic, deterministic MJCF scene composer.
 *
 * This module contains no workcell-, object-, or robot-specific assets.
 * Default workcells live in DefaultWorkcell and reusable assets live in
 * DefaultSceneAssets (or application-provided registries).
 */
import { SceneAssetRegistry } from "./AssetRegistry";
import type { SceneCompositionResult, SceneDefinition } from "./SceneModel";
import { applyVariationRules } from "./VariationEngine";

export interface SceneComponent {
  id: string;
  worldbodyXml: string;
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
      pose: entity.pose,
    });
    if (!fragment || typeof fragment.worldbodyXml !== "string") {
      throw new Error(`Scene asset "${asset.id}" did not return worldbody XML`);
    }
    const safeId = entity.id.replace(/[^a-zA-Z0-9_]/g, "_");
    let worldbodyXml = fragment.worldbodyXml;
    if (entity.pose && !fragment.handlesPose) {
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
