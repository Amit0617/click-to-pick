import { useEffect, useRef } from "react";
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
  onAdd: (assetId: string) => void;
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

  if (id === "stacking-cube-population") {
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
        const assetId = preview.dataset.assetPreview ?? "";
        const model = makePreview(assetId);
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

  return <div ref={rootRef} className="relative grid grid-cols-2 gap-2">
    <canvas ref={canvasRef} className="absolute inset-0 z-0 h-full w-full pointer-events-none"/>
    {assets.map(asset => <button key={asset.id} onClick={() => onAdd(asset.id)} title={asset.description} className={"relative z-[1] min-w-0 overflow-hidden rounded-lg border text-left transition-colors " + (selectedId === asset.id ? "border-indigo-500 bg-indigo-500/10" : "border-[var(--app-border)] hover:border-indigo-500/60 hover:bg-[var(--app-hover)]")}>
      <div data-asset-preview={asset.id} className="h-[86px] w-full relative"/>
      <div className="relative z-[1] px-2 pb-2">
        <div className="flex items-center gap-1"><span className="text-[10px] font-medium truncate flex-1">{asset.label}</span><span className="text-[10px] text-indigo-500">+</span></div>
        <div className="text-[8px] mt-0.5 text-[var(--app-muted)]">{asset.count ? asset.count + " in scene" : asset.kind}</div>
      </div>
    </button>)}
  </div>;
}
