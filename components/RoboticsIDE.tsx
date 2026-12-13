import { Bot, FlaskConical, Layers3, RotateCcw, Play, Settings2, Terminal, Workflow, Box, ChevronRight, FileCode2, Download, Upload } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { DockviewReadyEvent } from "dockview-react";
import type { ExecutionEvent } from "../MujocoSim";
import type { TrialResult } from "../testing/TrialRunner";
import { DOCK_THEMES, IDEWorkbench, type DockThemeName } from "./IDEWorkbench";

export type WorkspaceTab = "scene" | "robot" | "workflow" | "experiments";
interface WorkspaceObject { bodyId: number; name: string; position: { x: number; y: number; z: number } }
interface SavedWorkflowSkill { id: string; name: string; definition: string; updatedAt: string }
interface RoboticsIDEProps {
  isDarkMode: boolean; onThemeChange: (dark: boolean) => void;
  sceneContainerRef: (element: HTMLDivElement | null) => void;
  isPaused: boolean; speedMultiplier: number; onSpeedChange: (speed: number) => void; onTogglePause: () => void; onReset: () => void;
  onOpenTargeting: () => void; onRefreshObjects: () => void; onExportWorkcell: () => void;
  onMoveSceneObject: (bodyId: number, position: { x: number; y: number; z: number }) => void; objects: WorkspaceObject[];
  sceneXml: string; onReloadScene: (xml: string) => void;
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
  const [dockThemeName, setDockThemeName] = useState<DockThemeName>(() => {
    try {
      const saved = window.localStorage.getItem("robotics-studio.dock-theme");
      if (saved && saved in DOCK_THEMES) return saved as DockThemeName;
    } catch { /* storage unavailable */ }
    return p.isDarkMode ? "abyss" : "light";
  });
  const dockTheme = DOCK_THEMES[dockThemeName];
  const [panelWidth, setPanelWidth] = useState(360);
  const [selectedBody, setSelectedBody] = useState<number | null>(null);
  const [draftPosition, setDraftPosition] = useState({ x: 0, y: 0, z: 0 });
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
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.dock-theme", dockThemeName); }
    catch { /* storage unavailable */ }
  }, [dockThemeName]);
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
  const openDocument = (id: "scene" | "console" | "workflow" | "mjcf") => {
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
    api.onDidLayoutChange(() => {
      try { window.localStorage.setItem("robotics-studio.dock-layout.v3", JSON.stringify(api.toJSON())); }
      catch { /* storage unavailable */ }
    });
  };
  const selectedObject = p.objects.find(o => o.bodyId === selectedBody) ?? null;
  useEffect(() => {
    if (selectedObject) setDraftPosition({ ...selectedObject.position });
    else if (p.objects.length) setSelectedBody(p.objects[0].bodyId);
  }, [selectedObject?.bodyId, selectedObject?.position.x, selectedObject?.position.y, selectedObject?.position.z, p.objects.length]);
  const dark = p.isDarkMode;
  const shell = dark ? "bg-[#111318] text-slate-100 border-white/10" : "bg-[#f8fafc] text-slate-800 border-slate-200";
  const panel = dark ? "bg-[#171a21] border-white/10" : "bg-white border-slate-200";
  const subtle = dark ? "text-slate-400" : "text-slate-500";
  const input = dark ? "bg-[#0d1016] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  const line = dark ? "border-white/10" : "border-slate-200";
  const startPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const move = (next: PointerEvent) => setPanelWidth(Math.max(260, Math.min(720, startWidth + next.clientX - startX)));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const applyTransform = () => { if (selectedObject) p.onMoveSceneObject(selectedObject.bodyId, draftPosition); };
  const downloadJson = () => {
    const payload = { frame: "world", units: "meters", savedAt: new Date().toISOString(), objects: p.objects };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "scene-layout.json"; a.click(); URL.revokeObjectURL(url);
  };
  return <div className="absolute inset-0 z-30 pointer-events-none select-none">
    <header className={"pointer-events-auto absolute top-0 left-0 right-0 h-12 border-b flex items-center justify-between px-4 shadow-sm " + shell}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-7 h-7 rounded-md bg-indigo-600 text-white flex items-center justify-center"><Bot size={16}/></div>
        <div className="leading-tight"><div className="text-[11px] font-bold tracking-wide">CLICK-TO-PICK <span className="font-normal opacity-50">/ ROBOTICS IDE</span></div><div className={"text-[9px] " + subtle}>Untitled workspace · Local simulation</div></div>
        <span className={"hidden lg:flex items-center gap-1.5 ml-3 text-[10px] " + subtle}><span className={"w-1.5 h-1.5 rounded-full " + (p.workflowRunning ? "bg-amber-400 animate-pulse" : "bg-emerald-500")}/>{p.workflowRunning ? "Executing" : "Simulation ready"}</span>
      </div>
      <div className="flex items-center gap-1.5">
        
        <select aria-label="Simulation speed" value={p.speedMultiplier} onChange={e => p.onSpeedChange(Number(e.target.value))} className={"rounded-md border px-2 py-1.5 text-[10px] " + input}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={20}>20×</option></select>
        <button onClick={p.onTogglePause} className={"rounded-md border px-2.5 py-1.5 text-[10px] font-semibold " + input}>{p.isPaused ? <><Play size={11} className="inline mr-1"/>Resume</> : "Pause"}</button>
        <button onClick={p.onReset} title="Reset simulation" className={"rounded-md border p-1.5 " + input}><RotateCcw size={13}/></button>
        <label className={"flex items-center gap-1.5 rounded-md border px-2 py-1 " + input} title="Dockview theme">
          <span className={"text-[9px] " + subtle}>Theme</span>
          <select aria-label="Dockview theme" value={dockThemeName} onChange={e => {
            const next = e.target.value as DockThemeName;
            setDockThemeName(next);
            p.onThemeChange(DOCK_THEMES[next].colorScheme !== "light");
          }} className="max-w-36 bg-transparent text-[10px] outline-none">
            <optgroup label="Dark">
              <option value="abyss">Abyss</option><option value="dark">Dark</option><option value="visual-studio">Visual Studio</option><option value="dracula">Dracula</option><option value="nord">Nord</option><option value="nord-spaced">Nord · Spaced</option><option value="catppuccin">Catppuccin Mocha</option><option value="catppuccin-spaced">Catppuccin · Spaced</option><option value="monokai">Monokai</option><option value="github-dark">GitHub Dark</option><option value="github-dark-spaced">GitHub Dark · Spaced</option>
            </optgroup>
            <optgroup label="Light">
              <option value="light">Light</option><option value="light-spaced">Light · Spaced</option><option value="solarized-light">Solarized Light</option><option value="solarized-light-spaced">Solarized · Spaced</option><option value="github-light">GitHub Light</option><option value="github-light-spaced">GitHub Light · Spaced</option>
            </optgroup>
            <optgroup label="Compact variants"><option value="abyss-spaced">Abyss · Spaced</option></optgroup>
          </select>
        </label>
      </div>
    </header>
    <nav className={"pointer-events-auto absolute top-12 bottom-0 left-0 w-12 border-r flex flex-col items-center py-2 gap-1 " + shell}>
      {NAV.map(n => { const Icon = n.icon; return <button key={n.id} onClick={() => { setTab(n.id); if (n.id === "workflow") openDocument("workflow"); else if (n.id === "scene") openDocument("scene"); }} title={n.label + " — " + n.hint} className={"w-9 h-9 rounded-md flex items-center justify-center transition-colors " + (tab === n.id ? "bg-indigo-600 text-white shadow-md" : subtle + " hover:bg-indigo-500/10")}><Icon size={17}/></button>; })}
      <div className="flex-1"/><button onClick={() => openDocument("console")} title="Open console" className={"w-9 h-9 rounded-md flex items-center justify-center " + subtle + " hover:bg-indigo-500/10"}><Terminal size={17}/></button>
    </nav>
    <aside style={{ width: panelWidth, maxWidth: "calc(100vw - 3rem)" }} className={"pointer-events-auto absolute top-12 bottom-0 left-12 border-r flex flex-col shadow-xl " + panel}>
      <div className={"h-11 shrink-0 px-3 border-b flex items-center justify-between " + line}>
        <div className="flex items-center gap-2"><span className="text-[10px] font-bold tracking-widest uppercase">{tab === "scene" ? "Scene explorer" : NAV.find(n => n.id === tab)?.label}</span><span className={"text-[9px] " + subtle}>/{tab}</span></div>
        
      </div>
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3 text-xs">
        {tab === "scene" && <>
          <div className="flex items-center justify-between"><div><div className="font-semibold flex items-center gap-1.5"><FileCode2 size={13} className="text-indigo-500"/> scene.xml <span className={"font-normal " + subtle}>· loaded</span></div><div className={"text-[9px] mt-1 " + subtle}>MJCF · {p.sceneXml.length.toLocaleString()} chars</div></div><div className="flex gap-1"><button onClick={() => openDocument("mjcf")} className="rounded-md bg-indigo-600 text-white px-2 py-1.5 text-[9px] font-semibold">Edit MJCF</button><button onClick={downloadJson} title="Export scene layout" className={"p-1.5 rounded border " + input}><Download size={13}/></button></div></div>
          <div className={"rounded-lg border overflow-hidden " + (dark ? "border-white/10" : "border-slate-200")}>
            <div className={"px-2.5 py-2 flex items-center justify-between text-[9px] uppercase tracking-wider font-semibold " + (dark ? "bg-white/5 text-slate-400" : "bg-slate-50 text-slate-500")}><span>Scene hierarchy</span><button onClick={p.onRefreshObjects} className="text-indigo-500 normal-case tracking-normal">Refresh</button></div>
            <div className="p-1.5 space-y-0.5">
              <div className={"px-2 py-1.5 flex items-center gap-2 rounded text-[10px] " + subtle}><ChevronRight size={12}/><Layers3 size={13}/> world</div>
              <div className={"pl-6 pr-2 py-1.5 flex items-center gap-2 text-[10px] " + subtle}><ChevronRight size={12}/><Bot size={13}/> franka_panda</div>
              <div className={"pl-6 pr-2 py-1.5 flex items-center gap-2 text-[10px] " + subtle}><ChevronRight size={12}/><Box size={13}/> ground</div>
              <div className={"pl-6 pr-2 py-1.5 flex items-center gap-2 text-[10px] " + subtle}><ChevronRight size={12}/><Box size={13}/> stack_base</div>
              <div className={"pl-6 pt-2 pb-1 text-[9px] uppercase tracking-wider " + subtle}>Objects · {p.objects.length}</div>
              {p.objects.map(o => <button key={o.bodyId} onClick={() => setSelectedBody(o.bodyId)} className={"w-full text-left pl-9 pr-2 py-1.5 rounded flex items-center gap-2 text-[10px] " + (selectedBody === o.bodyId ? "bg-indigo-500/15 text-indigo-500" : "hover:bg-slate-500/10 " + subtle)}><Box size={12}/><span className="truncate flex-1">{o.name}</span><span className="text-[9px] opacity-60">#{o.bodyId}</span></button>)}
              {!p.objects.length && <div className={"pl-9 py-2 text-[10px] " + subtle}>Read scene to populate objects.</div>}
            </div>
          </div>
          <div className="flex items-center justify-between"><div className="font-semibold flex items-center gap-1.5"><Settings2 size={13} className="text-indigo-500"/> Transform</div><span className={"text-[9px] " + subtle}>World · metres</span></div>
          {selectedObject ? <div className={"rounded-lg border p-3 space-y-3 " + (dark ? "border-white/10 bg-white/[0.03]" : "border-slate-200 bg-slate-50")}>
            <div className="font-semibold">{selectedObject.name}<div className={"font-normal text-[9px] mt-0.5 " + subtle}>MuJoCo body {selectedObject.bodyId} · free joint</div></div>
            <div className="grid grid-cols-3 gap-2">{(["x","y","z"] as const).map(axis => <label key={axis} className={"text-[9px] uppercase " + subtle}>{axis}<input type="number" step="0.01" value={draftPosition[axis]} onChange={e => setDraftPosition(v => ({ ...v, [axis]: Number(e.target.value) }))} className={"mt-1 w-full rounded border px-2 py-1.5 text-[10px] font-mono " + input}/></label>)}</div>
            <button onClick={applyTransform} className="w-full rounded-md bg-indigo-600 hover:bg-indigo-500 text-white py-2 text-[10px] font-semibold">Apply transform to simulation</button>
            <p className={"text-[9px] leading-relaxed " + subtle}>Moves this existing cube in the live MuJoCo physics state. Geometry and object creation are not yet editable; reset may randomize cube positions.</p>
          </div> : <div className={"rounded-lg border p-4 text-center text-[10px] " + subtle}>Select a cube in the scene tree to edit its world position.</div>}
          <div className={"rounded-lg border p-3 " + (dark ? "border-white/10" : "border-slate-200")}><div className="font-semibold mb-1">Scene source</div><p className={"text-[10px] leading-relaxed " + subtle}>The runtime loads the Panda MJCF and its referenced assets. Use Edit MJCF to change the actual scene definition, then Apply & recompile to rebuild the MuJoCo model and viewport.</p></div>
        </>}
        {tab === "workflow" && <>
          <div className="flex items-center gap-2"><Workflow size={16} className="text-indigo-500"/><div><div className="font-semibold">Workflow controls</div><div className={"text-[9px] " + subtle}>Validate, deploy and manage the active definition</div></div></div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => p.onLoadWorkflow(p.workflowDraft)} disabled={p.workflowRunning || !p.workflowDraft.trim()} className={"rounded-md border py-2 text-[10px] font-semibold disabled:opacity-40 " + input}>Validate & load</button>
            {p.workflowRunning
              ? <button onClick={p.onStopWorkflow} className="rounded-md bg-rose-600 text-white py-2 text-[10px] font-semibold">Stop</button>
              : <button onClick={() => p.onRunWorkflow(p.workflowDraft)} disabled={!p.workflowDraft.trim()} className="rounded-md bg-indigo-600 text-white py-2 text-[10px] font-semibold disabled:opacity-40"><Play size={11} className="inline mr-1"/>Run</button>}
          </div>
          <div className={"rounded-md border p-3 space-y-2 " + (dark ? "border-white/10" : "border-slate-200")}>
            <div className="font-semibold text-[10px]">Definition</div>
            <div className={"text-[9px] " + subtle}>{p.workflowDraft.split("\n").length} lines · {p.workflowDraft.length} characters</div>
            <div className="flex gap-2">
              <button onClick={() => downloadWorkflow(p.workflowDraft)} disabled={!p.workflowDraft.trim()} className={"flex-1 rounded border py-2 text-[10px] disabled:opacity-40 " + input}><Download size={11} className="inline mr-1"/>Export MDSL</button>
              <button onClick={() => workflowFileRef.current?.click()} className={"flex-1 rounded border py-2 text-[10px] " + input}><Upload size={11} className="inline mr-1"/>Import</button>
              <input ref={workflowFileRef} type="file" accept=".mdsl,.txt" className="hidden" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; p.onWorkflowDraftChange(await file.text()); e.target.value = ""; }} />
            </div>
          </div>
          <div className={"rounded-md border p-3 space-y-2 " + (dark ? "border-white/10" : "border-slate-200")}>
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
          {p.workflowNotice && <div className={"rounded-md border px-3 py-2 text-[10px] " + (dark ? "border-indigo-400/20 bg-indigo-400/10 text-indigo-200" : "border-indigo-200 bg-indigo-50 text-indigo-700")}>{p.workflowNotice}</div>}
          <div className={"rounded-md border p-3 " + (dark ? "border-white/10" : "border-slate-200")}>
            <div className="flex justify-between text-[10px]"><span className={subtle}>Runtime</span><b className={p.workflowRunning ? "text-amber-500" : "text-emerald-500"}>{p.workflowRunning ? "Running" : "Idle"}</b></div>
            <p className={"mt-1 text-[9px] " + subtle}>The workflow document is open in the central editor. These controls remain available while switching documents.</p>
          </div>
        </>}
        {tab === "robot" && <>
          <div className="flex items-center gap-2"><Bot size={16} className="text-indigo-500"/><div><div className="font-semibold">Franka Panda</div><div className={"text-[9px] " + subtle}>Active simulation model</div></div></div>
          <div className={"rounded-lg border p-3 space-y-2 " + input}><div className="flex justify-between"><span className={subtle}>Model</span><b>Franka Emika Panda</b></div><div className="flex justify-between"><span className={subtle}>Degrees of freedom</span><b>7</b></div><div className="flex justify-between"><span className={subtle}>End effector</span><b>Parallel jaw</b></div><div className="flex justify-between"><span className={subtle}>TCP site</span><b>tcp</b></div><div className="flex justify-between"><span className={subtle}>IK backend</span><b>Analytical</b></div></div>
          <div className={"rounded-lg border p-3 " + (dark ? "border-amber-400/20 bg-amber-400/5" : "border-amber-200 bg-amber-50")}><b className="text-amber-600">Robot switching disabled</b><p className={"mt-1 text-[10px] leading-relaxed " + subtle}>Only the Panda model is loaded in this branch. UR5e selection will be enabled when its MJCF, actuator map, TCP and IK profile can be swapped as one validated configuration.</p></div>
          <div className={"rounded-lg border p-3 " + (dark ? "border-white/10" : "border-slate-200")}><b>Simulation controls</b><div className="flex gap-2 mt-2"><button onClick={p.onTogglePause} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>{p.isPaused ? "Resume" : "Pause"}</button><button onClick={p.onReset} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>Reset pose</button></div></div>
        </>}
        {tab === "experiments" && <>
          <div className="flex items-center gap-2"><FlaskConical size={16} className="text-indigo-500"/><div><b>Ground-truth benchmark</b><div className={"text-[9px] " + subtle}>Five sequential pick-and-place trials</div></div></div>
          <button onClick={p.onRunTrials} disabled={p.isRunningTrials} className="w-full rounded-md bg-indigo-600 disabled:opacity-50 text-white py-2.5 text-[10px] font-semibold">{p.isRunningTrials ? "Running trials…" : "Run 5 trials"}</button>
          {p.trialStatus && <p className={"text-[10px] " + subtle}>{p.trialStatus}</p>}{p.trialSummary && <div className={"rounded-md border p-2 text-[10px] " + (dark ? "border-white/10" : "border-slate-200")}>{p.trialSummary}</div>}
          {p.trialResults.length > 0 && <><div className="space-y-1">{p.trialResults.map(result => <div key={result.trial} className={"flex justify-between rounded border px-2 py-2 text-[10px] " + (dark ? "border-white/10" : "border-slate-200")}><span>Trial {result.trial}</span><span className={result.success ? "text-emerald-500" : "text-rose-500"}>{result.success ? "Passed" : "Failed"} · {(result.durationMs / 1000).toFixed(1)}s</span></div>)}</div><button onClick={p.onExportTrials} className={"w-full rounded-md border py-2 text-[10px] text-indigo-500 " + input}>Export CSV</button></>}
        </>}
      </div>
      <div className={"h-7 shrink-0 px-3 border-t flex items-center justify-between text-[9px] " + subtle + " " + line}><span>Scene session · Panda</span><span>MuJoCo WASM</span></div>
    </aside>
    <div role="separator" aria-orientation="vertical" aria-label="Resize workspace panel" onPointerDown={startPanelResize} className="pointer-events-auto absolute top-12 z-40 w-2 cursor-col-resize touch-none group" style={{ left: 48 + panelWidth, bottom: 0 }}>
      <div className="absolute inset-y-0 left-[3px] w-px bg-transparent group-hover:bg-indigo-500 group-active:bg-indigo-500 transition-colors"/>
    </div>
    <div className="pointer-events-auto absolute top-12 right-0 bottom-0" style={{ left: 48 + panelWidth }}>
      <IDEWorkbench
        context={{
          dark, theme: dockTheme, sceneContainerRef: p.sceneContainerRef, objectCount: p.objects.length,
          sceneXml: p.sceneXml, onReloadScene: p.onReloadScene,
          workflowRunning: p.workflowRunning, workflowDraft: p.workflowDraft,
          workflowNotice: p.workflowNotice, onWorkflowDraftChange: p.onWorkflowDraftChange,
          onLoadWorkflow: p.onLoadWorkflow, onRunWorkflow: p.onRunWorkflow, onStopWorkflow: p.onStopWorkflow,
          executionEvents: p.executionEvents, executionError: p.executionError,
        }}
        onReady={onDockReady}
      />
    </div>
  </div>;
}
