import { Bot, Braces, CircleStop, FlaskConical, Layers3, Play, RotateCcw, Save, Settings2, Terminal, Workflow, Sun, Moon, Box, ChevronRight, FileCode2, Crosshair, Download, Upload, Activity } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ROBOT_ACTION_CATALOG, PRIMITIVE_ACTION_EXAMPLE_TREE } from "../behavior/defaultPickAndPlace";
import { TARGET_LOOP_TEMPLATE } from "../behavior/pickAndPlaceScenario";
import type { ExecutionEvent } from "../MujocoSim";
import type { TrialResult } from "../testing/TrialRunner";
import { BehaviorTreeEditor } from "../packages/behavior-tree-editor/src";

export type WorkspaceTab = "scene" | "robot" | "workflow" | "experiments";
interface WorkspaceObject { bodyId: number; name: string; position: { x: number; y: number; z: number } }
interface SavedSkill { id: string; name: string; definition: string; updatedAt: string }
interface RoboticsIDEProps {
  isDarkMode: boolean; onToggleTheme: () => void;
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
  const [selectedBody, setSelectedBody] = useState<number | null>(null);
  const [draftPosition, setDraftPosition] = useState({ x: 0, y: 0, z: 0 });
  const [showActions, setShowActions] = useState(true);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [sceneEditorOpen, setSceneEditorOpen] = useState(false);
  const [workflowEditorOpen, setWorkflowEditorOpen] = useState(false);
  const [workflowSourceOpen, setWorkflowSourceOpen] = useState(false);
  const [sceneDraft, setSceneDraft] = useState(p.sceneXml);
  const workflowFileRef = useRef<HTMLInputElement | null>(null);
  const [skillName, setSkillName] = useState("Pick and place");
  useEffect(() => { if (!sceneEditorOpen) setSceneDraft(p.sceneXml); }, [p.sceneXml, sceneEditorOpen]);
  const [savedSkills, setSavedSkills] = useState<SavedSkill[]>(() => {
    try { return JSON.parse(window.localStorage.getItem("robotics-studio.skills") ?? "[]") as SavedSkill[]; }
    catch { return []; }
  });
  useEffect(() => { try { window.localStorage.setItem("robotics-studio.skills", JSON.stringify(savedSkills)); } catch { /* storage unavailable */ } }, [savedSkills]);
  const selectedObject = p.objects.find(o => o.bodyId === selectedBody) ?? null;
  useEffect(() => {
    if (selectedObject) setDraftPosition({ ...selectedObject.position });
    else if (p.objects.length) setSelectedBody(p.objects[0].bodyId);
  }, [selectedObject?.bodyId, selectedObject?.position.x, selectedObject?.position.y, selectedObject?.position.z, p.objects.length]);
  const saveSkill = () => {
    const name = skillName.trim(); if (!name || !p.workflowDraft.trim()) return;
    const skill: SavedSkill = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, definition: p.workflowDraft, updatedAt: new Date().toISOString() };
    setSavedSkills(current => [skill, ...current.filter(item => item.id !== skill.id)]);
  };
  const exportWorkflow = () => {
    const blob = new Blob([p.workflowDraft], { type: "text/plain;charset=utf-8" }); const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = (skillName.trim() || "workflow").toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".mdsl"; anchor.click(); URL.revokeObjectURL(url);
  };
  const insertAction = (name: string) => {
    const trimmed = p.workflowDraft.trimEnd();
    const closing = trimmed.lastIndexOf("\n  }\n}");
    if (closing < 0) return;
    p.onWorkflowDraftChange(trimmed.slice(0, closing) + "\n    action [" + name + "]" + trimmed.slice(closing));
  };
  const insertTreeNode = (kind: "repeat" | "retry" | "selector" | "parallel") => {
    const nodes: Record<typeof kind, string> = {
      repeat: "repeat [3] {\n      action [Wait, 1]\n    }",
      retry: "retry [2] {\n      action [MoveToHome, 2]\n    }",
      selector: "selector {\n      action [CheckTargetAvailable]\n      action [AcquireTargets]\n    }",
      parallel: "parallel {\n      action [Wait, 1]\n      action [CheckTargetAvailable]\n    }",
    };
    const trimmed = p.workflowDraft.trimEnd();
    const closing = trimmed.lastIndexOf("\n  }\n}");
    if (closing < 0) return;
    p.onWorkflowDraftChange(
      trimmed.slice(0, closing) + "\n    " +
      nodes[kind].replace(/\n/g, "\n    ") +
      trimmed.slice(closing),
    );
  };
  const events = useMemo(() => [...p.executionEvents].reverse().slice(0, 40), [p.executionEvents]);
  const dark = p.isDarkMode;
  const shell = dark ? "bg-[#111318] text-slate-100 border-white/10" : "bg-[#f8fafc] text-slate-800 border-slate-200";
  const panel = dark ? "bg-[#171a21] border-white/10" : "bg-white border-slate-200";
  const subtle = dark ? "text-slate-400" : "text-slate-500";
  const input = dark ? "bg-[#0d1016] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  const line = dark ? "border-white/10" : "border-slate-200";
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
        <button onClick={p.onOpenTargeting} title="Open target selection" className={"flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[10px] font-semibold bg-indigo-600 text-white hover:bg-indigo-500"}><Crosshair size={13}/> Target</button>
        <select aria-label="Simulation speed" value={p.speedMultiplier} onChange={e => p.onSpeedChange(Number(e.target.value))} className={"rounded-md border px-2 py-1.5 text-[10px] " + input}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={20}>20×</option></select>
        <button onClick={p.onTogglePause} className={"rounded-md border px-2.5 py-1.5 text-[10px] font-semibold " + input}>{p.isPaused ? <><Play size={11} className="inline mr-1"/>Resume</> : "Pause"}</button>
        <button onClick={p.onReset} title="Reset simulation" className={"rounded-md border p-1.5 " + input}><RotateCcw size={13}/></button>
        <button onClick={p.onToggleTheme} title="Toggle theme" className={"rounded-md border p-1.5 " + input}>{dark ? <Sun size={13}/> : <Moon size={13}/>}</button>
      </div>
    </header>
    <nav className={"pointer-events-auto absolute top-12 bottom-0 left-0 w-12 border-r flex flex-col items-center py-2 gap-1 " + shell}>
      {NAV.map(n => { const Icon = n.icon; return <button key={n.id} onClick={() => setTab(n.id)} title={n.label + " — " + n.hint} className={"w-9 h-9 rounded-md flex items-center justify-center transition-colors " + (tab === n.id ? "bg-indigo-600 text-white shadow-md" : subtle + " hover:bg-indigo-500/10")}><Icon size={17}/></button>; })}
      <div className="flex-1"/><button onClick={() => setConsoleOpen(v => !v)} title="Toggle console" className={"w-9 h-9 rounded-md flex items-center justify-center " + (consoleOpen ? "text-indigo-500 bg-indigo-500/10" : subtle)}><Terminal size={17}/></button>
    </nav>
    <aside className={"pointer-events-auto absolute top-12 bottom-0 left-12 w-[280px] max-w-[calc(100vw-3rem)] border-r flex flex-col shadow-xl " + panel}>
      <div className={"h-11 shrink-0 px-3 border-b flex items-center justify-between " + line}>
        <div className="flex items-center gap-2"><span className="text-[10px] font-bold tracking-widest uppercase">{tab === "scene" ? "Scene explorer" : NAV.find(n => n.id === tab)?.label}</span><span className={"text-[9px] " + subtle}>/{tab}</span></div>
        <button onClick={() => setConsoleOpen(v => !v)} title="Toggle bottom console" className={"p-1 rounded " + subtle}><Terminal size={13}/></button>
      </div>
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3 text-xs">
        {tab === "scene" && <>
          <div className="flex items-center justify-between"><div><div className="font-semibold flex items-center gap-1.5"><FileCode2 size={13} className="text-indigo-500"/> scene.xml <span className={"font-normal " + subtle}>· loaded</span></div><div className={"text-[9px] mt-1 " + subtle}>MJCF · {p.sceneXml.length.toLocaleString()} chars</div></div><div className="flex gap-1"><button onClick={() => setSceneEditorOpen(true)} className="rounded-md bg-indigo-600 text-white px-2 py-1.5 text-[9px] font-semibold">Edit MJCF</button><button onClick={downloadJson} title="Export scene layout" className={"p-1.5 rounded border " + input}><Download size={13}/></button></div></div>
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
        {tab === "robot" && <>
          <div className="flex items-center gap-2"><Bot size={16} className="text-indigo-500"/><div><div className="font-semibold">Franka Panda</div><div className={"text-[9px] " + subtle}>Active simulation model</div></div></div>
          <div className={"rounded-lg border p-3 space-y-2 " + input}><div className="flex justify-between"><span className={subtle}>Model</span><b>Franka Emika Panda</b></div><div className="flex justify-between"><span className={subtle}>Degrees of freedom</span><b>7</b></div><div className="flex justify-between"><span className={subtle}>End effector</span><b>Parallel jaw</b></div><div className="flex justify-between"><span className={subtle}>TCP site</span><b>tcp</b></div><div className="flex justify-between"><span className={subtle}>IK backend</span><b>Analytical</b></div></div>
          <div className={"rounded-lg border p-3 " + (dark ? "border-amber-400/20 bg-amber-400/5" : "border-amber-200 bg-amber-50")}><b className="text-amber-600">Robot switching disabled</b><p className={"mt-1 text-[10px] leading-relaxed " + subtle}>Only the Panda model is loaded in this branch. UR5e selection will be enabled when its MJCF, actuator map, TCP and IK profile can be swapped as one validated configuration.</p></div>
          <div className={"rounded-lg border p-3 " + (dark ? "border-white/10" : "border-slate-200")}><b>Simulation controls</b><div className="flex gap-2 mt-2"><button onClick={p.onTogglePause} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>{p.isPaused ? "Resume" : "Pause"}</button><button onClick={p.onReset} className={"flex-1 rounded-md border py-2 text-[10px] " + input}>Reset pose</button></div></div>
        </>}
        {tab === "workflow" && <>
          {p.workflowNotice && <div className={"p-2 rounded-md border text-[10px] " + (dark ? "border-indigo-400/20 bg-indigo-400/10 text-indigo-200" : "border-indigo-200 bg-indigo-50 text-indigo-700")}>{p.workflowNotice}</div>}
          <div className="flex items-center justify-between"><div><b>Manipulation workflow</b><p className={"text-[9px] " + subtle}>Behavior tree · Autosaved</p></div><button onClick={() => p.onWorkflowDraftChange(PRIMITIVE_ACTION_EXAMPLE_TREE)} className="text-[9px] text-indigo-500">Load example</button></div>
          <div className={"rounded-lg border p-2.5 space-y-2 " + (dark ? "border-indigo-400/20 bg-indigo-400/5" : "border-indigo-200 bg-indigo-50/70")}>
            <div className="flex items-center justify-between"><b className="text-[10px]">Target collection</b><span className={"text-[9px] " + (p.targetCount ? "text-emerald-500" : subtle)}>{p.targetCount} selected</span></div>
            <div className={"text-[9px] leading-relaxed " + subtle}>Acquire targets using the existing Ground Truth, Click-to-Pick, or Vision tools. The workflow consumes that collection by stable identity where available.</div>
            <button onClick={p.onOpenTargeting} className="w-full rounded-md border border-indigo-500/30 text-indigo-500 py-1.5 text-[10px] font-semibold"><Crosshair size={12} className="inline mr-1"/>Select targets</button>
            <button onClick={() => p.onWorkflowDraftChange(TARGET_LOOP_TEMPLATE)} className="w-full rounded-md bg-indigo-600 text-white py-2 text-[10px] font-semibold"><Workflow size={12} className="inline mr-1"/>Build pick-and-place loop</button>
          </div>
          <div className={"rounded-lg border p-2.5 space-y-1 " + (dark ? "border-white/10" : "border-slate-200")}>
            <div className={"text-[9px] uppercase tracking-wider font-semibold mb-2 " + subtle}>Loop structure</div>
            <div className="flex items-center gap-2 text-[10px]"><Crosshair size={12} className="text-indigo-500"/> AcquireTargets</div>
            <div className="ml-2 pl-3 border-l-2 border-indigo-500/30 space-y-1.5 py-1">
              <div className="flex items-center gap-2 text-[10px] font-semibold"><Activity size={12} className="text-indigo-500"/>For each acquired target</div>
              <div className={"ml-4 text-[9px] leading-relaxed " + subtle}>Select → Approach → Lower → Grasp → Verify → Lift → Transfer → Place → Release</div>
            </div>
            <div className="flex items-center gap-2 text-[10px]"><Bot size={12} className="text-indigo-500"/> MoveToHome → CompleteBatch</div>
          </div>
          <input value={skillName} onChange={e => setSkillName(e.target.value)} placeholder="Skill name" className={"w-full rounded-md border px-2 py-1.5 text-[10px] " + input}/>
          <div className="flex gap-1.5"><button onClick={saveSkill} className="flex-1 rounded-md bg-indigo-600 text-white py-1.5 text-[10px]">Save skill</button><button onClick={exportWorkflow} className={"rounded-md border px-2 py-1.5 text-[10px] " + input}>Export</button><button onClick={() => workflowFileRef.current?.click()} className={"rounded-md border px-2 py-1.5 text-[10px] " + input}><Upload size={12}/></button><input ref={workflowFileRef} type="file" accept=".mdsl,.txt" className="hidden" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; p.onWorkflowDraftChange(await file.text()); setSkillName(file.name.replace(/\.(mdsl|txt)$/i, "")); e.target.value = ""; }}/></div>
          {savedSkills.length > 0 && <div className={"rounded-md border p-2 " + (dark ? "border-white/10" : "border-slate-200")}><div className={"text-[9px] uppercase tracking-wider mb-1 " + subtle}>Skill library</div>{savedSkills.map(skill => <div key={skill.id} className="flex items-center gap-2 py-1"><button onClick={() => { setSkillName(skill.name); p.onWorkflowDraftChange(skill.definition); }} className="min-w-0 flex-1 text-left text-[10px] truncate hover:text-indigo-500">{skill.name}</button><button onClick={() => setSavedSkills(s => s.filter(x => x.id !== skill.id))} className="text-[9px] text-rose-500">Delete</button></div>)}</div>}
          <button onClick={() => setWorkflowEditorOpen(true)} className="w-full rounded-md border border-indigo-500/40 bg-indigo-500/10 text-indigo-400 py-3 text-[10px] font-semibold"><Workflow size={13} className="inline mr-1.5"/>Open visual behavior-tree editor</button><p className={"text-[9px] " + subtle}>Edit the hierarchy and configure function arguments visually. MDSL remains available inside the editor for advanced edits.</p>
          <div className="flex gap-2"><button onClick={() => p.onLoadWorkflow(p.workflowDraft)} disabled={p.workflowRunning} className={"flex-1 rounded-md border py-2 text-[10px] font-semibold disabled:opacity-40 " + input}><Save size={12} className="inline mr-1"/>Load</button>{p.workflowRunning ? <button onClick={p.onStopWorkflow} className="flex-1 rounded-md bg-rose-600 text-white py-2 text-[10px]"><CircleStop size={12} className="inline mr-1"/>Stop</button> : <button onClick={() => p.onRunWorkflow(p.workflowDraft)} className="flex-1 rounded-md bg-indigo-600 text-white py-2 text-[10px]"><Play size={12} className="inline mr-1"/>Run workflow</button>}</div>
          <div className={"rounded-md border p-2 " + (dark ? "border-white/10" : "border-slate-200")}>
            <div className="font-semibold text-[10px] mb-2"><Braces size={12} className="inline mr-1"/>Tree node palette</div>
            <div className="grid grid-cols-4 gap-1">{(["repeat","retry","selector","parallel"] as const).map(kind => <button key={kind} onClick={() => insertTreeNode(kind)} className={"rounded border px-1 py-1.5 text-[9px] capitalize " + input}>{kind}</button>)}</div>
            <p className={"mt-1.5 text-[9px] " + subtle}>Insert native Mistreevous decorators and composites into the root sequence. Edit their children and limits in the MDSL source.</p>
          </div>
                    <div className={"rounded-md border p-2 " + (dark ? "border-white/10" : "border-slate-200")}><button onClick={() => setShowActions(v => !v)} className="w-full flex justify-between font-semibold text-[10px]"><span><Braces size={12} className="inline mr-1"/>Action catalog</span><span>{showActions ? "−" : "+"}</span></button>{showActions && <div className="mt-2 space-y-1">{ROBOT_ACTION_CATALOG.map(a => <button key={a.name} onClick={() => insertAction(a.name)} className="block w-full rounded px-2 py-1.5 text-left hover:bg-indigo-500/10"><b className="text-[10px] text-indigo-500">{a.name}</b><span className={"block text-[9px] " + subtle}>{a.description}</span></button>)}</div>}</div>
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
    {workflowEditorOpen && (
      <div className={"pointer-events-auto absolute z-40 top-14 bottom-[190px] left-[340px] right-4 rounded-xl border shadow-2xl overflow-hidden flex flex-col " + (dark ? "bg-[#11151d] border-white/10" : "bg-white border-slate-200")}>
        <div className={"h-11 shrink-0 px-3 flex items-center justify-between border-b " + line}>
          <div className="flex items-center gap-2"><Workflow size={14} className="text-indigo-500"/><b className="text-[11px]">Behavior tree editor</b><span className={"text-[9px] " + subtle}>Mistreevous · visual authoring</span></div>
          <div className="flex items-center gap-2"><button onClick={() => setWorkflowSourceOpen(v => !v)} className={"rounded border px-2 py-1 text-[9px] " + input}>{workflowSourceOpen ? "Hide MDSL" : "MDSL source"}</button><button onClick={() => setWorkflowEditorOpen(false)} className={"rounded border px-2 py-1 text-[9px] " + input}>Close</button></div>
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          <BehaviorTreeEditor value={p.workflowDraft} actions={ROBOT_ACTION_CATALOG} onChange={p.onWorkflowDraftChange} dark={dark} disabled={p.workflowRunning} showSource={workflowSourceOpen} onToggleSource={() => setWorkflowSourceOpen(v => !v)}/>
        </div>
        <div className={"h-8 shrink-0 px-3 flex items-center justify-between border-t text-[9px] " + line + " " + subtle}><span>Edits update the workflow draft · Load before execution</span><span>{p.workflowRunning ? "Execution locked" : "Draft editable"}</span></div>
      </div>
    )}
    {sceneEditorOpen && (
      <div className={"pointer-events-auto absolute z-40 top-14 bottom-[190px] left-[340px] right-4 rounded-xl border shadow-2xl overflow-hidden flex flex-col " + (dark ? "bg-[#11151d] border-white/10" : "bg-white border-slate-200")}>
        <div className={"h-11 shrink-0 px-3 flex items-center justify-between border-b " + line}>
          <div className="flex items-center gap-2"><FileCode2 size={14} className="text-indigo-500"/><b className="text-[11px]">scene.xml</b><span className={"text-[9px] " + subtle}>MuJoCo MJCF source · metres · Z-up</span></div>
          <div className="flex gap-1.5">
            <button onClick={() => setSceneDraft(p.sceneXml)} className={"rounded border px-2 py-1 text-[9px] " + input}>Revert</button>
            <button onClick={() => { const blob = new Blob([sceneDraft], { type: "application/xml" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "scene.xml"; a.click(); URL.revokeObjectURL(url); }} className={"rounded border px-2 py-1 text-[9px] " + input}><Download size={11} className="inline mr-1"/>Export</button>
            <button onClick={() => { setSceneEditorOpen(false); p.onReloadScene(sceneDraft); }} disabled={!sceneDraft.trim() || sceneDraft === p.sceneXml} className="rounded bg-indigo-600 disabled:opacity-40 text-white px-3 py-1 text-[9px] font-semibold">Apply & recompile</button>
            <button onClick={() => setSceneEditorOpen(false)} className={"rounded border px-2 py-1 text-[9px] " + input}>Close</button>
          </div>
        </div>
        <textarea value={sceneDraft} onChange={e => setSceneDraft(e.target.value)} spellCheck={false} className={"flex-1 min-h-0 resize-none p-4 outline-none font-mono text-[11px] leading-relaxed " + (dark ? "bg-[#0b0e13] text-sky-200" : "bg-slate-50 text-slate-800")}/>
        <div className={"h-7 shrink-0 px-3 flex items-center justify-between border-t text-[9px] " + line + " " + subtle}><span>MJCF source · changes are applied only after recompilation</span><span>{sceneDraft.split("\n").length} lines · {sceneDraft.length} chars</span></div>
      </div>
    )}
    <main className="pointer-events-none absolute top-12 left-[332px] right-0 bottom-[190px]">
      <div className="absolute top-3 right-4 flex gap-2"><span className={"rounded-md border px-2 py-1 text-[9px] backdrop-blur " + shell}>3D VIEWPORT</span><span className={"rounded-md border px-2 py-1 text-[9px] backdrop-blur " + shell}>Orbit · Pan · Zoom</span></div>
      <div className="absolute bottom-3 left-4 flex gap-2"><span className={"rounded-md border px-2 py-1 text-[9px] backdrop-blur " + shell}>WORLD · METRES</span><span className={"rounded-md border px-2 py-1 text-[9px] backdrop-blur " + shell}>{p.objects.length} OBJECTS</span></div>
    </main>
    <section className={"pointer-events-auto absolute left-12 right-0 bottom-0 h-[178px] border-t flex flex-col " + panel}>
      <div className={"h-9 shrink-0 px-3 flex items-center justify-between border-b " + line}>
        <div className="flex items-center gap-3"><button onClick={() => setConsoleOpen(v => !v)} className={"flex items-center gap-1.5 text-[10px] font-semibold " + (consoleOpen ? "text-indigo-500" : subtle)}><Terminal size={13}/> CONSOLE</button><span className={"text-[9px] " + subtle}>EXECUTION EVENTS · {p.executionEvents.length}</span><span className={"text-[9px] " + (p.workflowRunning ? "text-amber-500" : "text-emerald-500")}>{p.workflowRunning ? "● RUNNING" : "● IDLE"}</span></div>
        <div className="flex items-center gap-2"><button onClick={() => setTab("experiments")} className={"text-[9px] " + subtle}>Trials</button><button onClick={() => setTab("workflow")} className={"text-[9px] " + subtle}>Workflow</button><button onClick={() => setConsoleOpen(v => !v)} className={"text-[9px] " + subtle}>{consoleOpen ? "Collapse" : "Expand"}</button></div>
      </div>
      {consoleOpen && <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2 flex flex-col gap-1.5">
        {p.executionError && <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[10px] text-rose-500">{p.executionError}</div>}
        {events.length ? events.map(event => <div key={event.id} className={"flex items-start gap-3 px-2 py-1 rounded text-[10px] border " + (dark ? "border-white/5 bg-white/[0.02]" : "border-slate-100 bg-slate-50")}>
          <time className={"shrink-0 font-mono " + subtle}>{new Date(event.timestamp).toLocaleTimeString()}</time><span className={"shrink-0 uppercase text-[8px] w-14 " + (event.status === "failed" ? "text-rose-500" : event.status === "succeeded" ? "text-emerald-500" : "text-indigo-500")}>{event.kind} · {event.status}</span><span className="min-w-0 flex-1">{event.message}{event.target && <span className={"ml-2 font-mono " + subtle}>[{event.target.x.toFixed(3)}, {event.target.y.toFixed(3)}, {event.target.z.toFixed(3)}] m</span>}</span></div>) : <div className={"h-full flex items-center justify-center text-[10px] " + subtle}><Activity size={13} className="mr-2"/>Waiting for execution events. Run a workflow or start an experiment.</div>}
      </div>}
    </section>
  </div>;
}
