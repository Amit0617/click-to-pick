import type { SceneAsset, SceneAssetKind } from "./SceneModel";

/**
 * Explicit registry for reusable, non-robot scene assets.
 * Registration is deterministic; duplicate ids fail loudly rather than shadowing assets.
 */
export class SceneAssetRegistry {
  private readonly assets = new Map<string, SceneAsset>();

  register<P extends Record<string, unknown>>(asset: SceneAsset<P>): this {
    if (!asset.id.trim()) throw new Error("Scene asset id cannot be empty");
    if (this.assets.has(asset.id)) throw new Error(`Scene asset "${asset.id}" is already registered`);
    this.assets.set(asset.id, asset as SceneAsset);
    return this;
  }

  get(id: string): SceneAsset | undefined {
    return this.assets.get(id);
  }

  require(id: string): SceneAsset {
    const asset = this.get(id);
    if (!asset) throw new Error(`Unknown scene asset "${id}"`);
    return asset;
  }

  list(kind?: SceneAssetKind): SceneAsset[] {
    return [...this.assets.values()].filter(asset => !kind || asset.kind === kind);
  }
}
