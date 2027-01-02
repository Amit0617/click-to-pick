import { Bot, FlaskConical, Layers3, RotateCcw, Play, Terminal, Workflow, Box, ChevronRight, FileCode2, Download, Upload, X, PanelLeftClose, Copy, Pencil, Check, Plus, CircleDot, Circle } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { DockviewReadyEvent } from "dockview-react";
import type { ExecutionEvent } from "../MujocoSim";
import type { TrialResult } from "../testing/TrialRunner";
import { DOCK_THEMES, IDEWorkbench, type DockThemeName } from "./IDEWorkbench";
import { createPopulationSceneEntity, type SceneComponentToggles, type SceneVariationProfile } from "../scene/DefaultWorkcell";
import { createSceneCopyId, createSceneEntityId, normalizeSceneEntityId, type SceneDefinition } from "../scene/SceneModel";
import type { SpreadRegion, CircleExclusion } from "../scene/VariationEngine";
import { listDefaultSceneAssets } from "../scene/DefaultSceneAssets";
import { SceneAssetPalette } from "./SceneAssetPalette";

export type WorkspaceTab = "scene" | "robot" | "workflow" | "experiments";
interface WorkspaceObject { bodyId: number; name: string; position: { x: number; y: number; z: number } }
interface SavedWorkflowSkill { id: string; name: string; definition: string; updatedAt: string }
interface SavedSceneVersion {
  id: string;
  name: string;
  authoredXml: string;
  scene: SceneDefinition;
  variation: SceneVariationProfile;
  components: SceneComponentToggles;
  createdAt: string;
}
const DEFAULT_ASSET_CATALOG = listDefaultSceneAssets();

function captureRuntimePopulationPoses(scene: SceneDefinition, objects: WorkspaceObject[]): SceneDefinition {
  return {
    ...structuredClone(scene),
    entities: scene.entities.map(entity => {
      if (entity.asset !== "object-population") return structuredClone(entity);
      const prefix = `item_${entity.id.replace(/[^a-zA-Z0-9_]/g, "_")}__member__`;
      const existing = entity.parameters?.memberPositionOverrides;
      const overrides: Record<string, readonly [number, number, number]> =
        existing && typeof existing === "object" ? { ...(existing as Record<string, readonly [number, number, number]>) } : {};
      for (const object of objects) {
        if (!object.name.startsWith(prefix)) continue;
        const index = object.name.slice(prefix.length);
        if (!/^\d+$/.test(index)) continue;
        const { x, y, z } = object.position;
        if ([x, y, z].every(Number.isFinite)) overrides[index] = [x, y, z];
      }
      return {
        ...structuredClone(entity),
        parameters: { ...structuredClone(entity.parameters ?? {}), memberPositionOverrides: overrides },
      };
    }),
  };
}
interface RoboticsIDEProps {
  isDarkMode: boolean; themeName: DockThemeName; onThemeChange: (theme: DockThemeName) => void;
  sceneContainerRef: (element: HTMLDivElement | null) => void;
  isPaused: boolean; speedMultiplier: number; onSpeedChange: (speed: number) => void; onTogglePause: () => void; onReset: () => void;
  onOpenTargeting: () => void; onRefreshObjects: () => void; onExportWorkcell: () => void;
  onMoveSceneObject: (bodyId: number, position: { x: number; y: number; z: number }) => boolean; onSelectSceneObject: (bodyId: number | null) => void;
  onSelectSceneEntity: (position: { x: number; y: number; z: number }, size: { x: number; y: number; z: number }, onChange: (position: { x: number; y: number; z: number }) => void, showBounds?: boolean, boundsOffset?: { x: number; y: number; z: number }) => void;
  onUpdateSceneEntityTransform: (position: { x: number; y: number; z: number }) => void;
  onUpdatePopulationPreview: (region: SpreadRegion | null, exclusions?: readonly CircleExclusion[], target?: "region" | "keep-out" | "none", mode?: "translate" | "scale", onChange?: (value: { center: [number, number]; scale: [number, number] }) => void, height?: number, targetIndex?: number, onSelect?: (target: "region" | "keep-out" | null, index: number) => void) => void; objects: WorkspaceObject[];
  sceneXml: string; composedSceneXml: string; onReloadScene: (xml: string) => Promise<void>; sceneNotice: string | null;
  sceneVariationProfile: SceneVariationProfile; sceneComponents: SceneComponentToggles; sceneDefinition: SceneDefinition;
  onApplySceneComposition: (profile: SceneVariationProfile, components: SceneComponentToggles, definition: SceneDefinition, authoredXml?: string) => Promise<boolean>;
  targetCount: number;
  workflowRunning: boolean; workflowDraft: string; workflowNotice: string | null; onWorkflowDraftChange: (value: string) => void;
  onLoadWorkflow: (definition: string) => void; onRunWorkflow: (definition: string) => void; onStopWorkflow: () => void;
  executionEvents: ExecutionEvent[]; executionError: string | null;
  onRunTrials: () => void; trialStatus: string | null; trialSummary: string | null;
  trialResults: TrialResult[]; onExportTrials: () => void; isRunningTrials: boolean;
}
const NAV = [
  { id: "scene" as const, label: "Scene", icon: Layers3, hint: "Scene tree and transforms" },
  { id: "robot" as const, label: "Robot", icon: Bot, hint: "Manipulator configuration" },
  { id: "workflow" as const, label: "Workflow", icon: Workflow, hint: "Skills and behavior tree" },
  { id: "experiments" as const, label: "Experiments", icon: FlaskConical, hint: "Trials and benchmarks" },
];
export function RoboticsIDE(p: RoboticsIDEProps) {
  const [tab, setTab] = useState<WorkspaceTab>("scene");
  const [consoleVisible, setConsoleVisible] = useState(true);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const dockThemeName = p.themeName;
  const dockTheme = DOCK_THEMES[dockThemeName];
  const [panelWidth, setPanelWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem("robotics-studio.panel-width"));
      return Number.isFinite(saved) && saved >= 260 && saved <= 720 ? saved : 360;
    } catch { return 360; }
  });
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(1280);
  const [panelVisible, setPanelVisible] = useState(true);
  const isCompactLayout = workspaceWidth < 760;
  const effectivePanelWidth = isCompactLayout
    ? Math.min(panelWidth, Math.max(220, workspaceWidth - 48))
    : Math.min(panelWidth, Math.max(260, workspaceWidth - 48 - 320));
  useEffect(() => {
    const element = workspaceRef.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width) setWorkspaceWidth(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.panel-width", String(panelWidth)); }
    catch { /* storage unavailable */ }
  }, [panelWidth]);
  const [selectedBody, setSelectedBody] = useState<number | null>(null);
  const [draftPosition, setDraftPosition] = useState({ x: 0, y: 0, z: 0 });
  const [variationDraft, setVariationDraft] = useState<SceneVariationProfile>(p.sceneVariationProfile);
  const [componentDraft, setComponentDraft] = useState<SceneComponentToggles>({ ...p.sceneComponents });
  const [applyingComposition, setApplyingComposition] = useState(false);
  const [selectedSceneEntityId, setSelectedSceneEntityId] = useState<string | null>(null);
  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);
  const [entityIdDraft, setEntityIdDraft] = useState("");
  const [entityIdError, setEntityIdError] = useState<string | null>(null);
  const [populationGizmoTarget, setPopulationGizmoTarget] = useState<"region" | "keep-out" | null>(null);
  const [populationKeepOutIndex, setPopulationKeepOutIndex] = useState(0);
  const [populationInspectorTab, setPopulationInspectorTab] = useState<"distribution" | "geometry">("distribution");
  const [sceneDraft, setSceneDraft] = useState<SceneDefinition>(p.sceneDefinition);
  const [expandedPopulationIds, setExpandedPopulationIds] = useState<Set<string>>(
    () => new Set(p.sceneDefinition.entities.filter(entity => entity.asset === "object-population").map(entity => entity.id)),
  );
  const [assetCatalogExpanded, setAssetCatalogExpanded] = useState(true);
  const [assetFilter, setAssetFilter] = useState<"all" | "geometry" | "fixture">("all");
  const sceneDefinition = sceneDraft;
  const selectedSceneEntity = sceneDefinition.entities.find(entity => entity.id === selectedSceneEntityId) ?? null;
  const selectedSceneAsset = selectedSceneEntity ? DEFAULT_ASSET_CATALOG.find(asset => asset.id === selectedSceneEntity.asset) ?? null : null;
  const getPopulationChildren = (entityId: string) => {
    // A dedicated member delimiter prevents IDs that share a prefix
    // (e.g. object-population and object-population-custom) from overlapping.
    const prefix = `item_${entityId.replace(/[^a-zA-Z0-9_]/g, "_")}__member__`;
    return p.objects.filter(object => object.name.startsWith(prefix));
  };
  const groupedRuntimeBodyIds = new Set(
    sceneDefinition.entities
      .filter(entity => entity.asset === "object-population")
      .flatMap(entity => getPopulationChildren(entity.id).map(object => object.bodyId)),
  );
  const looseRuntimeObjects = p.objects.filter(object => !groupedRuntimeBodyIds.has(object.bodyId));
  const workflowFileRef = useRef<HTMLInputElement | null>(null);
  const [skillName, setSkillName] = useState("Pick and place");
  const [savedSkills, setSavedSkills] = useState<SavedWorkflowSkill[]>(() => {
    try { return JSON.parse(window.localStorage.getItem("robotics-studio.skills") ?? "[]") as SavedWorkflowSkill[]; }
    catch { return []; }
  });
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.skills", JSON.stringify(savedSkills)); }
    catch { /* storage unavailable */ }
  }, [savedSkills]);
  const [sceneVersionName, setSceneVersionName] = useState(p.sceneDefinition.id);
  const [savedSceneVersions, setSavedSceneVersions] = useState<SavedSceneVersion[]>(() => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem("robotics-studio.scene-versions") ?? "[]");
      return Array.isArray(parsed) ? parsed as SavedSceneVersion[] : [];
    } catch { return []; }
  });
  const [sceneVersionNotice, setSceneVersionNotice] = useState<string | null>(null);
  const [selectedSceneVersionId, setSelectedSceneVersionId] = useState<string | null>(null);
  const [sceneVersionsExpanded, setSceneVersionsExpanded] = useState(false);
  const [confirmNewScene, setConfirmNewScene] = useState(false);
  const selectedSceneVersion = savedSceneVersions.find(version => version.id === selectedSceneVersionId) ?? null;
  const hierarchyScene = selectedSceneVersion?.scene ?? sceneDefinition;
  const isSceneVersionPreview = Boolean(selectedSceneVersion);
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.scene-versions", JSON.stringify(savedSceneVersions)); }
    catch { setSceneVersionNotice("Browser storage is unavailable; this version could not be persisted."); }
  }, [savedSceneVersions]);
  useEffect(() => setVariationDraft(p.sceneVariationProfile), [p.sceneVariationProfile]);
  useEffect(() => setComponentDraft({ ...p.sceneComponents }), [p.sceneComponents]);
  useEffect(() => setSceneDraft(p.sceneDefinition), [p.sceneDefinition]);
  const saveWorkflow = () => {
    const name = skillName.trim();
    if (!name || !p.workflowDraft.trim()) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    setSavedSkills(items => [{ id, name, definition: p.workflowDraft, updatedAt: new Date().toISOString() }, ...items.filter(item => item.id !== id)]);
  };
  const downloadWorkflow = (definition: string) => {
    const url = URL.createObjectURL(new Blob([definition], { type: "text/plain" }));
    const a = document.createElement("a"); a.href = url; a.download = "workflow.mdsl"; a.click(); URL.revokeObjectURL(url);
  };
  const dockApiRef = useRef<DockviewReadyEvent["api"] | null>(null);
  const activateScenePanel = () => {
    setTab("scene");
    setInspectorVisible(true);
    dockApiRef.current?.getPanel("scene")?.api.setActive();
  };
  const openDocument = (id: "scene" | "console" | "workflow" | "mjcf") => {
    setInspectorVisible(id === "scene");
    const api = dockApiRef.current;
    if (!api) return;
    const existing = api.getPanel(id);
    if (existing) { existing.api.setActive(); return; }
    const hasScene = Boolean(api.getPanel("scene"));
    api.addPanel({
      id, component: id,
      title: id === "scene" ? "3D Scene" : id === "console" ? "Console" : id === "mjcf" ? "scene.xml" : "workflow",
      closeable: id !== "scene",
      ...(id === "console" && hasScene ? { position: { referencePanel: "scene", direction: "below" as const }, initialHeight: 178 } : {}),
      ...(id !== "console" && id !== "scene" && hasScene ? { position: { referencePanel: "scene", direction: "within" as const } } : {}),
    });
  };
  const onDockReady = (event: DockviewReadyEvent) => {
    const api = event.api;
    dockApiRef.current = api;
    try {
      const saved = window.localStorage.getItem("robotics-studio.dock-layout.v3");
      if (saved) api.fromJSON(JSON.parse(saved));
    } catch { /* invalid or outdated layout; rebuild the default workspace */ }
    if (!api.getPanel("scene")) {
      api.addPanel({ id: "scene", component: "scene", title: "3D Scene", closeable: false });
    }
    if (!api.getPanel("console")) {
      api.addPanel({
        id: "console", component: "console", title: "Console",
        position: { referencePanel: "scene", direction: "below" },
        initialHeight: 178, closeable: true,
      });
    }
    const syncActivePanels = () => {
      setConsoleVisible(Boolean(api.getPanel("console")?.api.isVisible));
      setInspectorVisible(api.activePanel?.id === "scene");
    };
    syncActivePanels();
    api.onDidActivePanelChange(syncActivePanels);
    api.onDidLayoutChange(() => {
      syncActivePanels();
      try { window.localStorage.setItem("robotics-studio.dock-layout.v3", JSON.stringify(api.toJSON())); }
      catch { /* storage unavailable */ }
    });
  };
  const selectedObject = p.objects.find(o => o.bodyId === selectedBody) ?? null;
  useEffect(() => {
    if (selectedObject) setDraftPosition({ ...selectedObject.position });
  }, [selectedObject?.bodyId, selectedObject?.position.x, selectedObject?.position.y, selectedObject?.position.z, p.objects.length]);
  const dark = p.isDarkMode;
  const shell = "robotics-shell";
  const panel = "robotics-panel";
  const subtle = "robotics-muted";
  const input = "robotics-control";
  const line = "robotics-border";
  const resizePanelBy = (delta: number) => {
    const maxWidth = Math.max(260, workspaceWidth - 48 - 320);
    setPanelWidth(current => Math.max(260, Math.min(Math.min(720, maxWidth), current + delta)));
  };
  const startPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isCompactLayout) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = effectivePanelWidth;
    const maxWidth = Math.max(260, workspaceWidth - 48 - 320);
    const move = (next: PointerEvent) => {
      setPanelWidth(Math.max(260, Math.min(Math.min(720, maxWidth), startWidth + next.clientX - startX)));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const handlePanelResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      resizePanelBy(event.key === "ArrowLeft" ? -16 : 16);
    } else if (event.key === "Home") {
      event.preventDefault();
      setPanelWidth(260);
    } else if (event.key === "End") {
      event.preventDefault();
      setPanelWidth(Math.min(720, Math.max(260, workspaceWidth - 48 - 320)));
    }
  };
  const updateRuntimePosition = (axis: "x" | "y" | "z", value: number) => {
    if (!selectedObject || !Number.isFinite(value)) return;
    const nextPosition = { ...draftPosition, [axis]: value };
    if (p.onMoveSceneObject(selectedObject.bodyId, nextPosition)) setDraftPosition(nextPosition);
  };
  const selectedParameterFields: { key: string; label: string; step: number }[] =
    selectedSceneEntity?.asset === "primitive-box"
      ? [{ key: "sizeX", label: "Width", step: 0.01 }, { key: "sizeY", label: "Depth", step: 0.01 }, { key: "sizeZ", label: "Height", step: 0.01 }]
      : selectedSceneEntity?.asset === "stacking-destination"
        ? [{ key: "sizeX", label: "Width", step: 0.01 }, { key: "sizeY", label: "Depth", step: 0.01 }, { key: "sizeZ", label: "Thickness", step: 0.005 }]
      : selectedSceneEntity?.asset === "primitive-cylinder"
        ? [{ key: "radius", label: "Radius", step: 0.01 }, { key: "height", label: "Height", step: 0.01 }]
        : selectedSceneEntity?.asset === "work-surface"
          ? [{ key: "width", label: "Width", step: 0.05 }, { key: "length", label: "Length", step: 0.05 }, { key: "height", label: "Top thickness", step: 0.01 }, { key: "legHeight", label: "Leg height", step: 0.05 }]
          : selectedSceneEntity?.asset === "primitive-sphere"
              ? [{ key: "radius", label: "Radius", step: 0.01 }]
              : selectedSceneEntity?.asset === "drop-plate"
                ? [{ key: "width", label: "Width", step: 0.01 }, { key: "length", label: "Length", step: 0.01 }, { key: "thickness", label: "Thickness", step: 0.005 }]
                : selectedSceneEntity?.asset === "container-bin"
                  ? [{ key: "width", label: "Bin width", step: 0.01 }, { key: "length", label: "Bin length", step: 0.01 }, { key: "height", label: "Bin height", step: 0.01 }, { key: "wallThickness", label: "Wall thickness", step: 0.002 }]
                  : [];
  const selectedEntityBounds = (entity: NonNullable<typeof selectedSceneEntity>) => {
    const parameters = entity.parameters ?? {};
    if (entity.asset === "primitive-box") return { x: Number(parameters.sizeX ?? 0.1), y: Number(parameters.sizeY ?? 0.1), z: Number(parameters.sizeZ ?? 0.1) };
    if (entity.asset === "primitive-cylinder") return { x: Number(parameters.radius ?? 0.05) * 2, y: Number(parameters.radius ?? 0.05) * 2, z: Number(parameters.height ?? 0.1) };
    if (entity.asset === "primitive-sphere") { const d = Number(parameters.radius ?? 0.05) * 2; return { x: d, y: d, z: d }; }
    if (entity.asset === "drop-plate") return { x: Number(parameters.width ?? 0.3), y: Number(parameters.length ?? 0.24), z: Number(parameters.thickness ?? 0.012) };
    if (entity.asset === "container-bin") return { x: Number(parameters.width ?? 0.36), y: Number(parameters.length ?? 0.28), z: Number(parameters.height ?? 0.16) };
    if (entity.asset === "work-surface") return { x: Number(parameters.width ?? 0.8), y: Number(parameters.length ?? 0.6), z: Number(parameters.height ?? 0.04) + Number(parameters.legHeight ?? 0.7) };
    if (entity.asset === "stacking-destination") return { x: Number(parameters.sizeX ?? 0.2), y: Number(parameters.sizeY ?? 0.2), z: Number(parameters.sizeZ ?? 0.01) };
    return { x: 0.2, y: 0.2, z: 0.05 };
  };
  const selectedEntityBoundsOffset = (entity: NonNullable<typeof selectedSceneEntity>) => {
    const parameters = entity.parameters ?? {};
    if (entity.asset === "container-bin") return { x: 0, y: 0, z: Number(parameters.height ?? 0.16) / 2 };
    if (entity.asset === "work-surface") return { x: 0, y: 0, z: (Number(parameters.height ?? 0.04) + Number(parameters.legHeight ?? 0.7)) / 2 };
    return { x: 0, y: 0, z: 0 };
  };
  const nonPopulationParams = selectedSceneEntity?.asset === "object-population"
    ? null
    : selectedSceneEntity?.parameters;
  useEffect(() => {
    if (!inspectorVisible) {
      p.onSelectSceneObject(null);
      return;
    }
    if (selectedSceneEntity?.asset === "object-population") {
      // Population entities use only the spread-region / keep-out gizmo.
      p.onSelectSceneObject(null);
      return;
    }
    if (selectedSceneEntity) {
      const position = selectedSceneEntity.pose?.position ?? [0, 0, 0];
      p.onSelectSceneEntity(
        { x: position[0], y: position[1], z: position[2] },
        selectedEntityBounds(selectedSceneEntity),
        next => setSceneDraft(current => ({
          ...current,
          entities: current.entities.map(item => item.id === selectedSceneEntity.id
            ? { ...item, pose: { ...item.pose, position: [next.x, next.y, next.z] as [number, number, number] } }
            : item),
        })),
        true,
        selectedEntityBoundsOffset(selectedSceneEntity),
      );
    } else if (selectedBody !== null) {
      p.onSelectSceneObject(selectedBody);
    } else {
      p.onSelectSceneObject(null);
    }
  }, [selectedSceneEntity?.id, selectedSceneEntity?.asset, nonPopulationParams, selectedBody, inspectorVisible]);
  const isPopulationEntity = selectedSceneEntity?.asset === "object-population";
  const populationOriginX = isPopulationEntity ? selectedSceneEntity?.pose?.position?.[0] : undefined;
  const populationOriginY = isPopulationEntity ? selectedSceneEntity?.pose?.position?.[1] : undefined;
  const populationOriginZ = isPopulationEntity ? selectedSceneEntity?.pose?.position?.[2] : undefined;
  useEffect(() => {
    const isPopulation = isPopulationEntity && inspectorVisible && tab === "scene";
    if (!isPopulation || !selectedSceneEntity) {
      p.onUpdatePopulationPreview(null);
      return;
    }
    // The population inspector edits the entity's own distribution draft, not
    // the global default profile. Read that same source so the guide follows
    // every numeric and shape edit immediately.
    const profile = (selectedSceneEntity.parameters?.distribution ??
      selectedSceneEntity.parameters?.profile ??
      variationDraft) as SceneVariationProfile;
    const region = profile.spreadRegion ?? {
      shape: "circle" as const,
      center: profile.spawnRegion.center,
      radius: profile.spawnRegion.maxRadius,
          };
    const origin = selectedSceneEntity.pose?.position ?? [0, 0, 0];
    const displayRegion: SpreadRegion = {
      ...region,
      center: [region.center[0] + origin[0], region.center[1] + origin[1]],
    };
    const displayZones = (profile.keepOutZones ?? []).map(zone => ({
      ...zone,
      center: [zone.center[0] + origin[0], zone.center[1] + origin[1]] as [number, number],
    }));
    const updateFromGizmo = (value: { center: [number, number]; scale: [number, number] }) => {
      const localCenter: [number, number] = [value.center[0] - origin[0], value.center[1] - origin[1]];
      // Keep-out coordinates are absolute in the scene draft. Moving one must
      // not mutate the spread region's centre.
      const nextRegion = populationGizmoTarget === "region"
        ? { ...region, center: localCenter }
        : region;
      const zones = [...(profile.keepOutZones ?? [])];
      if (populationGizmoTarget === "keep-out" && zones[populationKeepOutIndex]) {
        zones[populationKeepOutIndex] = { ...zones[populationKeepOutIndex], center: localCenter };
      }
      const nextProfile = { ...profile, spreadRegion: nextRegion, keepOutZones: zones };
      setSceneDraft(current => ({
        ...current,
        entities: current.entities.map(entity => entity.id === selectedSceneEntity.id
          ? { ...entity, parameters: { ...(entity.parameters ?? {}), distribution: nextProfile } }
          : entity),
      }));
    };
    const handleZoneSelect = (target: "region" | "keep-out" | null, index: number) => {
      setPopulationGizmoTarget(target);
      if (target === "keep-out") setPopulationKeepOutIndex(index);
    };
    p.onUpdatePopulationPreview(displayRegion, displayZones, populationGizmoTarget ?? "none", "translate", updateFromGizmo, origin[2], populationKeepOutIndex, handleZoneSelect);
    return () => p.onUpdatePopulationPreview(null);
  }, [selectedSceneEntity?.id, isPopulationEntity, selectedSceneEntity?.parameters?.distribution, selectedSceneEntity?.parameters?.profile, populationOriginX, populationOriginY, populationOriginZ, inspectorVisible, tab, populationGizmoTarget, populationKeepOutIndex]);
  useEffect(() => {
    if (!selectedSceneEntity || selectedSceneEntity.asset === "object-population" || !inspectorVisible) return;
    const position = selectedSceneEntity.pose?.position ?? [0, 0, 0];
    p.onUpdateSceneEntityTransform({ x: position[0], y: position[1], z: position[2] });
  }, [selectedSceneEntity?.asset, selectedSceneEntity?.pose?.position?.[0], selectedSceneEntity?.pose?.position?.[1], selectedSceneEntity?.pose?.position?.[2], inspectorVisible]);
  const updateSelectedParameter = (key: string, value: unknown) => {
    if (!selectedSceneEntity) return;
    setSceneDraft(current => ({ ...current, entities: current.entities.map(entity => entity.id === selectedSceneEntity.id ? { ...entity, parameters: { ...(entity.parameters ?? {}), [key]: value } } : entity) }));
  };
  const addSceneAsset = (requestedAssetId: string, quantity = 1, asPopulation = false) => {
    const assetId = asPopulation ? "object-population" : requestedAssetId;
    activateScenePanel();
    const requestedCount = Math.max(1, Math.min(99, Math.floor(quantity)));
    const count = asPopulation ? 1 : requestedCount;
    const ids = Array.from({ length: count }, () => createSceneEntityId(assetId));
    if (assetId === "object-population") {
      setExpandedPopulationIds(current => new Set([...current, ...ids]));
    }
    const defaults: Record<string, Record<string, unknown>> = {
      "object-population": { distribution: structuredClone(variationDraft), color: "#71849d", alpha: 1, mass: 0.05, friction: 1.2, condim: 4 },
      "stacking-destination": { sizeX: 0.2, sizeY: 0.2, sizeZ: 0.01, color: "#4d4d4d", alpha: 1 },
      "primitive-box": { sizeX: 0.1, sizeY: 0.1, sizeZ: 0.1, color: "#8c9eb8", alpha: 1, friction: 1.2, mass: 0.1, condim: 4, dynamic: false },
      "primitive-cylinder": { radius: 0.05, height: 0.1, color: "#9e947c", alpha: 1, friction: 1.2, mass: 0.1, condim: 4, dynamic: false },
      "primitive-sphere": { radius: 0.05, color: "#529edb", alpha: 1, friction: 1.2, mass: 0.1, condim: 4, dynamic: false },
      "drop-plate": { width: 0.3, length: 0.24, thickness: 0.012, color: "#48566b", alpha: 1, friction: 1.2, mass: 0.1, condim: 4, dynamic: false },
      "container-bin": { width: 0.36, length: 0.28, height: 0.16, wallThickness: 0.008, color: "#52677f", alpha: 1, friction: 1.2 },
      "work-surface": { width: 0.8, length: 0.6, height: 0.04, legHeight: 0.7, color: "#6b7280", alpha: 1, friction: 1.2 },
    };
    const centerZ: Record<string, number> = { "object-population": (variationDraft.itemSize ?? 0.04) / 2, "primitive-box": 0.05, "primitive-cylinder": 0.05, "primitive-sphere": 0.05, "drop-plate": 0.006, "container-bin": 0, "work-surface": 0 };
    const populationShape = requestedAssetId === "primitive-sphere" ? "sphere" : requestedAssetId === "primitive-cylinder" ? "cylinder" : "box";
    const entities = ids.map(id => assetId === "object-population"
      ? createPopulationSceneEntity({
          id,
          variationProfile: variationDraft,
          objectCount: asPopulation ? requestedCount : variationDraft.objectCount,
          shape: asPopulation ? populationShape : variationDraft.shape,
          position: [0, 0, centerZ[assetId] ?? 0],
        })
      : ({
          id,
          asset: assetId,
          enabled: true,
          pose: { position: [0, 0, centerZ[assetId] ?? 0] as [number, number, number] },
          parameters: structuredClone(defaults[assetId] ?? {}),
        }));
    setSceneDraft(current => ({ ...current, entities: [...current.entities, ...entities] }));
    const lastId = ids[ids.length - 1];
    setSelectedSceneEntityId(lastId);
    setSelectedBody(null);
    p.onSelectSceneObject(null);
  };

  const duplicateSceneEntity = (entityId: string) => {
    const source = sceneDefinition.entities.find(entity => entity.id === entityId);
    if (!source) return;
    const id = createSceneCopyId(source.id, sceneDefinition.entities.map(entity => entity.id));
    const position = source.pose?.position ?? [0, 0, 0];
    const duplicate = {
      ...structuredClone(source),
      id,
      enabled: source.enabled !== false,
      pose: {
        ...structuredClone(source.pose ?? {}),
        position: [position[0] + 0.3, position[1], position[2]] as [number, number, number],
      },
      parameters: structuredClone(source.parameters ?? {}),
    };
    setSceneDraft(current => ({ ...current, entities: [...current.entities, duplicate] }));
    if (source.asset === "object-population") {
      setExpandedPopulationIds(current => new Set([...current, id]));
    }
    setSelectedSceneEntityId(id);
    setSelectedBody(null);
    p.onSelectSceneObject(null);
    activateScenePanel();
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "d") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (!selectedSceneEntityId || tab !== "scene" || isSceneVersionPreview) return;
      event.preventDefault();
      duplicateSceneEntity(selectedSceneEntityId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedSceneEntityId, sceneDefinition, tab, isSceneVersionPreview]);
  const createNewScene = () => {
    setSceneDraft(current => ({ ...current, id: "untitled-scene", entities: [], variation: [] }));
    setSceneVersionName("untitled-scene");
    setSelectedSceneVersionId(null);
    setExpandedPopulationIds(new Set());
    setSelectedSceneEntityId(null);
    setSelectedBody(null);
    p.onSelectSceneObject(null);
    setConfirmNewScene(false);
  };
  const saveSceneVersion = () => {
    const name = sceneVersionName.trim();
    if (!name || !p.sceneXml.trim()) return;
    const version: SavedSceneVersion = {
      id: `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      authoredXml: p.sceneXml,
      scene: captureRuntimePopulationPoses(sceneDefinition, p.objects),
      variation: variationDraft,
      components: { ...componentDraft },
      createdAt: new Date().toISOString(),
    };
    setSavedSceneVersions(items => [version, ...items].slice(0, 30));
    setSelectedSceneVersionId(null);
    setSceneVersionsExpanded(true);
    setSelectedSceneEntityId(null);
    setSelectedBody(null);
    p.onSelectSceneObject(null);
    setSceneVersionNotice(`Saved “${name}” to this browser.`);
  };
  const restoreSceneVersion = async (version: SavedSceneVersion) => {
    setApplyingComposition(true);
    setSelectedSceneVersionId(version.id);
    setSceneVersionNotice(`Restoring “${version.name}”…`);
    setSceneDraft(version.scene);
    setExpandedPopulationIds(new Set(version.scene.entities.filter(entity => entity.asset === "object-population").map(entity => entity.id)));
    setVariationDraft(version.variation);
    setComponentDraft(version.components);
    setSelectedSceneEntityId(null);
    setSelectedBody(null);
    p.onSelectSceneObject(null);
    try {
      const restored = await p.onApplySceneComposition(
        version.variation,
        version.components,
        version.scene,
        version.authoredXml,
      );
      if (restored) setSelectedSceneVersionId(null);
      setSceneVersionNotice(restored ? `Restored “${version.name}”.` : `Could not restore “${version.name}”; the active simulation was retained.`);
    } finally {
      setApplyingComposition(false);
    }
  };
  const downloadJson = () => {
    const payload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      scene: captureRuntimePopulationPoses(sceneDefinition, p.objects),
      variation: variationDraft,
      runtimeSnapshot: {
        frame: "world",
        units: "meters",
        objects: p.objects,
      },
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `${sceneDefinition.id}.scene.json`; a.click(); URL.revokeObjectURL(url);
  };
  return <div ref={workspaceRef} className="absolute inset-0 z-30 pointer-events-none select-none flex flex-col">
    <header className={"pointer-events-auto relative z-[60] h-12 shrink-0 border-b flex items-center justify-between px-4 shadow-sm " + shell}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-7 h-7 rounded-md bg-indigo-600 text-white flex items-center justify-center"><Bot size={16}/></div>
        <div className="leading-tight"><div className="text-[11px] font-bold tracking-wide">CLICK-TO-PICK <span className={"font-normal " + subtle}>/ ROBOTICS IDE</span></div></div>
        <span className={"hidden lg:flex items-center gap-1.5 ml-3 text-[10px] " + subtle}><span className={"w-1.5 h-1.5 rounded-full " + (p.workflowRunning ? "bg-amber-400 animate-pulse" : "bg-emerald-500")}/>{p.workflowRunning ? "Executing" : "Simulation ready"}</span>
      </div>
      <div className="flex items-center gap-1.5">
        
        <select aria-label="Simulation speed" value={p.speedMultiplier} onChange={e => p.onSpeedChange(Number(e.target.value))} className={"rounded-md border px-2 py-1.5 text-[10px] " + input}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={20}>20×</option></select>
        <button onClick={p.onTogglePause} className={"rounded-md border px-2.5 py-1.5 text-[10px] font-semibold " + input}>{p.isPaused ? <><Play size={11} className="inline mr-1"/>Resume</> : "Pause"}</button>
        <button onClick={p.onReset} title="Reset simulation" className={"rounded-md border p-1.5 " + input}><RotateCcw size={13}/></button>
        <select aria-label="Editor theme" title="Editor theme" value={dockThemeName} onChange={e => p.onThemeChange(e.target.value as DockThemeName)} className={"max-w-40 rounded-md border px-2 py-1.5 text-[10px] " + input}>
            <optgroup label="Dark">
              <option value="abyss">Abyss</option><option value="abyss-spaced">Abyss · Spaced</option><option value="dark">Dark</option><option value="visual-studio">Visual Studio</option><option value="dracula">Dracula</option><option value="nord">Nord</option><option value="nord-spaced">Nord · Spaced</option><option value="catppuccin">Catppuccin Mocha</option><option value="catppuccin-spaced">Catppuccin · Spaced</option><option value="monokai">Monokai</option><option value="github-dark">GitHub Dark</option><option value="github-dark-spaced">GitHub Dark · Spaced</option>
            </optgroup>
            <optgroup label="Light">
              <option value="light">Light</option><option value="light-spaced">Light · Spaced</option><option value="solarized-light">Solarized Light</option><option value="solarized-light-spaced">Solarized · Spaced</option><option value="github-light">GitHub Light</option><option value="github-light-spaced">GitHub Light · Spaced</option>
            </optgroup>
        </select>
      </div>
    </header>
    <div className="pointer-events-none flex-1 min-h-0 flex min-w-0">
    <nav className={"pointer-events-auto relative z-[60] w-12 shrink-0 border-r flex flex-col items-center py-2 gap-1 " + shell}>
      {NAV.map(n => { const Icon = n.icon; const active = panelVisible && tab === n.id; return <button key={n.id} onClick={() => { setTab(n.id); setPanelVisible(current => n.id === tab ? !current : true); if (n.id === "workflow") openDocument("workflow"); else if (n.id === "scene") openDocument("scene"); }} aria-label={n.label} aria-pressed={active} title={n.label + " — " + n.hint} className={"w-9 h-9 rounded-md flex items-center justify-center transition-colors " + (active ? "bg-indigo-600 text-white shadow-md" : subtle + " hover:bg-indigo-500/10")}><Icon size={17}/></button>; })}
      <div className="flex-1"/><button onClick={() => openDocument("console")} title={consoleVisible ? "Console visible" : "Open console"} aria-pressed={consoleVisible} className={"w-9 h-9 rounded-md flex items-center justify-center transition-colors " + (consoleVisible ? "bg-indigo-600 text-white shadow-md" : subtle + " hover:bg-indigo-500/10")}><Terminal size={17}/></button>
    </nav>
    <div className="relative flex-1 min-w-0 flex">
    {isCompactLayout && panelVisible && <button aria-label="Close explorer" onClick={() => setPanelVisible(false)} className="pointer-events-auto absolute inset-0 z-40 bg-black/35 backdrop-blur-[1px]"/>}
    <aside aria-label="Workspace explorer" aria-hidden={!panelVisible} inert={!panelVisible} style={isCompactLayout ? { width: effectivePanelWidth, maxWidth: "100%" } : (panelVisible ? { width: effectivePanelWidth } : undefined)} className={(isCompactLayout ? "absolute inset-y-0 left-0 z-50 shadow-xl transition-[transform,visibility] duration-200 " + (panelVisible ? "pointer-events-auto" : "pointer-events-none invisible -translate-x-full") : (panelVisible ? "pointer-events-auto relative z-20 shrink-0" : "hidden")) + " flex flex-col border-r " + panel}>
      <div className={"h-11 shrink-0 px-3 border-b flex items-center justify-between " + line}>
        <span className="text-[10px] font-bold tracking-widest uppercase">{tab === "scene" ? "Scene explorer" : NAV.find(n => n.id === tab)?.label}</span>
        <div className="flex items-center gap-1">
          {tab === "scene" && <button onClick={downloadJson} title="Export scene definition and runtime snapshot" aria-label="Export scene" className={"rounded p-1.5 " + subtle + " hover:text-indigo-500 hover:bg-indigo-500/10"}><Download size={13}/></button>}
          <button aria-label="Collapse explorer" title="Collapse explorer" onClick={() => setPanelVisible(false)} className={"rounded p-1.5 " + subtle + " hover:bg-[var(--app-hover)]"}><PanelLeftClose size={14}/></button>
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-2.5 text-xs">
        {tab === "scene" && <>
          <div className="space-y-2">
            
            <div className="grid grid-cols-2 gap-1.5">
              <button onClick={() => sceneDefinition.entities.length || sceneDefinition.variation.length ? setConfirmNewScene(true) : createNewScene()} className={"rounded-md border px-2.5 py-2 text-[10px] font-medium " + input}>New scene</button>
              <button onClick={() => openDocument("mjcf")} className={"rounded-md border px-2.5 py-2 text-[10px] font-medium " + input}><FileCode2 size={11} className="inline mr-1.5"/>Open MJCF</button>
            </div>
            {confirmNewScene && <div role="group" aria-label="Confirm new scene" className={"rounded-md border p-2.5 space-y-2 " + line}>
              <p className={"text-[10px] leading-relaxed " + subtle}>Create a new empty scene? The current draft will be cleared. Save a scene version first if you may need it later.</p>
              <div className="flex justify-end gap-1.5">
                <button onClick={() => setConfirmNewScene(false)} className={"rounded-md border px-2.5 py-1.5 text-[9px] " + input}>Cancel</button>
                <button onClick={createNewScene} className="rounded-md bg-rose-600 px-2.5 py-1.5 text-[9px] font-semibold text-white">Create new scene</button>
              </div>
            </div>}
            <button onClick={async () => { setSelectedSceneVersionId(null); setApplyingComposition(true); try { await p.onApplySceneComposition(variationDraft, componentDraft, sceneDraft); } finally { setApplyingComposition(false); } }} disabled={applyingComposition || p.workflowRunning} className="w-full rounded-md bg-indigo-600 text-white px-3 py-2 text-[10px] font-semibold disabled:opacity-40">{applyingComposition ? "Applying scene…" : "Apply scene"}</button>
            {p.sceneNotice && <p role="status" aria-live="polite" className={"text-[10px] leading-relaxed " + (p.sceneNotice.toLowerCase().includes("failed") || p.sceneNotice.toLowerCase().includes("unable") || p.sceneNotice.toLowerCase().includes("cannot") ? "text-rose-500" : subtle)}>{p.sceneNotice}</p>}
          </div>
          <section className="robotics-surface rounded-lg border overflow-hidden">
            <div className="px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => setSceneVersionsExpanded(value => !value)} aria-expanded={sceneVersionsExpanded} className="flex min-w-0 items-center gap-1.5 text-left">
                  <ChevronRight size={12} className={"shrink-0 transition-transform " + (sceneVersionsExpanded ? "rotate-90" : "")}/>
                  <span className="text-[10px] font-semibold">Scene versions</span>
                  <span className={"text-[9px] tabular-nums " + subtle}>{savedSceneVersions.length}/30</span>
                </button>
                <span className={"text-[9px] " + subtle}>Local</span>
              </div>
              <div className="flex gap-1.5">
                <input value={sceneVersionName} onChange={event => setSceneVersionName(event.target.value)} aria-label="Scene version name" placeholder="Name this version" className={"min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-[10px] " + input}/>
                <button onClick={saveSceneVersion} disabled={!sceneVersionName.trim() || !p.sceneXml.trim()} className="rounded-md bg-indigo-600 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">Save</button>
              </div>
              {sceneVersionNotice && <p className={"text-[9px] " + subtle}>{sceneVersionNotice}</p>}
            </div>
            {sceneVersionsExpanded && <div className={"border-t " + line}>
              {savedSceneVersions.length ? <div className="max-h-36 overflow-y-auto custom-scrollbar divide-y divide-[var(--app-border)]">
                <button onClick={() => { setSelectedSceneVersionId(null); setExpandedPopulationIds(new Set(sceneDefinition.entities.filter(entity => entity.asset === "object-population").map(entity => entity.id))); setSelectedSceneEntityId(null); setSelectedBody(null); p.onSelectSceneObject(null); }} aria-pressed={!isSceneVersionPreview} className={"w-full px-3 py-2 text-left " + (!isSceneVersionPreview ? "bg-indigo-500/10" : "hover:bg-[var(--app-hover)]")}>
                  <span className={"block text-[10px] font-medium " + (!isSceneVersionPreview ? "text-indigo-500" : "")}>Current scene</span>
                  <span className={"block text-[9px] mt-0.5 " + subtle}>Active draft</span>
                </button>
                {savedSceneVersions.map(version => <div key={version.id} className={"flex items-center gap-1 px-2 py-1.5 " + (selectedSceneVersionId === version.id ? "bg-indigo-500/10" : "")}>
                  <button onClick={() => { setSelectedSceneVersionId(version.id); setExpandedPopulationIds(new Set(version.scene.entities.filter(entity => entity.asset === "object-population").map(entity => entity.id))); setSelectedSceneEntityId(null); setSelectedBody(null); p.onSelectSceneObject(null); }} aria-pressed={selectedSceneVersionId === version.id} className="min-w-0 flex-1 text-left px-1 py-1">
                    <span className={"block truncate text-[10px] font-medium " + (selectedSceneVersionId === version.id ? "text-indigo-500" : "")}>{version.name}</span>
                    <span className={"block text-[9px] mt-0.5 " + subtle}>{new Date(version.createdAt).toLocaleString()}</span>
                  </button>
                  <button onClick={() => void restoreSceneVersion(version)} disabled={applyingComposition} title="Restore this scene" className={"shrink-0 rounded-md border px-2 py-1.5 text-[9px] " + input}>Restore</button>
                  <button onClick={() => { setSavedSceneVersions(items => items.filter(item => item.id !== version.id)); if (selectedSceneVersionId === version.id) setSelectedSceneVersionId(null); }} aria-label={`Delete ${version.name}`} title="Delete version" className="shrink-0 rounded p-1.5 text-rose-500 hover:bg-rose-500/10"><X size={12}/></button>
                </div>)}
              </div> : <div className={"px-3 py-3 text-[9px] " + subtle}>No saved versions yet. Save the current scene to create a snapshot.</div>}
            </div>}
          </section>
          <div className="robotics-surface rounded-lg border overflow-hidden">
            <div className="robotics-toolbar px-2.5 py-2 flex items-center justify-between text-[9px] uppercase tracking-wider font-semibold">
              <span>{isSceneVersionPreview ? "Saved scene hierarchy" : "Scene hierarchy"}</span>
              <div className="flex items-center gap-2 normal-case tracking-normal">
                {isSceneVersionPreview && <span className={"text-[9px] " + subtle}>Preview</span>}
                {!isSceneVersionPreview && <button onClick={p.onRefreshObjects} className="text-indigo-500">Refresh</button>}
              </div>
            </div>
            <div className="p-1.5 space-y-0.5">
              <div className={"px-2 py-1.5 flex items-center gap-2 rounded text-[10px] " + subtle}><ChevronRight size={12}/><Layers3 size={13}/> {hierarchyScene.id}</div>
              <div className={"pl-6 pt-1 pb-1 text-[9px] uppercase tracking-wider " + subtle}>Scene contents · {hierarchyScene.entities.length + (isSceneVersionPreview ? 0 : looseRuntimeObjects.length)}</div>
              <p className={"pl-6 pb-2 text-[9px] leading-relaxed " + subtle}>{isSceneVersionPreview ? "Snapshot preview · restore to switch the active scene." : "Select an instance to inspect it or expand a population to view its items."}</p>
              <div className="pl-6 pr-1 pb-2 flex items-center justify-between"><span className={"text-[9px] " + subtle}>Authored entities</span><span className={"text-[9px] " + subtle}>{hierarchyScene.entities.filter(entity => entity.enabled !== false).length} enabled</span></div>
              {hierarchyScene.entities.map(entity => {
                const asset = DEFAULT_ASSET_CATALOG.find(item => item.id === entity.asset);
                const active = !isSceneVersionPreview && selectedSceneEntityId === entity.id;
                const isPopulation = entity.asset === "object-population";
                const populationProfile = (entity.parameters?.distribution ?? entity.parameters?.profile) as { objectCount?: number } | undefined;
                const children = isPopulation && !isSceneVersionPreview ? getPopulationChildren(entity.id) : [];
                const previewChildCount = isPopulation ? Math.max(0, Math.floor(populationProfile?.objectCount ?? selectedSceneVersion?.variation.objectCount ?? 0)) : 0;
                const expanded = expandedPopulationIds.has(entity.id);
                return <div key={entity.id}>
                  <div className={"pl-7 pr-1 py-1 rounded flex items-center gap-1 " + (active ? "bg-indigo-500/15" : "hover:bg-[var(--app-hover)]")}>
                    <button
                      aria-label={isPopulation ? (expanded ? "Collapse object population" : "Expand object population") : undefined}
                      aria-expanded={isPopulation ? expanded : undefined}
                      disabled={!isPopulation}
                      onClick={() => setExpandedPopulationIds(current => {
                        const next = new Set(current);
                        if (next.has(entity.id)) next.delete(entity.id); else next.add(entity.id);
                        return next;
                      })}
                      className={"w-4 h-5 flex items-center justify-center " + (isPopulation ? "cursor-pointer " + subtle : "opacity-25 cursor-default")}
                    ><ChevronRight size={11} className={"transition-transform " + (expanded ? "rotate-90" : "")}/></button>
                    <button onClick={() => { if (isSceneVersionPreview) return; activateScenePanel(); setSelectedSceneEntityId(entity.id); setSelectedBody(null); }} disabled={isSceneVersionPreview} className={"min-w-0 flex-1 text-left flex items-center gap-2 text-[10px] disabled:cursor-default " + (active ? "text-indigo-500" : subtle)}>
                      <Box size={12}/><span className="truncate flex-1">{entity.id}</span><span className="text-[9px] opacity-60">{isPopulation ? `${isSceneVersionPreview ? previewChildCount : children.length} items` : asset?.kind ?? "asset"}</span>
                    </button>
                    {!isSceneVersionPreview && <><button type="button" onClick={() => duplicateSceneEntity(entity.id)} title={`Duplicate ${entity.id} (Ctrl+D)`} aria-label={`Duplicate ${entity.id}`} className={"rounded p-1 " + subtle + " hover:text-indigo-500"}><Copy size={11}/></button><input aria-label={`Enable ${entity.id}`} type="checkbox" checked={entity.enabled !== false} onChange={event => { const enabled = event.target.checked; setComponentDraft(current => ({ ...current, [entity.id]: enabled })); setSceneDraft(current => ({ ...current, entities: current.entities.map(item => item.id === entity.id ? { ...item, enabled } : item) })); }} className="accent-indigo-500"/></>}
                  </div>
                  {isPopulation && expanded && <div className="ml-10 border-l border-[var(--app-border)] pl-2">
                    {isSceneVersionPreview
                      ? Array.from({ length: previewChildCount }, (_, index) => <div key={index} className={"px-2 py-1.5 flex items-center gap-2 text-[10px] " + subtle}><Box size={11}/><span>Item {index + 1}</span></div>)
                      : children.map(object => <button key={object.bodyId} onClick={() => { activateScenePanel(); setSelectedBody(object.bodyId); setSelectedSceneEntityId(null); p.onSelectSceneObject(object.bodyId); }} className={"w-full text-left px-2 py-1.5 rounded flex items-center gap-2 text-[10px] " + (selectedBody === object.bodyId ? "bg-indigo-500/15 text-indigo-500" : "hover:bg-[var(--app-hover)] " + subtle)}>
                          <Box size={11}/><span className="truncate flex-1">{object.name}</span><span className="text-[9px] opacity-60">#{object.bodyId}</span>
                        </button>)}
                    {!isSceneVersionPreview && !children.length && <div className={"px-2 py-1.5 text-[9px] " + subtle}>No members compiled yet. Apply the scene to generate this population.</div>}
                  </div>}
                </div>;
              })}
              {!isSceneVersionPreview && looseRuntimeObjects.map(o => <button key={o.bodyId} onClick={() => { activateScenePanel(); setSelectedBody(o.bodyId); setSelectedSceneEntityId(null); p.onSelectSceneObject(o.bodyId); }} className={"w-full text-left pl-7 pr-1 py-1 rounded flex items-center gap-2 text-[10px] " + (selectedBody === o.bodyId ? "bg-indigo-500/15 text-indigo-500" : "hover:bg-[var(--app-hover)] " + subtle)} title="Live simulation instance · select to transform"><Box size={12}/><span className="truncate flex-1">{o.name}</span><span className="text-[9px] opacity-60">runtime</span><span className="text-[9px] opacity-60">#{o.bodyId}</span></button>) }
            </div>
          </div>
          {!isSceneVersionPreview && <>
          <section className="robotics-surface rounded-lg border overflow-hidden">
            <button onClick={() => setAssetCatalogExpanded(value => !value)} aria-expanded={assetCatalogExpanded} className={"w-full px-3 py-2.5 flex items-center justify-between text-left " + input}>
              <span><span className="block text-[10px] font-semibold">Add to scene</span><span className={"block text-[9px] mt-0.5 " + subtle}>Primitives, fixtures and reusable workcell assets</span></span>
              <ChevronRight size={13} className={"transition-transform " + (assetCatalogExpanded ? "rotate-90" : "")}/>
            </button>
            {assetCatalogExpanded && <div className={"border-t p-2 " + line}>
              <div className="flex gap-1 mb-2">
                {(["all", "geometry", "fixture"] as const).map(filter => <button key={filter} onClick={() => setAssetFilter(filter)} className={"px-2 py-1 rounded text-[8px] capitalize " + (assetFilter === filter ? "bg-indigo-500/15 text-indigo-500" : subtle)}>{filter === "all" ? "All" : filter === "geometry" ? "Shapes" : "Fixtures"}</button>)}
              </div>
              <SceneAssetPalette
                assets={DEFAULT_ASSET_CATALOG.filter(asset => asset.id !== "single-pick-object" && asset.id !== "stacking-destination" && asset.id !== "object-population" && (assetFilter === "all" || asset.kind === assetFilter)).map(asset => ({
                  ...asset,
                  count: asset.id === "object-population"
                    ? sceneDefinition.entities.filter(entity => entity.asset === asset.id && entity.enabled !== false).reduce((total, entity) => {
                        const profile = (entity.parameters?.distribution ?? entity.parameters?.profile) as { objectCount?: unknown } | undefined;
                        return total + (typeof profile?.objectCount === "number" ? profile.objectCount : 0);
                      }, 0)
                    : sceneDefinition.entities.filter(entity => entity.asset === asset.id).length,
                }))}
                onAdd={addSceneAsset}
              />

            </div>}
          </section>

          </>}


        </>}
        {tab === "workflow" && <>
          <div className="flex items-center gap-2"><Workflow size={16} className="text-indigo-500"/><div><div className="font-semibold">Workflow controls</div><div className={"text-[9px] " + subtle}>Validate, deploy and manage the active definition</div></div></div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => p.onLoadWorkflow(p.workflowDraft)} disabled={p.workflowRunning || !p.workflowDraft.trim()} className={"rounded-md border py-2 text-[10px] font-semibold disabled:opacity-40 " + input}>Validate & load</button>
            {p.workflowRunning
              ? <button onClick={p.onStopWorkflow} className="rounded-md bg-rose-600 text-white py-2 text-[10px] font-semibold">Stop</button>
              : <button onClick={() => p.onRunWorkflow(p.workflowDraft)} disabled={!p.workflowDraft.trim()} className="rounded-md bg-indigo-600 text-white py-2 text-[10px] font-semibold disabled:opacity-40"><Play size={11} className="inline mr-1"/>Run</button>}
          </div>
          <div className="robotics-surface rounded-md border p-3 space-y-2">
            <div className="font-semibold text-[10px]">Definition</div>
            <div className={"text-[9px] " + subtle}>{p.workflowDraft.split("\n").length} lines · {p.workflowDraft.length} characters</div>
            <div className="flex gap-2">
              <button onClick={() => downloadWorkflow(p.workflowDraft)} disabled={!p.workflowDraft.trim()} className={"flex-1 rounded border py-2 text-[10px] disabled:opacity-40 " + input}><Download size={11} className="inline mr-1"/>Export MDSL</button>
              <button onClick={() => workflowFileRef.current?.click()} className={"flex-1 rounded border py-2 text-[10px] " + input}><Upload size={11} className="inline mr-1"/>Import</button>
              <input ref={workflowFileRef} type="file" accept=".mdsl,.txt" className="hidden" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; p.onWorkflowDraftChange(await file.text()); e.target.value = ""; }} />
            </div>
          </div>
          <div className="robotics-surface rounded-md border p-3 space-y-2">
            <div className="font-semibold text-[10px]">Skill library</div>
            <div className="flex gap-1.5">
              <input value={skillName} onChange={e => setSkillName(e.target.value)} placeholder="Skill name" className={"min-w-0 flex-1 rounded border px-2 py-1.5 text-[10px] " + input}/>
              <button onClick={saveWorkflow} disabled={!skillName.trim() || !p.workflowDraft.trim()} className="rounded bg-indigo-600 px-2.5 py-1.5 text-[10px] text-white disabled:opacity-40">Save</button>
            </div>
            {savedSkills.length ? savedSkills.map(skill => <div key={skill.id} className={"flex items-center gap-2 border-t pt-2 " + line}>
              <button onClick={() => { setSkillName(skill.name); p.onWorkflowDraftChange(skill.definition); }} className="min-w-0 flex-1 truncate text-left text-[10px] hover:text-indigo-500">{skill.name}</button>
              <button onClick={() => downloadWorkflow(skill.definition)} title="Export skill" className={"text-[9px] " + subtle}><Download size={12}/></button>
              <button onClick={() => setSavedSkills(items => items.filter(item => item.id !== skill.id))} title="Delete skill" className="text-[12px] text-rose-500">×</button>
            </div>) : <p className={"text-[9px] " + subtle}>No saved skills yet.</p>}
          </div>
          {p.workflowNotice && <div className="robotics-notice rounded-md border px-3 py-2 text-[10px]">{p.workflowNotice}</div>}
          <div className="robotics-surface rounded-md border p-3">
            <div className="flex justify-between text-[10px]"><span className={subtle}>Runtime</span><b className={p.workflowRunning ? "text-amber-500" : "text-emerald-500"}>{p.workflowRunning ? "Running" : "Idle"}</b></div>
            <p className={"mt-1 text-[9px] " + subtle}>The workflow document is open in the central editor. These controls remain available while switching documents.</p>
          </div>
        </>}
        {tab === "robot" && <>
          <div className="flex items-center gap-2"><Bot size={16} className="text-indigo-500"/><div><div className="font-semibold">Franka Panda</div><div className={"text-[9px] " + subtle}>Active simulation model</div></div></div>
          <div className={"rounded-lg border p-3 space-y-2 " + input}><div className="flex justify-between"><span className={subtle}>Model</span><b>Franka Emika Panda</b></div><div className="flex justify-between"><span className={subtle}>Degrees of freedom</span><b>7</b></div><div className="flex justify-between"><span className={subtle}>End effector</span><b>Parallel jaw</b></div><div className="flex justify-between"><span className={subtle}>TCP site</span><b>tcp</b></div><div className="flex justify-between"><span className={subtle}>IK backend</span><b>Analytical</b></div></div>
          <div className="robotics-warning rounded-lg border p-3"><b className="text-amber-600">Robot switching disabled</b><p className={"mt-1 text-[10px] leading-relaxed " + subtle}>Only the Panda model is loaded in this branch. UR5e selection will be enabled when its MJCF, actuator map, TCP and IK profile can be swapped as one validated configuration.</p></div>
          <div className="robotics-surface rounded-lg border p-3"><b>Simulation controls</b><div className="flex gap-2 mt-2"><button onClick={p.onTogglePause} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>{p.isPaused ? "Resume" : "Pause"}</button><button onClick={p.onReset} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>Reset pose</button></div></div>
        </>}
        {tab === "experiments" && <>
          <div className="flex items-center gap-2"><FlaskConical size={16} className="text-indigo-500"/><div><b>Ground-truth benchmark</b><div className={"text-[9px] " + subtle}>Five sequential pick-and-place trials</div></div></div>
          <button onClick={p.onRunTrials} disabled={p.isRunningTrials} className="w-full rounded-md bg-indigo-600 disabled:opacity-50 text-white py-2.5 text-[10px] font-semibold">{p.isRunningTrials ? "Running trials…" : "Run 5 trials"}</button>
          {p.trialStatus && <p className={"text-[10px] " + subtle}>{p.trialStatus}</p>}{p.trialSummary && <div className="robotics-surface rounded-md border p-2 text-[10px]">{p.trialSummary}</div>}
          {p.trialResults.length > 0 && <><div className="space-y-1">{p.trialResults.map(result => <div key={result.trial} className="robotics-surface flex justify-between rounded border px-2 py-2 text-[10px]"><span>Trial {result.trial}</span><span className={result.success ? "text-emerald-500" : "text-rose-500"}>{result.success ? "Passed" : "Failed"} · {(result.durationMs / 1000).toFixed(1)}s</span></div>)}</div><button onClick={p.onExportTrials} className={"w-full rounded-md border py-2 text-[10px] text-indigo-500 " + input}>Export CSV</button></>}
        </>}
      </div>
      <div className={"h-7 shrink-0 px-3 border-t flex items-center justify-between text-[9px] " + subtle + " " + line}><span>Scene session · Panda</span><span>MuJoCo WASM</span></div>
    </aside>
    {!isCompactLayout && panelVisible && <>
      <div role="separator" aria-orientation="vertical" aria-label="Resize workspace panel" aria-valuemin={260} aria-valuemax={Math.min(720, Math.max(260, workspaceWidth - 48 - 320))} aria-valuenow={effectivePanelWidth} aria-valuetext={`${effectivePanelWidth} pixels`} tabIndex={0} onKeyDown={handlePanelResizeKeyDown} onPointerDown={startPanelResize} className={"pointer-events-auto relative z-30 w-1.5 shrink-0 cursor-col-resize touch-none group outline-none flex items-center justify-center focus-visible:bg-indigo-500/15 " + shell}>
        <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-transparent group-hover:bg-indigo-500 group-active:bg-indigo-500 group-focus-visible:bg-indigo-500 transition-colors"/>
        <div className="relative z-10 flex flex-col items-center gap-1 pointer-events-none" aria-hidden="true">
          <span className="h-[3px] w-[3px] rounded-full bg-[var(--app-muted)]"/>
          <span className="h-[3px] w-[3px] rounded-full bg-[var(--app-muted)]"/>
          <span className="h-[3px] w-[3px] rounded-full bg-[var(--app-muted)]"/>
        </div>
      </div>
    </>}
    <div className="pointer-events-auto relative flex-1 min-w-0">
      <IDEWorkbench
        context={{
          dark, theme: dockTheme, sceneContainerRef: p.sceneContainerRef,
          sceneXml: p.sceneXml, composedSceneXml: p.composedSceneXml, onReloadScene: p.onReloadScene, sceneNotice: p.sceneNotice,
          workflowRunning: p.workflowRunning, workflowDraft: p.workflowDraft,
          workflowNotice: p.workflowNotice, onWorkflowDraftChange: p.onWorkflowDraftChange,
          onLoadWorkflow: p.onLoadWorkflow, onRunWorkflow: p.onRunWorkflow, onStopWorkflow: p.onStopWorkflow,
          executionEvents: p.executionEvents, executionError: p.executionError,
        }}
        onReady={onDockReady}
      />
      {tab === "scene" && inspectorVisible && (selectedSceneEntity || selectedObject) && <aside className={"pointer-events-auto absolute top-3 right-3 z-30 w-[252px] max-w-[calc(100%-24px)] max-h-[min(72%,560px)] rounded-lg border shadow-xl flex flex-col overflow-hidden backdrop-blur-md " + panel}>
        <div className={"shrink-0 px-2.5 py-2 border-b flex items-center justify-between " + line}>
          <div><div className="text-[10px] font-bold tracking-widest uppercase">Inspector</div><div className={"text-[9px] mt-0.5 " + subtle}>{selectedSceneEntity ? "Scene entity" : selectedObject ? "Runtime body" : "No selection"}</div></div>
          <div className="flex items-center gap-2">{selectedSceneEntity && <button onClick={() => { setSceneDraft(current => ({ ...current, entities: current.entities.filter(entity => entity.id !== selectedSceneEntity.id) })); setSelectedSceneEntityId(null); }} className="text-[9px] text-rose-500 hover:underline">Remove</button>}<button aria-label="Close inspector" title="Close inspector" onClick={() => { setSelectedSceneEntityId(null); setSelectedBody(null); p.onSelectSceneObject(null); }} className={"rounded p-1 " + subtle}><X size={13}/></button></div>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3 text-xs">
          {selectedSceneEntity ? <>
            <div>
              <div className="flex items-center gap-1.5 min-w-0">
                {editingEntityId === selectedSceneEntity.id ? <>
                  <input autoFocus aria-label="Scene entity ID" value={entityIdDraft} onChange={event => { setEntityIdDraft(event.target.value); setEntityIdError(null); }} onKeyDown={event => {
                    if (event.key === "Escape") { setEditingEntityId(null); setEntityIdError(null); }
                    if (event.key === "Enter") {
                      try {
                        const nextId = normalizeSceneEntityId(entityIdDraft, sceneDefinition.entities.map(item => item.id), selectedSceneEntity.id);
                        const previousId = selectedSceneEntity.id;
                        setSceneDraft(current => ({ ...current, entities: current.entities.map(item => item.id === previousId ? { ...item, id: nextId } : item) }));
                        setComponentDraft(current => { const next = { ...current }; if (previousId in next) { next[nextId] = next[previousId]; delete next[previousId]; } return next; });
                        setExpandedPopulationIds(current => { const next = new Set(current); if (next.delete(previousId)) next.add(nextId); return next; });
                        setSelectedSceneEntityId(nextId);
                        setEditingEntityId(null);
                        setEntityIdError(null);
                      } catch (error) { setEntityIdError(error instanceof Error ? error.message : "Invalid entity ID"); }
                    }
                  }} className={"min-w-0 flex-1 rounded border px-1.5 py-1 text-[11px] font-mono " + input}/>
                  <button type="button" aria-label="Save entity ID" title="Save (Enter)" onClick={() => {
                    try {
                      const previousId = selectedSceneEntity.id;
                      const nextId = normalizeSceneEntityId(entityIdDraft, sceneDefinition.entities.map(item => item.id), previousId);
                      setSceneDraft(current => ({ ...current, entities: current.entities.map(item => item.id === previousId ? { ...item, id: nextId } : item) }));
                      setComponentDraft(current => { const next = { ...current }; if (previousId in next) { next[nextId] = next[previousId]; delete next[previousId]; } return next; });
                      setExpandedPopulationIds(current => { const next = new Set(current); if (next.delete(previousId)) next.add(nextId); return next; });
                      setSelectedSceneEntityId(nextId);
                      setEditingEntityId(null);
                      setEntityIdError(null);
                    } catch (error) { setEntityIdError(error instanceof Error ? error.message : "Invalid entity ID"); }
                  }} className={"rounded p-1 text-emerald-500 hover:bg-emerald-500/10"}><Check size={12}/></button>
                  <button type="button" aria-label="Cancel rename" title="Cancel (Esc)" onClick={() => { setEditingEntityId(null); setEntityIdError(null); }} className={"rounded p-1 " + subtle}><X size={12}/></button>
                </> : <>
                  <div className="min-w-0 flex-1 whitespace-normal break-words [overflow-wrap:anywhere] font-semibold text-[12px] leading-snug">{selectedSceneEntity.id}</div>
                  <button type="button" aria-label="Edit entity ID" title="Edit entity ID" onClick={() => { setEntityIdDraft(selectedSceneEntity.id); setEntityIdError(null); setEditingEntityId(selectedSceneEntity.id); }} className={"shrink-0 rounded p-1 " + subtle + " hover:text-indigo-500 hover:bg-indigo-500/10"}><Pencil size={11}/></button>
                </>}
              </div>
              {entityIdError && <div className="mt-1 text-[9px] text-rose-500">{entityIdError}</div>}
              <div className={"text-[9px] mt-1 " + subtle}>{selectedSceneAsset?.label ?? selectedSceneEntity.asset} · {selectedSceneAsset?.kind ?? "entity"}</div>
            </div>
            {selectedSceneEntity.asset !== "object-population" && <section className="space-y-2">
              <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Transform · metres</div>
              <div className="grid grid-cols-3 gap-2">{(["x","y","z"] as const).map((axis, index) => <label key={axis} className={"text-[9px] uppercase " + subtle}>{axis}<input type="number" step="0.01" value={selectedSceneEntity.pose?.position?.[index] ?? 0} onChange={event => { const value = Number(event.target.value) || 0; setSceneDraft(current => ({ ...current, entities: current.entities.map(entity => entity.id !== selectedSceneEntity.id ? entity : { ...entity, pose: { ...entity.pose, position: (["x","y","z"] as const).map((_, i) => i === index ? value : entity.pose?.position?.[i] ?? 0) as [number, number, number] } }) })); }} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>)}</div>
            </section>}
            {selectedParameterFields.length > 0 && <section className={"border-t pt-3 space-y-2 " + line}>
              <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Geometry</div>
              <div className="grid grid-cols-2 gap-2">{selectedParameterFields.map(field => <label key={field.key} className={"text-[9px] " + subtle}>{field.label}<input type="number" min="0" step={field.step} value={Number(selectedSceneEntity.parameters?.[field.key] ?? 0)} onChange={event => updateSelectedParameter(field.key, Math.max(0, Number(event.target.value) || 0))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>)}</div>
            </section>}
            {selectedSceneEntity.asset === "object-population" && (() => {
              const profile = (selectedSceneEntity.parameters?.distribution ?? selectedSceneEntity.parameters?.profile ?? variationDraft) as SceneVariationProfile;
              const region = profile.spreadRegion ?? { shape: "circle" as const, center: profile.spawnRegion.center, radius: profile.spawnRegion.maxRadius };
              const keepOutZones = profile.keepOutZones ?? [];
              const keepOut = populationGizmoTarget === "keep-out" ? keepOutZones[populationKeepOutIndex] ?? null : null;
              const defaultKeepOut = { id: `keep-out-${Date.now()}`, center: [region.center[0] + 0.6, region.center[1]] as [number, number], radius: 0.35, shape: "circle" as const };
              const patch = (values: Partial<SceneVariationProfile>) => updateSelectedParameter("distribution", { ...profile, ...values });
              const patchKeepOut = (values: Partial<SceneVariationProfile["keepOutZones"][number]>) => {
                if (!keepOut) return;
                patch({ keepOutZones: keepOutZones.map((zone, index) => index === populationKeepOutIndex ? { ...zone, ...values } : zone) });
              };
              const addKeepOut = () => {
                const next = [...keepOutZones, { ...defaultKeepOut }];
                patch({ keepOutZones: next });
                setPopulationKeepOutIndex(next.length - 1);
                setPopulationGizmoTarget("keep-out");
              };
              const field = (label: string, value: number, change: (value: number) => void, step = 0.01) => <label className={"text-[9px] " + subtle}>{label}<input type="number" step={step} value={value} onChange={event => change(Number(event.target.value) || 0)} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] " + input}/></label>;
              const selectField = (label: string, value: string, change: (value: string) => void, options: Array<[string,string]>) => <label className={"text-[9px] " + subtle}>{label}<select value={value} onChange={event => change(event.target.value)} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] " + input}>{options.map(([key,title]) => <option key={key} value={key}>{title}</option>)}</select></label>;
              const section = (title: string, description: string, children: ReactNode) => <section className={"border-t pt-3 space-y-2.5 " + line}><div><div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>{title}</div><div className={"text-[9px] mt-1 leading-relaxed " + subtle}>{description}</div></div>{children}</section>;
              return <div className="space-y-3">
                <div className={"flex items-center gap-1 border-b " + line} role="tablist" aria-label="Population inspector">
                  <button type="button" role="tab" aria-selected={populationInspectorTab === "distribution"} onClick={() => setPopulationInspectorTab("distribution")} className={"px-3 py-2 text-[10px] font-medium border-b-2 transition-colors " + (populationInspectorTab === "distribution" ? "border-indigo-500 text-indigo-500" : "border-transparent " + subtle)}>Distribution</button>
                  <button type="button" role="tab" aria-selected={populationInspectorTab === "geometry"} onClick={() => setPopulationInspectorTab("geometry")} className={"px-3 py-2 text-[10px] font-medium border-b-2 transition-colors " + (populationInspectorTab === "geometry" ? "border-indigo-500 text-indigo-500" : "border-transparent " + subtle)}>Item geometry</button>
                </div>
                {populationInspectorTab === "distribution" ? <>
                <section className={"border-t pt-3 space-y-2 " + line}>
                  <div className="flex items-center justify-between">
                    <div>
                      <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Placement zones</div>
                      <div className={"text-[9px] mt-1 " + subtle}>Choose a zone or click its boundary in the viewport.</div>
                    </div>
                  </div>
                  <div className={"rounded-md border overflow-hidden " + panel + " " + line}>
                    <button type="button" onClick={() => setPopulationGizmoTarget("region")} aria-pressed={populationGizmoTarget === "region"} className={"w-full flex items-center gap-2.5 px-2.5 py-2 text-left transition-colors " + (populationGizmoTarget === "region" ? "bg-sky-500/10 text-sky-500" : "hover:bg-sky-500/5")}>
                      <CircleDot size={13} className="shrink-0 text-sky-500"/>
                      <span className="min-w-0 flex-1 text-[10px] font-medium">Spread region</span>
                      {populationGizmoTarget === "region" && <span className="text-[8px] font-semibold uppercase tracking-wider text-sky-500">Active</span>}
                    </button>
                    <div className={"mx-2.5 border-t " + line}/>
                    <div className="px-2.5 pt-2 pb-1 flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <ChevronRight size={12} className={subtle}/>
                        <span className={"text-[9px] font-semibold uppercase tracking-wider " + subtle}>Keep-out zones</span>
                        <span className={"text-[8px] tabular-nums " + subtle}>{keepOutZones.length}</span>
                      </div>
                      <button type="button" onClick={addKeepOut} aria-label="Add keep-out zone" title="Add keep-out zone" className={"h-6 w-6 grid place-items-center rounded transition-colors " + ("text-indigo-500 hover:bg-indigo-500/10")}>
                        <Plus size={14}/>
                      </button>
                    </div>
                    {keepOutZones.length > 0 ? <div className="ml-[18px] mr-2.5 mb-2 pl-2 border-l border-dashed border-current/20 space-y-0.5">
                      {keepOutZones.map((zone, index) => {
                        const active = populationGizmoTarget === "keep-out" && populationKeepOutIndex === index;
                        return <button key={zone.id ?? index} type="button" onClick={() => { setPopulationKeepOutIndex(index); setPopulationGizmoTarget("keep-out"); }} aria-pressed={active} className={"w-full flex items-center gap-2 rounded px-2 py-1.5 text-left transition-colors " + (active ? "bg-indigo-500/10 text-indigo-500" : "hover:bg-[var(--app-hover)]")}>
                          <Circle size={10} className={"shrink-0 " + (active ? "fill-indigo-500/20 text-indigo-500" : subtle)}/>
                          <span className="min-w-0 flex-1 text-[9px] font-medium">Keep-out {index + 1}</span>
                          {active && <span className="text-[8px] font-semibold uppercase tracking-wider">Active</span>}
                        </button>;
                      })}
                    </div> : <div className={"ml-7 mr-3 mb-2 text-[9px] " + subtle}>No exclusions. Add one with +.</div>}
                  </div>
                  <div className={"text-[8px] leading-relaxed " + subtle}>Drag the active gizmo to reposition the selected boundary.</div>
                </section>
                {section("Population", "How many objects to generate.", <div className="grid grid-cols-2 gap-2">
                  {field("Item count", profile.objectCount, value => patch({ objectCount: Math.max(0, Math.min(200, Math.floor(value))) }), 1)}
                </div>)}
                {section("Placement pattern", "Choose how objects are arranged inside the spread region.", <div className="grid grid-cols-2 gap-2">
                  {selectField("Pattern", profile.strategy ?? "random", value => patch({ strategy: value as SceneVariationProfile["strategy"] }), [["random","Random"],["grid","Uniform grid"],["jittered-grid","Jittered grid"]])}
                  {(profile.strategy ?? "random") === "random" && field("Random seed", profile.seed, value => patch({ seed: Math.trunc(value) }), 1)}
                  {["grid","jittered-grid"].includes(profile.strategy ?? "") && field("Grid spacing · m", profile.gridSpacing ?? 0.08, value => patch({ gridSpacing: Math.max(0.001, value) }), 0.005)}
                  {profile.strategy === "jittered-grid" && <>{field("Jitter fraction", profile.jitterFraction ?? 0.1, value => patch({ jitterFraction: Math.max(0, Math.min(0.49, value)) }), 0.05)}{field("Random seed", profile.seed, value => patch({ seed: Math.trunc(value) }), 1)}</>}
                </div>)}
                {section("Spread region", "The outer area where object centres are allowed to appear.", <div className="grid grid-cols-2 gap-2">
                  {selectField("Region shape", region.shape, value => patch({ spreadRegion: value === "circle" ? { shape: "circle", center: region.center, radius: 0.8 } : value === "square" ? { shape: "square", center: region.center, size: 1 } : { shape: "rectangle", center: region.center, width: 1, depth: 0.8 } }), [["circle","Circle"],["square","Square"],["rectangle","Rectangle"]])}
                  {region.shape === "circle"
                    ? field("Radius · m", region.radius, value => patch({ spreadRegion: { shape: "circle", center: region.center, radius: Math.max(0.001, value) } }))
                    : region.shape === "square"
                      ? field("Side · m", region.size, value => patch({ spreadRegion: { ...region, size: Math.max(0.01, value) } }))
                      : <>{field("Width · m", region.width, value => patch({ spreadRegion: { ...region, width: Math.max(0.01, value) } }))}{field("Length · m", region.depth, value => patch({ spreadRegion: { ...region, depth: Math.max(0.01, value) } }))}</>}
                  {field("Center X · m", region.center[0], value => patch({ spreadRegion: { ...region, center: [value, region.center[1]] as [number,number] } }))}
                  {field("Center Y · m", region.center[1], value => patch({ spreadRegion: { ...region, center: [region.center[0], value] as [number,number] } }))}
                  {field("Spawn height Z · m", selectedSceneEntity.pose?.position?.[2] ?? 0, value => setSceneDraft(current => ({ ...current, entities: current.entities.map(entity => entity.id !== selectedSceneEntity.id ? entity : { ...entity, pose: { ...entity.pose, position: [entity.pose?.position?.[0] ?? 0, entity.pose?.position?.[1] ?? 0, value] as [number, number, number] } }) })))}
                </div>)}
                {section("Selected keep-out zone", "Configure the currently selected exclusion boundary.", keepOut ? <div className="grid grid-cols-2 gap-2">
                  {selectField("Shape", keepOut.shape ?? "circle", value => patchKeepOut({ shape: value as "circle" | "square" | "rectangle" }), [["circle","Circle"],["square","Square"],["rectangle","Rectangle"]])}
                  {keepOut.shape === "square"
                    ? field("Side · m", keepOut.size ?? keepOut.radius * 2, value => patchKeepOut({ size: Math.max(0.001, value), radius: Math.max(0.0005, value / 2) }))
                    : keepOut.shape === "rectangle"
                      ? <>{field("Width · m", keepOut.width ?? keepOut.radius * 2, value => patchKeepOut({ width: Math.max(0.001, value) }))}{field("Length · m", keepOut.depth ?? keepOut.radius * 2, value => patchKeepOut({ depth: Math.max(0.001, value) }))}</>
                      : field("Radius · m", keepOut.radius, value => patchKeepOut({ radius: Math.max(0, value) }))}
                  {field("Offset X · m", keepOut.center[0] - region.center[0], value => patchKeepOut({ center: [region.center[0] + value, keepOut.center[1]] as [number,number] }))}
                  {field("Offset Y · m", keepOut.center[1] - region.center[1], value => patchKeepOut({ center: [keepOut.center[0], region.center[1] + value] as [number,number] }))}
                  <button type="button" onClick={() => { const next = keepOutZones.filter((_, index) => index !== populationKeepOutIndex); patch({ keepOutZones: next }); setPopulationKeepOutIndex(Math.max(0, Math.min(populationKeepOutIndex, next.length - 1))); setPopulationGizmoTarget(null); }} className="col-span-2 text-left text-[9px] text-rose-500 hover:underline">Remove keep-out zone</button>
                </div> : <div className={"text-[9px] " + subtle}>Select or add a keep-out zone to edit its shape and position.</div>)}
                {section("Spacing rules", "Minimum separation is a hard minimum distance between object centres. Grid spacing is the desired pitch between neighbouring lattice positions.", <div className="grid grid-cols-2 gap-2">
                  {field("Minimum separation · m", profile.minimumSeparation, value => patch({ minimumSeparation: Math.max(0, value) }), 0.005)}
                </div>)}
                </> : <div className="space-y-3">
                  {section("Item geometry", "Configure the same shape-specific dimensions as a standalone geometry.", <div className="grid grid-cols-2 gap-2">
                    {selectField("Shape", profile.shape ?? "box", value => patch({ shape: value as SceneVariationProfile["shape"] }), [["box","Box"],["sphere","Sphere"],["cylinder","Cylinder"]])}
                    {(profile.shape ?? "box") === "box" ? <>
                      {field("Width · m", profile.itemGeometry?.sizeX ?? profile.itemSize ?? 0.04, value => patch({ itemGeometry: { ...profile.itemGeometry, sizeX: Math.max(0.005, value) } }), 0.005)}
                      {field("Depth · m", profile.itemGeometry?.sizeY ?? profile.itemSize ?? 0.04, value => patch({ itemGeometry: { ...profile.itemGeometry, sizeY: Math.max(0.005, value) } }), 0.005)}
                      {field("Height · m", profile.itemGeometry?.sizeZ ?? profile.itemSize ?? 0.04, value => patch({ itemGeometry: { ...profile.itemGeometry, sizeZ: Math.max(0.005, value) } }), 0.005)}
                    </> : <>
                      {field("Radius · m", profile.itemGeometry?.radius ?? (profile.itemSize ?? 0.04) / 2, value => patch({ itemGeometry: { ...profile.itemGeometry, radius: Math.max(0.0025, value) } }), 0.0025)}
                      {(profile.shape ?? "box") === "cylinder" && field("Height · m", profile.itemGeometry?.height ?? profile.itemSize ?? 0.04, value => patch({ itemGeometry: { ...profile.itemGeometry, height: Math.max(0.005, value) } }), 0.005)}
                    </>}
                  </div>)}
                </div>}
              </div>;
            })()}
            {(selectedSceneEntity.asset !== "object-population" || populationInspectorTab === "geometry") && <section className={"border-t pt-3 space-y-2 " + line}>
              <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Appearance · RGBA</div>
              <div className="flex items-center gap-2"><input aria-label="Entity color" type="color" value={String(selectedSceneEntity.parameters?.color ?? "#71849d")} onChange={event => updateSelectedParameter("color", event.target.value)} className="h-8 w-10 rounded border-0 bg-transparent"/><div className="flex-1"><div className="text-[9px]">Base color</div><div className={"text-[8px] font-mono " + subtle}>{String(selectedSceneEntity.parameters?.color ?? "#71849d").toUpperCase()}</div></div><label className={"text-[9px] " + subtle}>Alpha<input type="number" min="0" max="1" step="0.05" value={Number(selectedSceneEntity.parameters?.alpha ?? 1)} onChange={event => updateSelectedParameter("alpha", Math.max(0, Math.min(1, Number(event.target.value) || 0)))} className={"mt-1 w-14 rounded border px-1.5 py-1.5 text-[10px] " + input}/></label></div>
            </section>}
            {["work-surface","container-bin"].includes(selectedSceneEntity.asset) && <section className={"border-t pt-3 space-y-2 " + line}>
              <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Contact · MuJoCo</div>
              <label className={"block text-[9px] " + subtle}>Friction · sliding<input type="number" min="0" step="0.1" value={Number(selectedSceneEntity.parameters?.friction ?? 1.2)} onChange={event => updateSelectedParameter("friction", Math.max(0, Number(event.target.value) || 0))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>
              <div className="grid grid-cols-2 gap-2"><label className={"text-[9px] " + subtle}>Torsional<input type="number" min="0" step="0.05" value={Number(selectedSceneEntity.parameters?.torsionalFriction ?? 0.3)} onChange={event => updateSelectedParameter("torsionalFriction", Math.max(0, Number(event.target.value) || 0))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] " + input}/></label><label className={"text-[9px] " + subtle}>Rolling<input type="number" min="0" step="0.05" value={Number(selectedSceneEntity.parameters?.rollingFriction ?? 0.1)} onChange={event => updateSelectedParameter("rollingFriction", Math.max(0, Number(event.target.value) || 0))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] " + input}/></label></div>
              
            </section>}
            {["primitive-box","primitive-cylinder","primitive-sphere","drop-plate","object-population"].includes(selectedSceneEntity.asset) && (selectedSceneEntity.asset !== "object-population" || populationInspectorTab === "geometry") && <section className={"border-t pt-3 space-y-2 " + line}>
              <div className={"text-[9px] uppercase tracking-widest font-semibold " + subtle}>Physics · MuJoCo</div>
              {selectedSceneEntity.asset !== "object-population" && <label className="flex items-center justify-between text-[10px]"><span>Dynamic body</span><input type="checkbox" checked={selectedSceneEntity.parameters?.dynamic === true} onChange={event => updateSelectedParameter("dynamic", event.target.checked)} className="accent-indigo-500"/></label>}
              {(selectedSceneEntity.asset === "object-population" || selectedSceneEntity.parameters?.dynamic === true) && <label className={"block text-[9px] " + subtle}>Mass · kg<input type="number" min="0.001" step="0.01" value={Number(selectedSceneEntity.parameters?.mass ?? 0.1)} onChange={event => updateSelectedParameter("mass", Math.max(0.001, Number(event.target.value) || 0.001))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>}
              <label className={"block text-[9px] " + subtle}>Friction · sliding<input type="number" min="0" step="0.1" value={Number(selectedSceneEntity.parameters?.friction ?? 1.2)} onChange={event => updateSelectedParameter("friction", Math.max(0, Number(event.target.value) || 0))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>
              <label className={"block text-[9px] " + subtle}>Contact dimension<select value={String(selectedSceneEntity.parameters?.condim ?? 4)} onChange={event => updateSelectedParameter("condim", Number(event.target.value))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] " + input}><option value="1">1 · frictionless</option><option value="3">3 · elliptic</option><option value="4">4 · torsional</option><option value="6">6 · rolling</option></select></label>
            </section>}

            <div className={"text-[9px] leading-relaxed " + subtle}>Draft changes are applied to MuJoCo when you choose Apply scene.</div>
          </> : selectedObject ? <>
            <div><div className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere] font-semibold text-[12px] leading-snug">{selectedObject.name}</div><div className={"text-[9px] mt-1 " + subtle}>MuJoCo body {selectedObject.bodyId} · free joint</div></div>
            <div className="grid grid-cols-3 gap-2">{(["x","y","z"] as const).map(axis => <label key={axis} className={"text-[9px] uppercase " + subtle}>{axis}<input type="number" step="0.01" value={draftPosition[axis]} onChange={event => updateRuntimePosition(axis, event.currentTarget.valueAsNumber)} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>)}</div>
            <p className={"text-[9px] leading-relaxed " + subtle}>Position edits and gizmo moves are applied immediately to the live simulation. Pause physics to keep the body at the chosen position.</p>
          </> : <div className={"py-10 text-center text-[10px] " + subtle}>Select an entity in the hierarchy or add an asset to inspect its properties.</div>}
        </div>
      </aside>}
    </div>
    </div>
    </div>
  </div>;
}
