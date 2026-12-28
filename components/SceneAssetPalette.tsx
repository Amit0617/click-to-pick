import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export interface ScenePaletteAsset {
  id: string;
  label: string;
  kind: string;
  count: number;
  description: string;
}

interface SceneAssetPaletteProps {
  assets: ScenePaletteAsset[];
  onAdd: (assetId: string, quantity: number, asPopulation?: boolean) => void;
  selectedId?: string;
}

function makePreview(id: string): THREE.Group {
  const group = new THREE.Group();
  const material = (color: number, roughness = 0.72) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.04 });
  const body = material(0x71849d);
  const accent = material(0x9aaabd);
  const dark = material(0x46566c);
  const addBox = (x: number, y: number, z: number, sx: number, sy: number, sz: number, mat = body) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  if (id === "object-population") {
    for (let i = 0; i < 7; i++) {
      const mat = material([0x4e9bb8, 0x6ca77b, 0xc18d62][i % 3]);
      const geometry = i % 3 === 1
        ? new THREE.SphereGeometry(0.13, 20, 14)
        : i % 3 === 2
          ? new THREE.CylinderGeometry(0.12, 0.12, 0.24, 24)
          : new THREE.BoxGeometry(0.22, 0.22, 0.22);
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(((i * 37) % 5 - 2) * 0.28, ((i * 19) % 3 - 1) * 0.3, 0.14);
      mesh.rotation.z = i * 0.22;
      mesh.castShadow = true;
      group.add(mesh);
    }
  } else if (id === "primitive-sphere") {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.55, 32, 20), body);
    mesh.position.z = 0.55;
    mesh.castShadow = true;
    group.add(mesh);
  } else if (id === "primitive-cylinder") {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.9, 40), body);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.z = 0.48;
    mesh.castShadow = true;
    group.add(mesh);
  } else if (id === "container-bin") {
    addBox(0, 0, 0.055, 1.15, 0.9, 0.11, dark);
    addBox(0, -0.43, 0.48, 1.15, 0.08, 0.85, accent);
    addBox(0, 0.43, 0.48, 1.15, 0.08, 0.85, accent);
    addBox(-0.535, 0, 0.48, 0.08, 0.78, 0.85, body);
    addBox(0.535, 0, 0.48, 0.08, 0.78, 0.85, body);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.19, 0.19), material(0x4e9bb8));
      mesh.position.set(-0.27 + i * 0.27, -0.15 + j * 0.3, 0.2);
      mesh.castShadow = true;
      group.add(mesh);
    }
  } else if (id === "drop-plate") {
    addBox(0, 0, 0.09, 1.2, 0.92, 0.18, accent);
    addBox(0, 0, 0.19, 0.92, 0.66, 0.035, body);
  } else if (id === "work-surface") {
    addBox(0, 0, 0.76, 1.3, 1.0, 0.13, accent);
    for (const x of [-0.54, 0.54]) for (const y of [-0.4, 0.4]) addBox(x, y, 0.36, 0.12, 0.12, 0.72, dark);
  } else {
    addBox(0, 0, 0.52, 0.92, 0.92, 0.92, body);
  }
  group.rotation.z = -0.18;
  return group;
}

/** One shared WebGL renderer draws every palette preview using scissored viewports. */
export function SceneAssetPalette({ assets, onAdd, selectedId }: SceneAssetPaletteProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const assetKey = assets.map(asset => asset.id).join("|");
  const [activeAssetId, setActiveAssetId] = useState(selectedId ?? assets[0]?.id ?? "");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [populationMode, setPopulationMode] = useState(false);
  const activeAsset = assets.find(asset => asset.id === activeAssetId) ?? assets[0];
  const queuedAssets = assets.filter(asset => (quantities[asset.id] ?? 0) > 0);
  const totalQuantity = queuedAssets.reduce((total, asset) => total + (quantities[asset.id] ?? 0), 0);
  const activeQuantity = activeAsset ? quantities[activeAsset.id] ?? 0 : 0;
  const setAssetQuantity = (assetId: string, next: number) => {
    setQuantities(current => ({ ...current, [assetId]: Math.max(0, Math.min(99, Number.isFinite(next) ? Math.floor(next) : 0)) }));
  };

  useEffect(() => {
    if (selectedId && assets.some(asset => asset.id === selectedId)) setActiveAssetId(selectedId);
    else if (!assets.some(asset => asset.id === activeAssetId)) setActiveAssetId(assets[0]?.id ?? "");
  }, [selectedId, assetKey]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x738197, 2.0));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, -4, 6);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
    camera.up.set(0, 0, 1);
    camera.position.set(2.7, -3.4, 2.5);
    camera.lookAt(0, 0, 0.45);

    const draw = () => {
      const rootRect = root.getBoundingClientRect();
      renderer.setSize(root.clientWidth, root.clientHeight, false);
      renderer.setScissorTest(true);
      for (const preview of Array.from(root.querySelectorAll<HTMLElement>("[data-asset-preview]"))) {
        const rect = preview.getBoundingClientRect();
        const x = rect.left - rootRect.left;
        const y = rootRect.bottom - rect.bottom;
        const w = Math.max(1, rect.width);
        const h = Math.max(1, rect.height);
        renderer.setViewport(x, y, w, h);
        renderer.setScissor(x, y, w, h);
        renderer.clear(true, true, true);
        camera.aspect = rect.width / Math.max(1, rect.height);
        camera.updateProjectionMatrix();
        const model = makePreview(preview.dataset.assetPreview ?? "");
        scene.add(model);
        renderer.render(scene, camera);
        scene.remove(model);
        model.traverse(object => {
          const mesh = object as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.geometry.dispose();
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            materials.forEach(item => item.dispose());
          }
        });
      }
      renderer.setScissorTest(false);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(root);
    const frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.dispose();
    };
  }, [assetKey]);

  return <div className="space-y-3">
    <div ref={rootRef} className="relative grid grid-cols-[repeat(auto-fill,minmax(min(100%,164px),1fr))] gap-2">
      <canvas ref={canvasRef} className="absolute inset-0 z-0 h-full w-full pointer-events-none"/>
      {assets.map(asset => {
        const active = activeAssetId === asset.id;
        return <div key={asset.id} className={"relative z-[1] min-w-0 overflow-hidden rounded-md border transition-colors " + (active ? "border-indigo-500/80 bg-indigo-500/[0.07]" : "border-[var(--app-border)] hover:border-[var(--app-muted)]")}>
          <button type="button" onClick={() => { setActiveAssetId(asset.id); if (asset.kind !== "geometry") setPopulationMode(false); }} aria-pressed={active} title={asset.description} className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
            <div data-asset-preview={asset.id} className="h-[82px] w-full relative"/>
            <div className="px-2 pb-1">
              <div className="text-[10px] font-medium truncate">{asset.label}</div>
              <div className="text-[8px] mt-0.5 text-[var(--app-muted)] uppercase tracking-wide">{asset.kind}</div>
              <div className="text-[8px] mt-1 text-[var(--app-muted)]">{asset.count} in scene</div>
            </div>
          </button>
          <div className="px-2 pb-2 pt-1 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--app-border)]/70">
            <span className="text-[8px] text-[var(--app-muted)]">Quantity</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button type="button" aria-label={`Decrease ${asset.label} quantity`} disabled={(quantities[asset.id] ?? 0) === 0} onClick={() => setAssetQuantity(asset.id, (quantities[asset.id] ?? 0) - 1)} className="h-6 w-6 rounded border border-[var(--app-border)] flex items-center justify-center text-[var(--app-muted)] hover:text-[var(--app-text)] disabled:opacity-30">−</button>
              <input type="number" min={0} max={99} step={1} aria-label={`${asset.label} quantity to add`} value={quantities[asset.id] ?? 0} onChange={event => setAssetQuantity(asset.id, Number(event.target.value))} onClick={event => event.stopPropagation()} className="h-6 w-10 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none rounded border border-[var(--app-border)] bg-[var(--app-panel)] px-1 text-center text-[10px] font-semibold tabular-nums text-[var(--app-text)] outline-none focus:border-indigo-500"/>
              <button type="button" aria-label={`Increase ${asset.label} quantity`} disabled={(quantities[asset.id] ?? 0) >= 99} onClick={() => setAssetQuantity(asset.id, (quantities[asset.id] ?? 0) + 1)} className="h-6 w-6 rounded border border-[var(--app-border)] flex items-center justify-center text-[var(--app-text)] hover:border-indigo-500 disabled:opacity-30">+</button>
            </div>
          </div>
        </div>;
      })}
    </div>
    <div className="border-t border-[var(--app-border)] pt-3 space-y-2">
      <button type="button" disabled={activeAsset?.kind !== "geometry"} onClick={() => setPopulationMode(value => !value)} aria-pressed={populationMode} className={"w-full flex items-center justify-between rounded-md border px-2.5 py-2 text-left text-[9px] disabled:opacity-40 " + (populationMode ? "border-indigo-500 bg-indigo-500/10 text-indigo-500" : "border-[var(--app-border)] text-[var(--app-muted)]")}>
        <span><span className="block font-semibold">Create as population</span><span className="block mt-0.5 opacity-75">Distribute one selected shape across a region</span></span>
        <span className={"relative h-4 w-7 rounded-full transition-colors " + (populationMode ? "bg-indigo-500" : "bg-[var(--app-border)]")}><span className={"absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform " + (populationMode ? "translate-x-3.5" : "translate-x-0.5")}/></span>
      </button>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-medium truncate">{populationMode ? `${activeAsset?.label ?? "Shape"} · ${activeQuantity} members` : `${queuedAssets.length} asset ${queuedAssets.length === 1 ? "type" : "types"} · ${totalQuantity} ${totalQuantity === 1 ? "instance" : "instances"}`}</div>
          <div className="text-[8px] text-[var(--app-muted)]">{populationMode ? "Creates one configurable population from the active shape." : queuedAssets.length > 0 ? queuedAssets.map(asset => `${asset.label} × ${quantities[asset.id]}`).join(" · ") : "Set quantities for the assets you want to add"}</div>
        </div>
        <button type="button" onClick={() => {
          if (populationMode && activeAsset && activeQuantity > 0) {
            onAdd(activeAsset.id, activeQuantity, true);
            setQuantities(current => ({ ...current, [activeAsset.id]: 0 }));
          } else if (!populationMode) {
            queuedAssets.forEach(asset => onAdd(asset.id, quantities[asset.id] ?? 0));
            setQuantities({});
          }
        }} disabled={populationMode ? !activeAsset || activeAsset.kind !== "geometry" || activeQuantity < 1 : queuedAssets.length === 0} className="shrink-0 rounded-md bg-indigo-600 px-3 py-2 text-[9px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Add to scene</button>
      </div>
    </div>
  </div>;
}
