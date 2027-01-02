/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { DragStateManager } from './DragStateManager';
import { GeomBuilder } from './rendering/GeomBuilder';
import { MujocoData, MujocoModel, MujocoModule } from './types';
import type { SpreadRegion, CircleExclusion } from './scene/VariationEngine';

/**
 * RenderSystem
 * RESPONSIBILITY: Managing the 3D Scene Graph with a light spatial aesthetic.
 */
export class RenderSystem {
    scene: THREE.Scene;
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls; 
    
    simGroup: THREE.Group;   
    bodies: Array<THREE.Group> = []; 
    
    ambientLight!: THREE.AmbientLight;
    customLights: { light: THREE.PointLight; helper: THREE.Mesh; control: TransformControls; name: string; baseIntensity: number; }[] = [];
    contactMarkers!: THREE.InstancedMesh; 
    
    erGroup: THREE.Group;
    private raycaster = new THREE.Raycaster();

    private dummy = new THREE.Object3D(); 
    private container: HTMLElement;
    private geomBuilder: GeomBuilder;
    private grid!: THREE.GridHelper;

    private isAnimatingCamera = false;
    private camAnimStartPos = new THREE.Vector3();
    private camAnimStartRot = new THREE.Quaternion();
    private camAnimStartTarget = new THREE.Vector3();
    private camAnimTargetPos = new THREE.Vector3();
    private camAnimTargetRot = new THREE.Quaternion();
    private camAnimEndTarget = new THREE.Vector3();
    private camAnimStartTime = 0;
    private camAnimDuration = 0;
    private workspaceOffsetPx = 0;
    private resizeObserver: ResizeObserver;
    private objectTransform: TransformControls | null = null;
    private populationTransform: TransformControls | null = null;
    private populationGizmoProxy: THREE.Mesh | null = null;
    private sceneEntityProxy: THREE.Mesh | null = null;
    private populationPreview: THREE.Group | null = null;
    private populationPointerHandler: ((event: PointerEvent) => void) | null = null;
    private populationPointerDownHandler: ((event: PointerEvent) => void) | null = null;

    constructor(container: HTMLElement, mujoco: MujocoModule) {
        this.container = container;
        this.geomBuilder = new GeomBuilder(mujoco);
        
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xdbeafe); 
        
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: true });
        this.renderer.setSize(container.clientWidth, container.clientHeight);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.shadowMap.enabled = true; 
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        container.appendChild(this.renderer.domElement);

        this.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 1000);
        this.camera.up.set(0, 0, 1); 
        this.camera.position.set(2, -1.5, 2.5);
        this.camera.lookAt(0, 0, 0);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true; 
        this.controls.dampingFactor = 0.1;
        this.controls.minDistance = 0.1; 
        this.controls.maxDistance = 100;
        this.controls.target.set(0, 0, 0);

        this.simGroup = new THREE.Group();
        this.scene.add(this.simGroup);

        this.erGroup = new THREE.Group();
        this.scene.add(this.erGroup);

        this.initContactMarkers();
        this.initGrid();

        // Render the environment immediately. The grid is independent of the
        // MuJoCo model, so users can orbit the work area while robot assets load.
        this.renderer.render(this.scene, this.camera);

        window.addEventListener('resize', this.onResize);
        this.resizeObserver = new ResizeObserver(this.onResize);
        this.resizeObserver.observe(container);
    }

    private initGrid() {
        if (this.grid) this.scene.remove(this.grid);
        // Halved grid size to 5x5 as requested
        this.grid = new THREE.GridHelper(5, 50, 0xbfdbfe, 0xeff6ff);
        this.grid.rotation.x = Math.PI / 2;
        this.grid.position.z = -0.001;
        this.scene.add(this.grid);
    }

    /**
     * Reattach the existing renderer when its Dockview panel is closed and
     * later restored. The WebGL context and scene stay alive; only the host
     * element and resize observation move.
     */
    setContainer(container: HTMLElement) {
        if (this.container === container) return;
        this.resizeObserver.disconnect();
        this.container = container;
        if (this.renderer.domElement.parentElement !== container) {
            container.appendChild(this.renderer.domElement);
        }
        this.resizeObserver.observe(container);
        this.onResize();
    }

    setTheme(backgroundColor: string, majorGridColor: string, minorGridColor: string) {
        this.scene.background = new THREE.Color(backgroundColor);
        this.scene.remove(this.grid);
        this.grid = new THREE.GridHelper(5, 50, new THREE.Color(majorGridColor), new THREE.Color(minorGridColor));
        this.grid.rotation.x = Math.PI / 2;
        this.grid.position.z = -0.001;
        this.scene.add(this.grid);
    }

    setDarkMode(enabled: boolean) {
        this.setTheme(
            enabled ? "#020617" : "#dbeafe",
            enabled ? "#1e293b" : "#bfdbfe",
            enabled ? "#0f172a" : "#eff6ff",
        );
    }

    initScene(mjModel: MujocoModel) {
        this.detachObjectTransform();
        this.bodies.forEach(b => this.simGroup.remove(b));
        this.bodies = [];
        
        for (let i = 0; i < mjModel.nbody; i++) {
            const grp = new THREE.Group(); 
            grp.userData.bodyID = i; 
            this.bodies.push(grp); 
            this.simGroup.add(grp);
        }

        for (let g = 0; g < mjModel.ngeom; g++) {
            const mesh = this.geomBuilder.create(mjModel, g);
            if (mesh) {
                this.bodies[mjModel.geom_bodyid[g]].add(mesh);
            }
        }
    }

    initLights(dragStateManager: DragStateManager) {
        const main = new THREE.DirectionalLight(0xffffff, 1.2); 
        main.position.set(1, 2, 5); 
        main.castShadow = true; 
        main.shadow.mapSize.set(2048, 2048); 
        main.shadow.bias = -0.0001; 
        this.simGroup.add(main);
        
        const fill = new THREE.DirectionalLight(0xffffff, 0.8); 
        fill.position.set(-1, -1, 3); 
        this.simGroup.add(fill);
        
        this.ambientLight = new THREE.AmbientLight(0xffffff, 0.7); 
        this.simGroup.add(this.ambientLight);
    }

    update(mjData: MujocoData, showContacts: boolean) {
        if (this.isAnimatingCamera) {
            const now = performance.now();
            const progress = Math.min((now - this.camAnimStartTime) / this.camAnimDuration, 1.0);
            const ease = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;
            this.camera.position.lerpVectors(this.camAnimStartPos, this.camAnimTargetPos, ease);
            this.camera.quaternion.slerpQuaternions(this.camAnimStartRot, this.camAnimTargetRot, ease);
            this.controls.target.lerpVectors(this.camAnimStartTarget, this.camAnimEndTarget, ease);
            if (progress >= 1.0) {
                this.isAnimatingCamera = false;
                this.camera.position.copy(this.camAnimTargetPos);
                this.camera.quaternion.copy(this.camAnimTargetRot);
                this.controls.target.copy(this.camAnimEndTarget);
                this.controls.update();
            }
        } else {
            this.controls.update(); 
        }
        
        for (let i = 0; i < this.bodies.length; i++) {
            if (this.bodies[i]) {
                this.bodies[i].position.set(mjData.xpos[i * 3], mjData.xpos[i * 3 + 1], mjData.xpos[i * 3 + 2]);
                this.bodies[i].quaternion.set(mjData.xquat[i * 4 + 1], mjData.xquat[i * 4 + 2], mjData.xquat[i * 4 + 3], mjData.xquat[i * 4]);
                this.bodies[i].updateMatrixWorld();
            }
        }
        this.updateContacts(mjData, showContacts);
        
        const time = performance.now() / 1000;
        this.erGroup.children.forEach((child, i) => {
            child.position.z = child.userData.baseZ + Math.sin(time * 3 + i) * 0.05;
        });

        this.renderer.render(this.scene, this.camera); 
    }

    /** Editor-only placement guides and draft gizmo; never enters the MuJoCo model. */
    setPopulationPlacementPreview(
        region: SpreadRegion | null,
        exclusions: readonly CircleExclusion[] = [],
        target: "region" | "keep-out" | "none" = "region",
        mode: "translate" | "scale" = "translate",
        onChange?: (value: { center: [number, number]; scale: [number, number] }) => void,
        height = 0,
        targetIndex = 0,
        onSelect?: (target: "region" | "keep-out" | null, index: number) => void,
    ) {
        if (this.populationPointerHandler) {
            this.renderer.domElement.removeEventListener("pointerup", this.populationPointerHandler);
            this.populationPointerHandler = null;
        }
        if (this.populationPointerDownHandler) {
            this.renderer.domElement.removeEventListener("pointerdown", this.populationPointerDownHandler);
            this.populationPointerDownHandler = null;
        }
        if (this.populationPreview) {
            this.scene.remove(this.populationPreview);
            this.populationPreview.traverse(object => {
                const mesh = object as THREE.Mesh;
                if (mesh.geometry) mesh.geometry.dispose();
                if (mesh.material) (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach(material => material.dispose());
            });
            this.populationPreview = null;
        }
        if (!region) {
            this.detachPopulationTransform();
            this.renderer.render(this.scene, this.camera);
            return;
        }
        this.detachPopulationTransform();
        const group = new THREE.Group();
        const regionVisual = new THREE.Group();
        const keepOutVisual = new THREE.Group();
        group.add(regionVisual, keepOutVisual);
        const baseZ = Math.max(0.006, height);
        const addShape = (parent: THREE.Group, shape: "circle" | "square" | "rectangle", center: readonly [number, number], width: number, depth: number, color: number, opacity: number) => {
            const geometry = shape === "circle" ? new THREE.CircleGeometry(width / 2, 64) : new THREE.PlaneGeometry(width, depth);
            const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
            fill.position.set(center[0], center[1], baseZ);
            fill.userData.populationZone = parent === regionVisual ? "region" : "keep-out";
            fill.userData.populationZoneIndex = parent === regionVisual ? 0 : Number(parent.userData.zoneIndex ?? 0);
            parent.add(fill);
            const points: THREE.Vector3[] = [];
            if (shape === "circle") {
                for (let i = 0; i <= 96; i++) { const a = i / 96 * Math.PI * 2; points.push(new THREE.Vector3(center[0] + Math.cos(a) * width / 2, center[1] + Math.sin(a) * width / 2, baseZ + 0.004)); }
            } else {
                const x = width / 2, y = depth / 2;
                points.push(new THREE.Vector3(center[0]-x,center[1]-y,baseZ + 0.004),new THREE.Vector3(center[0]+x,center[1]-y,baseZ + 0.004),new THREE.Vector3(center[0]+x,center[1]+y,baseZ + 0.004),new THREE.Vector3(center[0]-x,center[1]+y,baseZ + 0.004),new THREE.Vector3(center[0]-x,center[1]-y,baseZ + 0.004));
            }
            parent.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, depthTest: false })));
        };
        const rw = region.shape === "circle" ? region.radius * 2 : region.shape === "square" ? region.size : region.width;
        const rd = region.shape === "circle" ? rw : region.shape === "square" ? region.size : region.depth;
        addShape(regionVisual, region.shape, region.center, rw, rd, 0x38bdf8, 0.10);
        if (region.shape === "circle" && (region.innerRadius ?? 0) > 0) {
            const ring = new THREE.Mesh(new THREE.RingGeometry(region.innerRadius!, region.innerRadius! + 0.002, 64), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false }));
            ring.position.set(region.center[0], region.center[1], baseZ + 0.005); regionVisual.add(ring);
        }
        exclusions.forEach((zone, index) => {
            const zoneGroup = new THREE.Group();
            zoneGroup.userData.zoneIndex = index;
            keepOutVisual.add(zoneGroup);
            const shape = zone.shape ?? "circle";
            const w = shape === "circle" ? zone.radius * 2 : shape === "square" ? (zone.size ?? zone.radius * 2) : (zone.width ?? zone.radius * 2);
            const d = shape === "rectangle" ? (zone.depth ?? zone.radius * 2) : w;
            addShape(zoneGroup, shape, zone.center, w, d, 0xf97316, index === targetIndex && target === "keep-out" ? 0.32 : 0.16);
        });
        this.scene.add(group);
        this.populationPreview = group;

        const pointerDown = { x: 0, y: 0 };
        const handlePointerDown = (event: PointerEvent) => { pointerDown.x = event.clientX; pointerDown.y = event.clientY; };
        const handlePointerUp = (event: PointerEvent) => {
            if (this.populationTransform?.dragging || Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > 5) return;
            const rect = this.renderer.domElement.getBoundingClientRect();
            const ndc = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
            this.raycaster.setFromCamera(ndc, this.camera);
            const hits = this.raycaster.intersectObject(group, true);
            const hit = hits.find(item => item.object.userData.populationZone === "keep-out") ?? hits.find(item => item.object.userData.populationZone === "region");
            if (!hit) { onSelect?.(null, 0); return; }
            onSelect?.(hit.object.userData.populationZone as "region" | "keep-out", Number(hit.object.userData.populationZoneIndex ?? 0));
        };
        this.renderer.domElement.addEventListener("pointerdown", handlePointerDown);
        this.renderer.domElement.addEventListener("pointerup", handlePointerUp);
        this.populationPointerDownHandler = handlePointerDown;
        this.populationPointerHandler = handlePointerUp;
        if (target === "none") {
            this.renderer.render(this.scene, this.camera);
            return;
        }
        const zone = exclusions[targetIndex];
        const isRegion = target === "region" || !zone;
        const center = isRegion ? region.center : zone.center;
        const width = isRegion ? rw : (zone.shape ?? "circle") === "circle" ? zone.radius * 2 : (zone.shape === "square" ? zone.size ?? zone.radius * 2 : zone.width ?? zone.radius * 2);
        const depth = isRegion ? rd : (zone.shape ?? "circle") === "rectangle" ? zone.depth ?? zone.radius * 2 : width;
        const proxyGeometry = new THREE.BoxGeometry(Math.max(width, 0.01), Math.max(depth, 0.01), 0.008);
        const proxy = new THREE.Mesh(proxyGeometry, new THREE.MeshBasicMaterial({ color: isRegion ? 0x38bdf8 : 0xf97316, transparent: true, opacity: 0.001, depthWrite: false }));
        proxy.position.set(center[0], center[1], baseZ + 0.008);
        proxy.userData.populationGizmo = true;
        this.scene.add(proxy);
        const control = new TransformControls(this.camera, this.renderer.domElement);
        control.setMode(mode);
        control.setSpace("world");
        control.addEventListener("dragging-changed", (event: { value: boolean }) => { this.controls.enabled = !event.value; });
        const originalCenter = new THREE.Vector2(center[0], center[1]);
        const activeVisual = isRegion ? regionVisual : (keepOutVisual.children[targetIndex] as THREE.Group ?? keepOutVisual);
        control.addEventListener("objectChange", () => {
            const object = control.object;
            if (!object) return;
            const sx = Math.max(0.05, object.scale.x), sy = Math.max(0.05, object.scale.y);
            activeVisual.position.set(object.position.x - originalCenter.x * sx, object.position.y - originalCenter.y * sy, 0);
            activeVisual.scale.set(sx, sy, 1);
        });
        control.addEventListener("mouseUp", () => {
            if (!control.object || !onChange) return;
            const object = control.object;
            onChange({
                center: [object.position.x, object.position.y],
                scale: [Math.max(0.05, object.scale.x), Math.max(0.05, object.scale.y)],
            });
        });
        this.scene.add(control.getHelper());
        control.attach(proxy);
        this.populationGizmoProxy = proxy;
        this.populationTransform = control;
        this.renderer.render(this.scene, this.camera);
    }

    private detachPopulationTransform() {
        const hadTransform = Boolean(this.populationTransform);
        if (this.populationTransform) {
            this.populationTransform.detach();
            this.scene.remove(this.populationTransform.getHelper());
            this.populationTransform.dispose();
            this.populationTransform = null;
        }
        if (this.populationGizmoProxy) {
            this.scene.remove(this.populationGizmoProxy);
            this.populationGizmoProxy.geometry.dispose();
            (this.populationGizmoProxy.material as THREE.Material).dispose();
            this.populationGizmoProxy = null;
        }
        if (hadTransform) {
            this.controls.enabled = !this.objectTransform?.dragging;
        }
    }

    /** Attach a draft-only translate gizmo to an authored scene entity proxy. */
    selectSceneEntityForTransform(
        position: { x: number; y: number; z: number },
        size: { x: number; y: number; z: number },
        onChange: (position: THREE.Vector3) => void,
        showBounds = true,
        boundsOffset: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
    ) {
        this.detachObjectTransform();
        // Population entities use the transform gizmo as a point handle; their
        // spread/keep-out guides already communicate the relevant geometry.
        const geometry = new THREE.BoxGeometry(
            showBounds ? Math.max(0.01, size.x) : 0.001,
            showBounds ? Math.max(0.01, size.y) : 0.001,
            showBounds ? Math.max(0.01, size.z) : 0.001,
        );
        const material = new THREE.MeshBasicMaterial({
            color: 0x818cf8,
            transparent: true,
            opacity: showBounds ? 0.58 : 0,
            wireframe: showBounds,
            depthTest: false,
            depthWrite: false,
        });
        geometry.translate(boundsOffset.x, boundsOffset.y, boundsOffset.z);
        const proxy = new THREE.Mesh(geometry, material);
        proxy.position.set(position.x, position.y, position.z);
        proxy.userData.sceneEntityProxy = true;
        this.scene.add(proxy);
        const control = new TransformControls(this.camera, this.renderer.domElement);
        control.setMode("translate");
        control.setSpace("world");
        control.addEventListener("dragging-changed", (event: { value: boolean }) => {
            this.controls.enabled = !event.value;
        });
        control.addEventListener("objectChange", () => {
            if (control.object) onChange(control.object.position.clone());
        });
        this.sceneEntityProxy = proxy;
        this.objectTransform = control;
        this.scene.add(control.getHelper());
        control.attach(proxy);
        this.renderer.render(this.scene, this.camera);
    }

    /** Keep the gizmo proxy aligned with numeric inspector edits. */
    updateSceneEntityTransform(position: { x: number; y: number; z: number }) {
        if (!this.sceneEntityProxy) return;
        this.sceneEntityProxy.position.set(position.x, position.y, position.z);
        this.renderer.render(this.scene, this.camera);
    }

    /** Attach a translate gizmo to a live free-joint object. */
    selectBodyForTransform(bodyId: number | null, onChange?: (position: THREE.Vector3) => void) {
        this.detachObjectTransform();
        if (bodyId === null) return;
        const body = this.bodies[bodyId];
        if (!body) return;
        const control = new TransformControls(this.camera, this.renderer.domElement);
        control.setMode("translate");
        control.setSpace("world");
        control.addEventListener("dragging-changed", (event: { value: boolean }) => {
            this.controls.enabled = !event.value;
        });
        if (onChange) {
            control.addEventListener("objectChange", () => {
                const object = control.object;
                if (object) onChange(object.position.clone());
            });
        }
        this.objectTransform = control;
        this.scene.add(control.getHelper());
        control.attach(body);
        this.renderer.render(this.scene, this.camera);
    }

    detachObjectTransform() {
        this.detachPopulationTransform();
        if (!this.objectTransform) return;
        this.objectTransform.detach();
        this.scene.remove(this.objectTransform.getHelper());
        if (this.sceneEntityProxy) {
            this.scene.remove(this.sceneEntityProxy);
            this.sceneEntityProxy.geometry.dispose();
            (this.sceneEntityProxy.material as THREE.Material).dispose();
            this.sceneEntityProxy = null;
        }
        this.objectTransform.dispose();
        this.objectTransform = null;
        this.controls.enabled = true;
    }

    private initContactMarkers() {
        this.contactMarkers = new THREE.InstancedMesh(
            new THREE.SphereGeometry(0.02, 8, 8), 
            new THREE.MeshStandardMaterial({ color: 0x4f46e5, emissive: 0x312e81, roughness: 0.5 }), 
            500 
        );
        this.contactMarkers.count = 0; 
        this.contactMarkers.visible = false; 
        this.simGroup.add(this.contactMarkers);
    }

    private updateContacts(mjData: MujocoData, show: boolean) {
        if (!show || !mjData.ncon) { this.contactMarkers.count = 0; return; }
        const count = Math.min(mjData.ncon, this.contactMarkers.instanceMatrix.count);
        this.contactMarkers.count = count; 
        this.contactMarkers.visible = count > 0;
        for (let i = 0; i < count; i++) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const con = (mjData.contact as any)[i] || (mjData.contact as any).get(i);
            if (con?.pos) { 
                this.dummy.position.set(con.pos[0], con.pos[1], con.pos[2]); 
                this.dummy.updateMatrix(); 
                this.contactMarkers.setMatrixAt(i, this.dummy.matrix); 
            }
        }
        this.contactMarkers.instanceMatrix.needsUpdate = true; 
    }

    moveCameraTo(position: THREE.Vector3, target: THREE.Vector3, durationMs: number): Promise<void> {
        return new Promise((resolve) => {
            this.isAnimatingCamera = true;
            this.camAnimStartTime = performance.now();
            this.camAnimDuration = durationMs;
            this.camAnimStartPos.copy(this.camera.position);
            this.camAnimStartRot.copy(this.camera.quaternion);
            this.camAnimStartTarget.copy(this.controls.target);
            this.camAnimTargetPos.copy(position);
            this.camAnimEndTarget.copy(target);
            const dummyCam = this.camera.clone();
            dummyCam.position.copy(position);
            dummyCam.lookAt(target);
            this.camAnimTargetRot.copy(dummyCam.quaternion);
            setTimeout(resolve, durationMs);
        });
    }

    /**
     * Shift the camera framing so the workcell stays centered in the visible
     * simulation area when the IDE's left workspace panel is resized.
     * offsetPx is the horizontal distance from the canvas center to the
     * visible workspace center.
     */
    setWorkspaceHorizontalOffset(offsetPx: number) {
        const nextOffset = Math.max(0, offsetPx);
        const deltaPx = nextOffset - this.workspaceOffsetPx;
        if (Math.abs(deltaPx) < 0.1 || this.container.clientHeight <= 0) return;
        this.camera.updateMatrixWorld();
        const distance = this.camera.position.distanceTo(this.controls.target);
        const worldPerPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.container.clientHeight;
        const cameraRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
        const shift = cameraRight.multiplyScalar(-deltaPx * worldPerPixel);
        this.camera.position.add(shift);
        this.controls.target.add(shift);
        this.controls.update();
        this.workspaceOffsetPx = nextOffset;
        this.renderer.render(this.scene, this.camera);
    }

    getCameraState() {
        return { position: this.camera.position.clone(), target: this.controls.target.clone() };
    }

    /**
     * Captures a snapshot of the current renderer state.
     * @param width Desired width of snapshot
     * @param height Desired height of snapshot
     * @param mimeType Image format (e.g. 'image/png' or 'image/jpeg')
     */
    getCanvasSnapshot(width?: number, height?: number, mimeType = 'image/jpeg'): string {
        if (width && height) {
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = width;
            tempCanvas.height = height;
            const ctx = tempCanvas.getContext('2d');
            if (ctx) {
                ctx.drawImage(this.renderer.domElement, 0, 0, width, height);
                return tempCanvas.toDataURL(mimeType, mimeType === 'image/jpeg' ? 0.8 : undefined);
            }
        }
        return this.renderer.domElement.toDataURL(mimeType, mimeType === 'image/jpeg' ? 0.8 : undefined);
    }

    project2DTo3D(x: number, y: number, cameraPos: THREE.Vector3, lookAt: THREE.Vector3): { point: THREE.Vector3, bodyId: number } | null {
        const virtCam = this.camera.clone();
        virtCam.position.copy(cameraPos);
        virtCam.lookAt(lookAt);
        virtCam.updateMatrixWorld();
        virtCam.updateProjectionMatrix(); 
        const ndc = new THREE.Vector2((x / 1000) * 2 - 1, -(y / 1000) * 2 + 1);
        this.raycaster.setFromCamera(ndc, virtCam);
        const objects: THREE.Object3D[] = [];
        this.simGroup.traverse((c) => { if ((c as THREE.Mesh).isMesh) objects.push(c); });
        const hits = this.raycaster.intersectObjects(objects);
        if (hits.length > 0) {
            let obj = hits[0].object;
            while (obj && obj.userData.bodyID === undefined && obj.parent) {
                obj = obj.parent;
            }
            const bodyId = obj && obj.userData.bodyID !== undefined ? obj.userData.bodyID : -1;
            return { point: hits[0].point, bodyId };
        }
        return null;
    }

    clearErMarkers() { this.erGroup.clear(); }

    addErMarker(position: THREE.Vector3, label: string, id: number) {
        const cone = new THREE.Mesh(
            new THREE.ConeGeometry(0.015, 0.05, 16),
            new THREE.MeshStandardMaterial({ color: 0x4f46e5, emissive: 0x312e81 })
        );
        cone.geometry.rotateX(-Math.PI / 2);
        const group = new THREE.Group();
        group.position.set(position.x, position.y, 0.01);
        group.position.z += 0.1; 
        group.userData.baseZ = group.position.z;
        group.userData.erId = id;
        group.add(cone);
        this.erGroup.add(group);
    }
    
    removeMarkerById(id: number) {
        for (let i = this.erGroup.children.length - 1; i >= 0; i--) {
            const child = this.erGroup.children[i];
            if (child.userData.erId === id) this.erGroup.remove(child);
        }
    }

    checkMarkerClick(x: number, y: number): THREE.Vector3 | null {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
        this.raycaster.setFromCamera(ndc, this.camera);
        const hits = this.raycaster.intersectObjects(this.erGroup.children, true);
        if (hits.length > 0) {
            let obj = hits[0].object;
            while(obj.parent && obj.parent !== this.erGroup) obj = obj.parent;
            return new THREE.Vector3(obj.position.x, obj.position.y, obj.userData.baseZ - 0.1);
        }
        return null;
    }

    onResize = () => {
        if (!this.container || this.container.clientWidth <= 0 || this.container.clientHeight <= 0) return;
        this.camera.aspect = this.container.clientWidth / this.container.clientHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
        this.renderer.render(this.scene, this.camera);
    }; 

    dispose() {
        window.removeEventListener('resize', this.onResize);
        this.resizeObserver.disconnect();
        this.renderer.dispose();
        this.detachObjectTransform();
        this.controls.dispose();
        if (this.renderer.domElement.parentElement === this.container) {
            this.container.removeChild(this.renderer.domElement);
        }
    }
}