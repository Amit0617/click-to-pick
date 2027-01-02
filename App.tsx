/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

import { GoogleGenAI } from "@google/genai";
import { AlertCircle, Loader2, X } from "lucide-react";
import loadMujoco from "@mujoco/mujoco";
import mujocoWasmUrl from "@mujoco/mujoco/mujoco.wasm?url";
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { v4 as uuidv4 } from "uuid";
import { MujocoSim } from "./MujocoSim";
import { createDefaultWorkcellDefinition, DEFAULT_SCENE_COMPONENTS, DEFAULT_STACKING_VARIATION, type SceneComponentToggles, type SceneVariationProfile } from "./scene/DefaultWorkcell";
import type { SceneDefinition } from "./scene/SceneModel";
import type { SpreadRegion, KeepOutZone } from "./scene/VariationEngine";
import { RoboticsIDE } from "./components/RoboticsIDE";
import { DOCK_THEMES, type DockThemeName } from "./components/dockThemes";
import "./components/robotics-theme.css";
import { PRIMITIVE_ACTION_EXAMPLE_TREE } from "./behavior/defaultPickAndPlace";
import { TARGET_LOOP_TEMPLATE } from "./behavior/pickAndPlaceScenario";
import { TrialRunner, TrialResult } from "./testing/TrialRunner";
import { ClickToPickModal } from "./components/ClickToPickModal";
import { RobotSelector } from "./components/RobotSelector";
import { Toolbar } from "./components/Toolbar";
import { UnifiedSidebar } from "./components/UnifiedSidebar";
import { DetectedItem, DetectType, LogEntry, MujocoModule, PickTargetSelection } from "./types";

// Top surface height used by top-down visual targeting for the standard cubes.
// SequenceAnimator applies its existing 2 cm TCP lowering offset to this target.
const PICK_TARGET_Z = 0.04;

/**
 * Default prompt parts for different detection types.
 */
export const defaultPromptParts = {
  '2D bounding boxes': [
    'Detect',
    'items',
    ', with no more than 25 items. DO NOT detect items that only match the description partially. Output a json list where each entry contains the 2D bounding box in "box_2d" and a text label in "label".',
  ],
  'Points': [
    'Identify ',
    'items',
    ' in the scene and mark them with points. DO NOT mark items that only match the description partially. Follow the JSON format: [{"point": [y, x], "label": "label"}, ...]. The points are in [y, x] format normalized to 0-1000.',
  ],
};

interface LogOverlayProps {
  log: LogEntry;
}

/**
 * LogOverlay
 * Draws Gemini detection results (boxes/points) over an image.
 * Uses a normalized 1000x1000 coordinate system.
 */
export function LogOverlay({ log }: LogOverlayProps) {
  if (!log.result || !Array.isArray(log.result)) return null;
  
  const results = log.result as DetectedItem[];
  const shapes = results.map((item, idx) => {
    if (item.box_2d) {
      const [ymin, xmin, ymax, xmax] = item.box_2d;
      return (
        <rect 
          key={idx} x={xmin} y={ymin} width={xmax - xmin} height={ymax - ymin} 
          fill="rgba(79, 70, 229, 0.15)" stroke="#4f46e5" strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      );
    } else if (item.point) {
      const [y, x] = item.point;
      // Using vector-effect="non-scaling-stroke" ensures the circle border is visible even in small miniatures.
      // cx/cy are normalized 0-1000.
      return <circle key={idx} cx={x} cy={y} r="10" fill="#4f46e5" stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" />;
    }
    return null;
  });

  return (
    <svg 
      viewBox="0 0 1000 1000" 
      preserveAspectRatio="none" 
      className="absolute inset-0 pointer-events-none w-full h-full z-10"
    >
      {shapes}
    </svg>
  );
}

interface ClickToPickData {
  imageSrc: string;
  savedState: { position: THREE.Vector3; target: THREE.Vector3 };
  topPos: THREE.Vector3;
  target: THREE.Vector3;
  type: DetectType;
}

/**
 * Main Application Component
 */
export function App() {
  const containerRef = useRef<HTMLDivElement>(null); 
  const simRef = useRef<MujocoSim | null>(null);
  const workflowWasRunning = useRef(false);
  const trialRunnerRef = useRef(new TrialRunner());      
  const isMounted = useRef(true);                     
  const mujocoModuleRef = useRef<MujocoModule | null>(null);          

  const [isLoading, setIsLoading] = useState(true);
  const [loadingStatus, setLoadingStatus] = useState("Initializing Spatial Engine...");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mujocoReady, setMujocoReady] = useState(false);
  const [sceneContainerReady, setSceneContainerReady] = useState(false);
  const attachSceneContainer = useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    if (element) simRef.current?.renderSys.setContainer(element);
    setSceneContainerReady(Boolean(element));
  }, []); 
  
  const [isPaused, setIsPaused] = useState(false);
  // Initialize sidebar based on screen width (hidden on mobile by default)
  const [showSidebar, setShowSidebar] = useState(false); 
  const [dockThemeName, setDockThemeName] = useState<DockThemeName>(() => {
    try {
      const saved = window.localStorage.getItem("robotics-studio.dock-theme-selection");
      if (saved && saved in DOCK_THEMES) return saved as DockThemeName;
    } catch { /* storage unavailable */ }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "abyss" : "light";
  });
  const dockTheme = DOCK_THEMES[dockThemeName as keyof typeof DOCK_THEMES];
  const isDarkMode = dockTheme.colorScheme !== "light";

  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const syncSystemTheme = () => {
      try {
        if (window.localStorage.getItem("robotics-studio.dock-theme-selection")) return;
      } catch { /* storage unavailable */ }
      setDockThemeName(preference.matches ? "abyss" : "light");
    };
    preference.addEventListener("change", syncSystemTheme);
    return () => preference.removeEventListener("change", syncSystemTheme);
  }, []);

  const applyRendererTheme = useCallback(() => {
    const root = document.querySelector<HTMLElement>(".robotics-app-theme");
    if (!root || !simRef.current) return;
    const styles = window.getComputedStyle(root);
    const read = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
    const bg = read("--app-bg", isDarkMode ? "#020617" : "#f8fafc");
    const major = read("--app-border", isDarkMode ? "#1e293b" : "#cbd5e1");
    const minor = "#" + new THREE.Color(bg).lerp(new THREE.Color(major), 0.45).getHexString();
    simRef.current.renderSys.setTheme(bg, major, minor);
  }, [dockThemeName, isDarkMode]);

  useEffect(() => {
    applyRendererTheme();
  }, [applyRendererTheme, mujocoReady]);
  
  const [erLoading, setErLoading] = useState(false);
  const [clickToPickData, setClickToPickData] = useState<ClickToPickData | null>(null);
  const [logs, setLogs] = useState<Array<LogEntry>>([]);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [flash, setFlash] = useState(false); 
  const detectedTargets = useRef<Array<{pos: THREE.Vector3, markerId: number, selection: PickTargetSelection}>>([]);
  const workflowTargetResolver = useRef<{ resolve: (value: { targets: PickTargetSelection[]; markerIds: number[] }) => void; reject: (reason: Error) => void } | null>(null); 
  const [detectedCount, setDetectedCount] = useState(0); 
  
  const [isPickingUp, setIsPickingUp] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [trialProgress, setTrialProgress] = useState<{ completed: number; total: number } | null>(null);
  const [trialSummary, setTrialSummary] = useState<string | null>(null);
  const [trialStatus, setTrialStatus] = useState<string | null>(null);
  const [trialResults, setTrialResults] = useState<TrialResult[]>([]);
  const [executionSnapshot, setExecutionSnapshot] = useState<ReturnType<MujocoSim["getExecutionSnapshot"]> | null>(null);
  const [workflowDraft, setWorkflowDraft] = useState(() => {
    try {
      const saved = window.localStorage.getItem("robotics-studio.workflow");
      return !saved || saved === PRIMITIVE_ACTION_EXAMPLE_TREE ? TARGET_LOOP_TEMPLATE : saved;
    } catch {
      return TARGET_LOOP_TEMPLATE;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("robotics-studio.workflow", workflowDraft);
    } catch {
      // Browser storage may be unavailable in private or restricted contexts.
    }
  }, [workflowDraft]);
  const [workflowNotice, setWorkflowNotice] = useState<string | null>(null);
  const [workcellObjects, setWorkcellObjects] = useState<Array<{ bodyId: number; name: string; position: { x: number; y: number; z: number } }>>([]);
  const [sceneXml, setSceneXml] = useState("");
  const [composedSceneXml, setComposedSceneXml] = useState("");
  const [sceneNotice, setSceneNotice] = useState<string | null>(null);
  const [sceneVariationProfile, setSceneVariationProfile] = useState<SceneVariationProfile>(DEFAULT_STACKING_VARIATION);
  const [sceneComponents, setSceneComponents] = useState<SceneComponentToggles>({ ...DEFAULT_SCENE_COMPONENTS });
  const [sceneDefinition, setSceneDefinition] = useState<SceneDefinition>(() => createDefaultWorkcellDefinition(true, DEFAULT_STACKING_VARIATION, DEFAULT_SCENE_COMPONENTS));

  const [gizmoStats, setGizmoStats] = useState<{pos: string, rot: string} | null>(null);

  // Deriving activeLog directly from the latest logs state ensures UI reactivity
  const activeLog = expandedLogId ? logs.find((log: LogEntry) => log.id === expandedLogId) : null;

  useEffect(() => {
    isMounted.current = true;
    loadMujoco({
      locateFile: (path: string) => path.endsWith('.wasm') ? mujocoWasmUrl : path,
      printErr: (text: string) => { 
        if (text.includes("Aborted") && isMounted.current) {
            setLoadError((prev: string | null) => prev ? prev : "Simulation crashed. Reload page."); 
        }
      }
    }).then((inst: unknown) => { 
      if (isMounted.current) { 
        mujocoModuleRef.current = inst as MujocoModule; 
        setMujocoReady(true); 
      } 
    }).catch((err: Error) => { 
      if (isMounted.current) { 
        setLoadError(err.message || "Failed to init spatial simulation"); 
        setIsLoading(false); 
      } 
    });
    return () => { isMounted.current = false; simRef.current?.dispose(); };
  }, []);

  useEffect(() => {
      if (!mujocoReady || !sceneContainerReady || !containerRef.current || !mujocoModuleRef.current || simRef.current) return;
      setIsLoading(true); 
      setLoadError(null); 
      setIsPaused(false);
      
      simRef.current?.dispose();
      
      try {
          simRef.current = new MujocoSim(containerRef.current, mujocoModuleRef.current);
          simRef.current.setTargetAcquirer(async (provider) => {
            if (provider === "ground-truth") handleGroundTruth(true);
            else if (provider === "click-to-pick") {
              return await new Promise((resolve, reject) => {
                workflowTargetResolver.current = { resolve, reject };
                void handleClickToPick("Points", true).catch(error => { workflowTargetResolver.current = null; reject(error instanceof Error ? error : new Error(String(error))); });
              });
            } else if (provider === "gemini-flash-latest" || provider === "gemini-robotics-er-2-preview") {
              await handleErSend("cubes", "Points", 0.1, false, provider, true);
            } else throw new Error(`Unknown target provider: ${provider}`);
            const targets = detectedTargets.current.map(item => item.selection);
            const markerIds = detectedTargets.current.map(item => item.markerId);
            if (!targets.length) throw new Error("No targets were acquired");
            return { targets, markerIds };
          });
          applyRendererTheme();
          
          simRef.current.init("franka_panda_stack", "scene.xml", (msg) => {
             if (isMounted.current) setLoadingStatus(msg);
          }, undefined, sceneVariationProfile, sceneComponents, sceneDefinition)
             .then(() => {
                 if (isMounted.current) {
                     simRef.current?.setIkEnabled(false);
                     const initialCubes = simRef.current?.getGroundTruthCubePositions() ?? [];
                     setWorkcellObjects(initialCubes.map(cube => ({
                       bodyId: cube.bodyId, name: cube.name,
                       position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
                     })));
                     setSceneXml(simRef.current?.getSceneXml() ?? "");
                     setComposedSceneXml(simRef.current?.getComposedSceneXml() ?? "");
                     setIsLoading(false);
                 }
             })
             .catch(err => { 
                 if (isMounted.current) { 
                     setLoadError(err.message); 
                     setIsLoading(false); 
                 } 
             });
             
      } catch (err: unknown) { 
          if (isMounted.current) { setLoadError((err as Error).message); setIsLoading(false); } 
      }
  }, [mujocoReady, sceneContainerReady]);

  // Effect to move camera when sidebar toggles
  useEffect(() => {
    if (isLoading || !simRef.current || erLoading) return;
    
    // Standard view when sidebar is closed
    const standardPos = new THREE.Vector3(2.2, -1.2, 2.2);
    const standardTarget = new THREE.Vector3(0, 0, 0);
    
    // Offset view to shift robot left when sidebar is open
    const offsetPos = new THREE.Vector3(2.35, -0.7, 2.2);
    const offsetTarget = new THREE.Vector3(0.15, 0.4, 0.05);
    
    // Only offset camera on desktop/tablet (width >= 660px). On mobile, keep centered.
    if (showSidebar && window.innerWidth >= 660) {
      simRef.current.renderSys.moveCameraTo(offsetPos, offsetTarget, 1000);
    } else {
      simRef.current.renderSys.moveCameraTo(standardPos, standardTarget, 1000);
    }
  }, [showSidebar, isLoading, erLoading]);

  useEffect(() => {
      if (isLoading) return;
      let animId: number;
      let lastExecutionUpdate = 0;
      const uiLoop = () => {
          if (simRef.current) {
              const now = performance.now();
              if (now - lastExecutionUpdate >= 200) {
                  const snapshot = simRef.current.getExecutionSnapshot();
                  setExecutionSnapshot(snapshot);
                  if (snapshot.isRunning) workflowWasRunning.current = true;
                  else if (workflowWasRunning.current) {
                    workflowWasRunning.current = false;
                    setIsPickingUp(false);
                    setPlaybackSpeed(1);
                    simRef.current.setSpeedMultiplier(1);
                  }
                  lastExecutionUpdate = now;
              }
              const s = simRef.current.getGizmoStats();
              setGizmoStats(s ? { 
                  pos: `X: ${s.pos.x.toFixed(2)}, Y: ${s.pos.y.toFixed(2)}, Z: ${s.pos.z.toFixed(2)}`, 
                  rot: `X: ${s.rot.x.toFixed(2)}, Y: ${s.rot.y.toFixed(2)}, Z: ${s.rot.z.toFixed(2)}` 
              } : null);
          }
          animId = requestAnimationFrame(uiLoop);
      };
      uiLoop();
      return () => cancelAnimationFrame(animId);
  }, [isLoading]);

  const handleDockviewThemeChange = (theme: DockThemeName) => {
    try { window.localStorage.setItem("robotics-studio.dock-theme-selection", theme); }
    catch { /* storage unavailable; keep the choice for this session */ }
    setDockThemeName(theme);
  };

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
        if (simRef.current && !isLoading && !erLoading) {
            const markerPos = simRef.current.renderSys.checkMarkerClick(e.clientX, e.clientY);
            if (markerPos) {
                simRef.current.moveIkTargetTo(markerPos, 2000);
                simRef.current.setIkEnabled(true);
            }
        }
    };
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [isLoading, erLoading]);

  const handleErSend = async (prompt: string, type: DetectType, temperature: number, enableThinking: boolean, modelId: string, fromWorkflow = false) => {
      if (!simRef.current || erLoading || (isPickingUp && !fromWorkflow)) return;
      setErLoading(true);
      simRef.current.renderSys.clearErMarkers();
      detectedTargets.current = []; 
      setDetectedCount(0);
      if (!fromWorkflow) setIsPickingUp(false);
      setPlaybackSpeed(1);

      const savedState = simRef.current.renderSys.getCameraState();
      const topPos = new THREE.Vector3(0, -0.01, 2.0); 
      const target = new THREE.Vector3(0, 0, 0);
      await simRef.current.renderSys.moveCameraTo(topPos, target, 1500);
      await new Promise(r => setTimeout(r, 100)); 

      setFlash(true);
      setTimeout(() => setFlash(false), 100);
      
      // Dynamic Resizing: Limit max dimension to 640px while preserving aspect ratio.
      const canvas = simRef.current.renderSys.renderer.domElement;
      const width = canvas.width;
      const height = canvas.height;
      const scaleFactor = Math.min(640 / width, 640 / height);
      const snapshotWidth = Math.floor(width * scaleFactor);
      const snapshotHeight = Math.floor(height * scaleFactor);
      
      // Serialization: Convert to PNG.
      const imageBase64 = simRef.current.renderSys.getCanvasSnapshot(snapshotWidth, snapshotHeight, 'image/png');
      // Payload Preparation: Strip data URI prefix.
      const base64Data = imageBase64.replace('data:image/png;base64,', '');

      const parts = defaultPromptParts[type];
      const subject = prompt.trim() || parts[1];
      const textPrompt = `${parts[0]} ${subject}${parts[2]}`;
      
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const config: any = {
          temperature,
          responseMimeType: "application/json",
      };

      if (!enableThinking) {
          config.thinkingConfig = { thinkingBudget: 0 };
      }

      const requestLogData = {
          model: modelId,
          contents: {
              parts: [
                  { inlineData: { data: "<IMAGE>", mimeType: "image/png" } },
                  { text: textPrompt }
              ]
          },
          config: config
      };

      const logId = uuidv4();
      const newLog: LogEntry = {
          id: logId,
          timestamp: new Date(),
          imageSrc: imageBase64,
          prompt,
          fullPrompt: textPrompt,
          type,
          mode: 'gemini',
          status: 'targeted',
          result: null, 
          requestData: requestLogData
      };
      setLogs(prev => [newLog, ...prev]);

      await simRef.current.renderSys.moveCameraTo(savedState.position, savedState.target, 1500);

      try {
          const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
          const response = await ai.models.generateContent({
              model: modelId,
              contents: {
                  parts: [
                      { inlineData: { mimeType: 'image/png', data: base64Data } },
                      { text: textPrompt }
                  ]
              },
              // tslint:disable-next-line:no-any
              config: config
          });

          const text = response.text;
          if (!text) throw new Error("No response text returned.");

          let jsonText = text.replace(/```json|```/g, '').trim();
          const firstBracket = jsonText.indexOf('[');
          const lastBracket = jsonText.lastIndexOf(']');
          if (firstBracket !== -1 && lastBracket !== -1) {
              jsonText = jsonText.substring(firstBracket, lastBracket + 1);
          }

          let result;
          try { result = JSON.parse(jsonText); } catch (e) { result = []; }

          // Remove absolute duplicates
          if (Array.isArray(result)) {
              const seen = new Set();
              result = result.filter((item: unknown) => {
                  const serialized = JSON.stringify(item);
                  if (seen.has(serialized)) return false;
                  seen.add(serialized);
                  return true;
              });
          }

          setLogs(prev => prev.map(l => l.id === logId ? { ...l, status: 'targeted', result } : l));

          if (Array.isArray(result)) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              result.forEach((item: any) => {
                  let center2d: {x: number, y: number} | null = null;
                  if (item.box_2d) {
                      const [ymin, xmin, ymax, xmax] = item.box_2d; 
                      center2d = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 };
                  } else if (item.point) {
                      const [y, x] = item.point;
                      center2d = { x, y };
                  }

                  if (center2d) {
                      const projection = simRef.current?.renderSys.project2DTo3D(center2d.x, center2d.y, topPos, target);
                      if (projection) {
                          const markerId = Date.now() + Math.random();
                          simRef.current?.renderSys.addErMarker(projection.point, item.label, markerId);
                          detectedTargets.current.push({ pos: projection.point, markerId, selection: { source: "ai", modelId, position: { x: projection.point.x, y: projection.point.y, z: projection.point.z } } });
                      }
                  }
              });
              setDetectedCount(detectedTargets.current.length);
          }
      } catch (error: unknown) {
          console.error("Gemini API Error", error);
          const errorMsg = (error as Error).message || "Unknown error";
          setLogs(prev => prev.map(l => l.id === logId && l.result === null ? { ...l, status: 'failed', result: { error: errorMsg } } : l));
      } finally {
          setErLoading(false);
      }
  };

  const handleClickToPick = async (selectedType: DetectType = 'Points', fromWorkflow = false) => {
    if (!simRef.current || erLoading || (isPickingUp && !fromWorkflow)) throw new Error("Target selection is unavailable");
    setErLoading(true);
    simRef.current.renderSys.clearErMarkers();
    detectedTargets.current = [];
    setDetectedCount(0);
    if (!fromWorkflow) setIsPickingUp(false);
    setPlaybackSpeed(1);

    const savedState = simRef.current.renderSys.getCameraState();
    const topPos = new THREE.Vector3(0, -0.01, 2.0);
    const target = new THREE.Vector3(0, 0, 0);

    // Transition view to top-down
    await simRef.current.renderSys.moveCameraTo(topPos, target, 1500);
    await new Promise(r => setTimeout(r, 100));

    // Snapshot flash effect
    setFlash(true);
    setTimeout(() => setFlash(false), 100);

    // Take snapshot of current canvas
    const canvas = simRef.current.renderSys.renderer.domElement;
    const width = canvas.width;
    const height = canvas.height;
    const scaleFactor = Math.min(640 / width, 640 / height);
    const snapshotWidth = Math.floor(width * scaleFactor);
    const snapshotHeight = Math.floor(height * scaleFactor);

    const imageBase64 = simRef.current.renderSys.getCanvasSnapshot(snapshotWidth, snapshotHeight, 'image/png');

    setErLoading(false);
    setClickToPickData({
      imageSrc: imageBase64,
      savedState,
      topPos,
      target,
      type: selectedType
    });
  };

  const handleConfirmClickToPick = async (items: DetectedItem[], autoPickup = false) => {
    if (!simRef.current || !clickToPickData) return;
    const { imageSrc, savedState, topPos, target } = clickToPickData;
    setClickToPickData(null);
    setErLoading(true);

    // Restore camera to original position
    await simRef.current.renderSys.moveCameraTo(savedState.position, savedState.target, 1500);

    const logId = uuidv4();
    const validTargets: DetectedItem[] = [];

    // Process each item (supporting both points and bounding boxes)
    items.forEach((item, index) => {
      let center2d: { x: number; y: number } | null = null;
      if (item.box_2d) {
        const [ymin, xmin, ymax, xmax] = item.box_2d;
        center2d = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 };
      } else if (item.point) {
        const [y, x] = item.point;
        center2d = { x, y };
      }

      if (center2d) {
        const projection = simRef.current?.renderSys.project2DTo3D(center2d.x, center2d.y, topPos, target);
        if (projection) {
          const markerId = Date.now() + index + Math.random();
          const label = item.label || (items.length > 1 ? `Target ${index + 1}` : "Target");
          simRef.current?.renderSys.addErMarker(projection.point, label, markerId);
          detectedTargets.current.push({ pos: projection.point, markerId, selection: { source: "click", position: { x: projection.point.x, y: projection.point.y, z: projection.point.z } } });
          validTargets.push(item);
        }
      }
    });

    setDetectedCount(detectedTargets.current.length);

    const isBox = items.some(i => i.box_2d);
    // Record entry in picked items history
    const newLog: LogEntry = {
      id: logId,
      timestamp: new Date(),
      imageSrc,
      prompt: isBox ? `Visual Box Selection (${items.length})` : `Direct Point Selection (${items.length})`,
      fullPrompt: `Direct Visual Click to Pick: ${JSON.stringify(items)}`,
      type: isBox ? "2D bounding boxes" : "Points",
      mode: "click-to-pick",
      status: "targeted",
      result: validTargets.length > 0 ? validTargets : [{ error: "No 3D object at clicked coordinates" }],
      requestData: {
        model: "Click to Pick",
        items
      }
    };
    setLogs(prev => [newLog, ...prev]);
    setErLoading(false);
    if (workflowTargetResolver.current) {
      const pending = workflowTargetResolver.current; workflowTargetResolver.current = null;
      if (detectedTargets.current.length) pending.resolve({ targets: detectedTargets.current.map(item => item.selection), markerIds: detectedTargets.current.map(item => item.markerId) });
      else pending.reject(new Error("Click-to-Pick did not produce any valid targets"));
    }
    if (autoPickup && detectedTargets.current.length > 0) {
      handlePickup();
    }
  };

  /**
   * Ground-truth mode bypasses visual selection and AI inference entirely.
   * Cube origins come directly from MuJoCo's live world-space body positions.
   */
  const handleGroundTruth = (fromWorkflow = false) => {
    if (!simRef.current || erLoading || (isPickingUp && !fromWorkflow)) return;

    setErLoading(true);
    simRef.current.renderSys.clearErMarkers();
    detectedTargets.current = [];
    setDetectedCount(0);
    if (!fromWorkflow) setIsPickingUp(false);
    setPlaybackSpeed(1);

    const cubes = simRef.current.getGroundTruthCubePositions();
    setWorkcellObjects(cubes.map(cube => ({
      bodyId: cube.bodyId,
      name: cube.name,
      position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
    })));
    const imageSrc = simRef.current.renderSys.getCanvasSnapshot(
      640,
      640,
      "image/png",
    );

    // Match the visual-target contract: MuJoCo supplies authoritative X/Y,
    // while Z is the shared cube-top picking plane (not the body's center Z).
    // The downstream SequenceAnimator still applies its normal 2 cm TCP offset.
    const targets = cubes.map(({ bodyId, name, position }, index) => {
      const targetPosition = new THREE.Vector3(
        position.x,
        position.y,
        PICK_TARGET_Z,
      );
      return {
        bodyId,
        name: name || `Cube ${index + 1}`,
        bodyPosition: position,
        targetPosition,
      };
    });
    const items = targets.map(({ name, bodyPosition, targetPosition }) => ({
      label: name,
      position: [targetPosition.x, targetPosition.y, targetPosition.z],
      bodyPosition: [bodyPosition.x, bodyPosition.y, bodyPosition.z],
    }));

    targets.forEach(({ bodyId, name, targetPosition }, index) => {
      const markerId = Date.now() + index + Math.random();
      simRef.current?.renderSys.addErMarker(targetPosition, name, markerId);
      detectedTargets.current.push({
        pos: targetPosition,
        markerId,
        selection: {
          source: "ground-truth",
          bodyId,
          position: { x: targetPosition.x, y: targetPosition.y, z: targetPosition.z },
        },
      });
    });

    setDetectedCount(detectedTargets.current.length);
    setLogs((prev) => [{
      id: uuidv4(),
      timestamp: new Date(),
      imageSrc,
      prompt: `Ground Truth (${cubes.length} cubes)`,
      fullPrompt: `MuJoCo ground-truth cube positions: ${JSON.stringify(items)}`,
      type: "Ground Truth",
      mode: "ground-truth",
      status: "targeted",
      result: items,
      requestData: {
        model: "MuJoCo Ground Truth",
        coordinateFrame: "world",
        units: "meters",
        items,
      },
    }, ...prev]);
    setErLoading(false);
  };

  const handleCancelClickToPick = async () => {
    if (!simRef.current || !clickToPickData) {
      setClickToPickData(null);
      return;
    }
    const { savedState } = clickToPickData;
    setClickToPickData(null);
    if (workflowTargetResolver.current) { workflowTargetResolver.current.reject(new Error("Target selection cancelled")); workflowTargetResolver.current = null; }
    await simRef.current.renderSys.moveCameraTo(savedState.position, savedState.target, 1500);
  };

  const handlePickup = () => {
    if (simRef.current) {
        // If already picking up, this button acts as a speed toggle
        if (isPickingUp) {
            let nextSpeed = 1;
            if (playbackSpeed === 1) nextSpeed = 2;
            else if (playbackSpeed === 2) nextSpeed = 5;
            else if (playbackSpeed === 5) nextSpeed = 10;
            else if (playbackSpeed === 10) nextSpeed = 20;
            else if (playbackSpeed === 20) nextSpeed = 2; // Cycle back to 2x for continuous fast forward feeling
            
            setPlaybackSpeed(nextSpeed);
            simRef.current.setSpeedMultiplier(nextSpeed);
            return;
        }

        // Otherwise start the pickup sequence
        if (detectedTargets.current.length > 0) {
            setIsPickingUp(true);
            setPlaybackSpeed(1);
            const targets = detectedTargets.current.map(t => t.selection);
            const markerIds = detectedTargets.current.map(t => t.markerId);
            
            simRef.current.pickupItems(targets, markerIds, () => {
                // On Finished
                setIsPickingUp(false);
                setPlaybackSpeed(1);
                setDetectedCount(0); // Deactivates the button
                detectedTargets.current = [];
                simRef.current?.setSpeedMultiplier(1);

                // Mark recent targeted entry in Picked Items History as 'picked'
                setLogs(prev => {
                  const targetedIdx = prev.findIndex(l => l.status === 'targeted' || (!l.status && Array.isArray(l.result) && (l.result as unknown[]).length > 0));
                  if (targetedIdx !== -1) {
                    const updated = [...prev];
                    updated[targetedIdx] = {
                      ...updated[targetedIdx],
                      status: 'picked',
                      pickedAt: new Date()
                    };
                    return updated;
                  }
                  return prev;
                });
            }, (reason) => {
                // Keep the detected targets available so the user can retry.
                setIsPickingUp(false);
                setPlaybackSpeed(1);
                simRef.current?.setSpeedMultiplier(1);
                console.error("[PickAndPlace] Execution failed:", reason);
                setLogs(prev => {
                  const targetedIdx = prev.findIndex(l => l.status === 'targeted' || (!l.status && Array.isArray(l.result) && (l.result as unknown[]).length > 0));
                  if (targetedIdx === -1) return prev;
                  const updated = [...prev];
                  updated[targetedIdx] = {
                    ...updated[targetedIdx],
                    status: 'failed'
                  };
                  return updated;
                });
            });
        }
    }
  };

  const handleRunTrials = async () => {
    const runner = trialRunnerRef.current;
    const sim = simRef.current;
    if (runner.isRunning) {
      runner.cancel();
      sim?.stopBehaviorTree();
      return;
    }
    if (!sim || erLoading || isPickingUp) return;

    // Trials must advance simulation time; resume automatically if paused.
    if (isPaused) {
      sim.togglePause();
      setIsPaused(false);
    }
    setTrialSummary(null);
    setTrialResults([]);
    setTrialStatus("Preparing trial batch…");
    setTrialProgress({ completed: 0, total: 5 });
    setIsPickingUp(true);
    setDetectedCount(0);
    detectedTargets.current = [];

    const executeTrial = async (trial: number): Promise<{ success: boolean; durationMs: number; error?: string }> => {
      setTrialStatus(`Trial ${trial}/5: resetting simulation…`);
      sim.reset();
      // reset() calls mj_forward; allow the rendered scene to catch up before inspection.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      setTrialStatus(`Trial ${trial}/5: reading MuJoCo object positions…`);
      const cubes = sim.getGroundTruthCubePositions();
      if (cubes.length === 0) {
        const diagnostics = sim.getGroundTruthCubeDiagnostics();
        const error = `Ground-truth lookup returned 0 cubes (model loaded: ${diagnostics.modelLoaded}, bodies: ${diagnostics.bodyCount}). Expected body names beginning with 'cube'.`;
        console.warn("[TrialRunner] Ground-truth lookup found no cubes", {
          trial,
          ...diagnostics,
        });
        return { success: false, durationMs: 0, error };
      }
      const positionSummary = cubes.map(({ name, bodyId, position }) => ({
        name, bodyId,
        x: Number(position.x.toFixed(3)),
        y: Number(position.y.toFixed(3)),
        z: Number(position.z.toFixed(3)),
      }));
      console.info(`[TrialRunner] Trial ${trial}: found ${cubes.length} objects`, positionSummary);
      setTrialStatus(`Trial ${trial}/5: found ${cubes.length} objects; building pick targets…`);
      const targets: PickTargetSelection[] = cubes.map(({ bodyId, position }) => ({
        source: "ground-truth",
        bodyId,
        position: { x: position.x, y: position.y, z: PICK_TARGET_Z },
      }));
      setTrialStatus(`Trial ${trial}/5: executing pick-and-place for ${targets.length} objects…`);
      const startedAt = performance.now();
      return new Promise((resolve) => {
        sim.pickupItems(
          targets,
          targets.map(() => -1),
          () => resolve({ success: true, durationMs: performance.now() - startedAt }),
          (error) => resolve({ success: false, durationMs: performance.now() - startedAt, error }),
        );
      });
    };

    try {
      const results = await runner.run(5, executeTrial, (completed) => {
        setTrialProgress({ completed, total: 5 });
      });
      setTrialResults(results);
      const successes = results.filter((result) => result.success).length;
      const failures = results.length - successes;
      const firstFailure = results.find((result) => !result.success)?.error;
      setTrialSummary(`Ground-truth trials: ${successes}/${results.length} passed, ${failures} failed${firstFailure ? ` — ${firstFailure}` : ""}`);
      setTrialStatus(failures > 0 ? "Batch finished with failures" : "Batch completed successfully");
      console.table(results);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setTrialSummary(`Trial batch stopped: ${message}`);
    } finally {
      setIsPickingUp(false);
      setTrialProgress(null);
      sim.setSpeedMultiplier(1);
    }
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    simRef.current?.setSpeedMultiplier(speed);
  };

  const handleReset = () => {
    if (trialRunnerRef.current.isRunning) {
      trialRunnerRef.current.cancel();
      simRef.current?.stopBehaviorTree();
    }
    simRef.current?.reset();
    setLogs([]);
    setTrialResults([]);
    setDetectedCount(0);
    setIsPickingUp(false);
    setPlaybackSpeed(1);
    simRef.current?.setSpeedMultiplier(1);
    detectedTargets.current = [];
    setWorkcellObjects([]);
  };

  const resolveWorkflowDefinition = (definition: string): string => {
    let resolved = definition.replace("{{TARGET_COUNT}}", "25");
    if (resolved.includes("AcquireTargets") && !resolved.includes("EndTargetLoop")) {
      resolved = resolved.replace(/(\n\s*sequence\s*\{\s*\n\s*action \[MoveToHome)/, "\n    action [EndTargetLoop]$1");
    }
    // Repeat/Retry counts are discrete iteration limits, never durations.
    resolved = resolved.replace(/\b(repeat|retry)\s+\[\s*(-?\d+(?:\.\d+)?)\s*\]/g,
      (_match, kind, rawCount) => `${kind} [${Math.max(1, Math.round(Number(rawCount)))}]`);
    return resolved;
  };

  const handleLoadWorkflow = (definition: string) => {
    if (!simRef.current) return;
    const loaded = simRef.current.loadBehaviorTree(definition);
    setWorkflowNotice(loaded ? "Workflow validated and loaded." : simRef.current.getExecutionSnapshot().error ?? "Workflow could not be loaded.");
  };

  const handleRunWorkflow = (definition: string) => {
    if (!simRef.current || isPickingUp || erLoading) return;
    const resolved = resolveWorkflowDefinition(definition);
    if (isPaused) { simRef.current.togglePause(); setIsPaused(false); }
    const loaded = simRef.current.loadBehaviorTree(resolved);
    if (!loaded) { setWorkflowNotice(simRef.current.getExecutionSnapshot().error ?? "Workflow validation failed."); return; }
    workflowWasRunning.current = false; setIsPickingUp(true);
    const started = simRef.current.startBehaviorTree();
    setWorkflowNotice(started ? "Workflow deployed." : simRef.current.getExecutionSnapshot().error ?? "Workflow failed to start.");
    if (!started) setIsPickingUp(false);
  };

  const handleStopWorkflow = () => {
    simRef.current?.stopBehaviorTree();
    workflowWasRunning.current = false;
    setIsPickingUp(false);
    setWorkflowNotice("Workflow stopped.");
  };

  const handleRefreshWorkcell = () => {
    const cubes = simRef.current?.getGroundTruthCubePositions() ?? [];
    setWorkcellObjects(cubes.map(cube => ({
      bodyId: cube.bodyId,
      name: cube.name,
      position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
    })));
  };

  const handleSelectSceneObject = (bodyId: number | null) => {
    const sim = simRef.current;
    if (!sim) return;
    if (bodyId === null) {
      sim.renderSys.detachObjectTransform();
      return;
    }
    sim.renderSys.selectBodyForTransform(bodyId, position => {
      if (sim.setCubePosition(bodyId, { x: position.x, y: position.y, z: position.z })) {
        handleRefreshWorkcell();
      }
    });
  };

  const handleSelectSceneEntity = (
    position: { x: number; y: number; z: number },
    size: { x: number; y: number; z: number },
    onChange: (position: { x: number; y: number; z: number }) => void,
    showBounds = true,
    boundsOffset = { x: 0, y: 0, z: 0 },
  ) => {
    simRef.current?.renderSys.selectSceneEntityForTransform(position, size, next => {
      onChange({ x: next.x, y: next.y, z: next.z });
    }, showBounds, boundsOffset);
  };

  const handleUpdateSceneEntityTransform = (position: { x: number; y: number; z: number }) => {
    simRef.current?.renderSys.updateSceneEntityTransform(position);
  };

  const handleUpdatePopulationPreview = (
    region: SpreadRegion | null,
    exclusions: readonly KeepOutZone[] = [],
    target: "region" | "keep-out" | "none" = "region",
    mode: "translate" | "scale" = "translate",
    onChange?: (value: { center: [number, number]; scale: [number, number] }) => void,
    height = 0,
    targetIndex = 0,
    onSelect?: (target: "region" | "keep-out" | null, index: number) => void,
  ) => {
    simRef.current?.renderSys.setPopulationPlacementPreview(region, exclusions, target, mode, onChange, height, targetIndex, onSelect);
  };

  const handleMoveSceneObject = (bodyId: number, position: { x: number; y: number; z: number }): boolean => {
    const applied = simRef.current?.setCubePosition(bodyId, position) ?? false;
    if (!applied) {
      setWorkflowNotice("This scene object cannot be repositioned through the current live-scene adapter.");
      return false;
    }
    handleRefreshWorkcell();
    return true;
  };

  const handleReloadScene = async (editedXml: string) => {
    const sim = simRef.current;
    if (!sim) return;
    try {
      setSceneNotice("Validating and compiling edited MJCF…");
      await sim.applySceneXml(editedXml, setSceneNotice, sceneVariationProfile, sceneComponents, sceneDefinition);
      if (!isMounted.current) return;
      setSceneXml(sim.getSceneXml() ?? editedXml);
      setComposedSceneXml(sim.getComposedSceneXml() ?? "");
      const cubes = sim.getGroundTruthCubePositions();
      setWorkcellObjects(cubes.map(cube => ({
        bodyId: cube.bodyId, name: cube.name,
        position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
      })));
      setSceneNotice("Scene applied successfully.");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSceneNotice(`Apply failed — active simulation retained. ${message}`);
    }
  };

  const handleApplySceneComposition = async (
    profile: SceneVariationProfile,
    components: SceneComponentToggles,
    definition: SceneDefinition,
    authoredXml?: string,
  ): Promise<boolean> => {
    const sim = simRef.current;
    if (!sim) return false;
    try {
      setSceneNotice("Generating scene variation and compiling MJCF…");
      await sim.applySceneXml((authoredXml ?? sceneXml) || sim.getSceneXml() || "", setSceneNotice, profile, components, definition);
      if (!isMounted.current) return false;
      setSceneVariationProfile(profile);
      setSceneComponents({ ...components });
      setSceneDefinition(definition);
      setSceneXml(sim.getSceneXml() ?? authoredXml ?? "");
      setComposedSceneXml(sim.getComposedSceneXml() ?? "");
      const cubes = sim.getGroundTruthCubePositions();
      setWorkcellObjects(cubes.map(cube => ({
        bodyId: cube.bodyId, name: cube.name,
        position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
      })));
      setSceneNotice("Scene composition applied.");
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSceneNotice(`Composition failed — active simulation retained. ${message}`);
      return false;
    }
  };

  const handleExportWorkcell = () => {
    const cubes = simRef.current?.getGroundTruthCubePositions() ?? [];
    const snapshot = cubes.map(cube => ({
      bodyId: cube.bodyId,
      name: cube.name,
      position: { x: cube.position.x, y: cube.position.y, z: cube.position.z },
    }));
    setWorkcellObjects(snapshot);
    const payload = {
      frame: "world",
      units: "meters",
      exportedAt: new Date().toISOString(),
      objects: snapshot,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "workcell-snapshot.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleExportTrials = () => {
    if (trialResults.length === 0) return;
    const escapeCsv = (value: string) => '"' + value.replace(/"/g, '""') + '"';
    const rows = [
      ["trial", "success", "duration_ms", "error"],
      ...trialResults.map(result => [
        String(result.trial),
        String(result.success),
        result.durationMs.toFixed(1),
        result.error ?? "",
      ]),
    ];
    const csv = rows.map(row => row.map(escapeCsv).join(",")).join("\\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "robotics-trials-" + new Date().toISOString().replace(/[:.]/g, "-") + ".csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={`robotics-app-theme ${dockTheme.className} w-full h-full relative overflow-hidden font-sans transition-colors duration-300`} style={{ colorScheme: dockTheme.colorScheme ?? "dark" }}>
      {/* Robot Info Overlay */}
      {!loadError && <RobotSelector gizmoStats={gizmoStats} isDarkMode={isDarkMode} />}
      
      {/* Loading indicator stays at the robot's viewport anchor; the scene is revealed in place when ready. */}
      {isLoading && (
        <div className="absolute inset-0 z-50 pointer-events-none">
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-3">
            <div className="robotics-surface w-11 h-11 rounded-full flex items-center justify-center border shadow-lg backdrop-blur">
              <Loader2 className="w-5 h-5 text-indigo-500 animate-spin" />
            </div>
            <div className="robotics-surface rounded-md px-3 py-1.5 text-[11px] font-medium shadow backdrop-blur border">
              {loadingStatus}
            </div>
          </div>
        </div>
      )}

      {/* Flash Effect */}
      {flash && <div className="absolute inset-0 bg-white z-[60] pointer-events-none opacity-50" />}
      
      {/* Error State */}
      {loadError && (
          <div className="robotics-modal-stage absolute inset-0 flex flex-col items-center justify-center backdrop-blur-xl z-50">
              <div className="robotics-modal p-10 rounded-[2.5rem] border max-w-md text-center shadow-2xl">
                  <div className="w-16 h-16 bg-rose-500/15 text-rose-500 rounded-full flex items-center justify-center mx-auto mb-6">
                    <AlertCircle className="w-8 h-8" />
                  </div>
                  <h3 className="text-2xl font-bold mb-2">Simulation Halted</h3>
                  <p className="robotics-muted mb-8 leading-relaxed">{loadError}</p>
                  <button 
                    onClick={() => window.location.reload()} 
                    className="w-full py-4 bg-indigo-600 text-white rounded-2xl font-bold hover:bg-indigo-500 transition-all shadow-xl active:scale-95"
                  >
                    Restart System
                  </button>
              </div>
          </div>
      )}
      
      {/* Main UI Controls */}
      {!loadError && (
        <>
          <RoboticsIDE
            isDarkMode={isDarkMode}
            themeName={dockThemeName}
            onThemeChange={handleDockviewThemeChange}
            sceneContainerRef={attachSceneContainer}
            isPaused={isPaused}
            speedMultiplier={playbackSpeed}
            onSpeedChange={handleSpeedChange}
            onTogglePause={() => {
              if (trialRunnerRef.current.isRunning) return;
              setIsPaused(simRef.current?.togglePause() ?? false);
            }}
            onReset={handleReset}
            onOpenTargeting={() => setShowSidebar(true)}
            onRefreshObjects={handleRefreshWorkcell}
            onExportWorkcell={handleExportWorkcell}
            onMoveSceneObject={handleMoveSceneObject}
            sceneXml={sceneXml}
            composedSceneXml={composedSceneXml}
            onReloadScene={handleReloadScene}
            sceneNotice={sceneNotice}
            sceneVariationProfile={sceneVariationProfile}
            sceneDefinition={sceneDefinition}
            sceneComponents={sceneComponents}
            onApplySceneComposition={handleApplySceneComposition}
            objects={workcellObjects}
            onSelectSceneObject={handleSelectSceneObject}
            onSelectSceneEntity={handleSelectSceneEntity}
            onUpdateSceneEntityTransform={handleUpdateSceneEntityTransform}
            onUpdatePopulationPreview={handleUpdatePopulationPreview}
            workflowRunning={executionSnapshot?.isRunning ?? false}
            targetCount={detectedCount}
            workflowDraft={workflowDraft}
            workflowNotice={workflowNotice}
            onWorkflowDraftChange={setWorkflowDraft}
            onLoadWorkflow={handleLoadWorkflow}
            onRunWorkflow={handleRunWorkflow}
            onStopWorkflow={handleStopWorkflow}
            executionEvents={executionSnapshot?.events ?? []}
            executionError={executionSnapshot?.error ?? workflowNotice}
            onRunTrials={handleRunTrials}
            trialStatus={trialStatus}
            trialSummary={trialSummary}
            trialResults={trialResults}
            onExportTrials={handleExportTrials}
            isRunningTrials={trialRunnerRef.current.isRunning}
          />
          
          {!isLoading && <>
          <UnifiedSidebar 
            isOpen={showSidebar}
            onClose={() => setShowSidebar(false)}
            onSend={handleErSend}
            onPickup={handlePickup}
            onClickToPick={handleClickToPick}
            onGroundTruth={handleGroundTruth}
            isLoading={erLoading}
            hasDetectedItems={detectedCount > 0}
            logs={logs}
            onOpenLog={(log) => setExpandedLogId(log.id)}
            isDarkMode={isDarkMode}
            isPickingUp={isPickingUp}
            playbackSpeed={playbackSpeed}
            executionSnapshot={executionSnapshot}
          />

          {/* Click to Pick Interactive Snapshot Modal */}
          {clickToPickData && (
            <ClickToPickModal
              imageSrc={clickToPickData.imageSrc}
              initialType={clickToPickData.type}
              isDarkMode={isDarkMode}
              onConfirm={handleConfirmClickToPick}
              onCancel={handleCancelClickToPick}
            />
          )}

          {/* Expanded View Modal - Overlay everything */}
          {activeLog && (
            <div
              className="robotics-modal-stage fixed inset-0 z-[100] flex items-center justify-center min-[660px]:p-10 backdrop-blur-xl animate-in fade-in"
              onClick={() => setExpandedLogId(null)}
            >
              <div
                className="robotics-modal glass-panel overflow-hidden flex flex-col shadow-2xl transition-colors fixed top-4 bottom-4 left-4 right-4 rounded-[2.5rem] min-[660px]:relative min-[660px]:inset-auto min-[660px]:w-full min-[660px]:max-w-4xl min-[660px]:max-h-[85vh] border"
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="robotics-toolbar p-6 border-b flex justify-between items-center shrink-0"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-xl font-bold">
                        {activeLog.mode === "click-to-pick"
                          ? "Direct Visual Pick"
                          : activeLog.mode === "ground-truth"
                            ? "Ground Truth (MuJoCo)"
                            : "Embodied Reasoning (AI)"}
                      </h3>
                      {activeLog.status === "picked" ? (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 border border-emerald-500/20 uppercase tracking-tight">
                          Picked
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 border border-indigo-500/20 uppercase tracking-tight">
                          Targeted
                        </span>
                      )}
                    </div>
                    <p
                      className="robotics-muted text-xs font-medium"
                    >
                      {activeLog.timestamp.toLocaleString()}{" "}
                      {activeLog.pickedAt
                        ? `• Picked at ${activeLog.pickedAt.toLocaleTimeString()}`
                        : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => setExpandedLogId(null)}
                    className="robotics-control w-10 h-10 flex items-center justify-center rounded-full shadow-sm border transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex-1 flex max-[659px]:flex-col max-[659px]:overflow-y-auto custom-scrollbar min-[660px]:flex-row min-[660px]:overflow-hidden">
                  <div
                    className="robotics-modal-stage flex items-center justify-center border-b min-[660px]:border-b-0 min-[660px]:border-r min-[660px]:flex-1 min-[660px]:p-6 min-[660px]:overflow-hidden max-[659px]:shrink-0 max-[659px]:p-6"
                  >
                    <div
                      className="robotics-surface relative rounded-2xl overflow-hidden shadow-lg border-2 flex items-center justify-center min-[660px]:w-auto min-[660px]:h-auto min-[660px]:max-w-full min-[660px]:max-h-full max-[659px]:w-full max-[659px]:h-auto"
                    >
                      <img
                        src={activeLog.imageSrc}
                        className={`block w-full h-auto min-[660px]:max-w-full min-[660px]:max-h-full`}
                        alt="Detailed log"
                      />
                      <LogOverlay log={activeLog} />
                    </div>
                  </div>
                  <div
                    className="robotics-modal-side min-[660px]:w-[320px] p-6 flex flex-col gap-5 min-[660px]:overflow-y-auto min-[660px]:custom-scrollbar"
                  >
                    <div className="space-y-1">
                      <h4 className="robotics-muted text-[9px] font-bold uppercase tracking-widest">
                        Target Selection
                      </h4>
                      <p className="text-sm font-bold leading-tight">
                        {activeLog.prompt}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <h4 className="robotics-muted text-[9px] font-bold uppercase tracking-widest">
                        Metadata / Instructions
                      </h4>
                      <p
                        className="robotics-code-block text-[10px] font-mono p-3 rounded-xl leading-relaxed border whitespace-pre-wrap"
                      >
                        {activeLog.fullPrompt}
                      </p>
                    </div>
                    <div className="space-y-3 flex flex-col min-[660px]:flex-1 min-[660px]:min-h-0">
                      <h4 className="robotics-muted text-[9px] font-bold uppercase tracking-widest">
                        Spatial Target Coordinates
                      </h4>
                      <div
                        className="robotics-coordinate-block p-3 rounded-xl font-mono text-[10px] border overflow-y-auto shadow-inner min-[660px]:flex-1 max-[659px]:h-96"
                      >
                        {activeLog.result === null ? (
                          <div className="h-full flex flex-col items-center justify-center gap-3 text-indigo-400 animate-pulse">
                            <Loader2 className="w-6 h-6 animate-spin" />
                            <span className="font-sans font-bold text-[8px] uppercase tracking-widest">
                              Processing...
                            </span>
                          </div>
                        ) : (
                          <pre className="whitespace-pre-wrap break-all leading-relaxed">
                            {JSON.stringify(activeLog.result, null, 2)}
                          </pre>
                        )}
                      </div>
                    </div>
                    <div className="min-[660px]:hidden h-8 shrink-0" />
                  </div>
                </div>
              </div>
            </div>
          )}
          </>}
        </>
      )}
    </div>
  );
}