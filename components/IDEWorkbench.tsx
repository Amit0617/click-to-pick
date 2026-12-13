import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Activity, Braces, CircleStop, Download, FileCode2, Play, Save, Upload } from "lucide-react";
import { DockviewReact, themeAbyss, themeLight, type DockviewReadyEvent } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { BehaviorTreeEditor } from "../packages/behavior-tree-editor/src";
import { PRIMITIVE_ACTION_EXAMPLE_TREE, ROBOT_ACTION_CATALOG } from "../behavior/defaultPickAndPlace";
import type { ExecutionEvent } from "../MujocoSim";

export interface IDEWorkbenchProps {
  dark: boolean;
  sceneContainerRef: (element: HTMLDivElement | null) => void;
  objectCount: number;
  sceneXml: string;
  onReloadScene: (xml: string) => void;
  workflowRunning: boolean;
  workflowDraft: string;
  workflowNotice: string | null;
  onWorkflowDraftChange: (value: string) => void;
  onLoadWorkflow: (definition: string) => void;
  onRunWorkflow: (definition: string) => void;
  onStopWorkflow: () => void;
  executionEvents: ExecutionEvent[];
  executionError: string | null;
}

const WorkbenchContext = createContext<IDEWorkbenchProps | null>(null);
function useWorkbench() {
  const value = useContext(WorkbenchContext);
  if (!value) throw new Error("Workbench panel rendered outside its provider");
  return value;
}

function SceneViewportPanel() {
  const p = useWorkbench();
  return <div className="relative h-full w-full overflow-hidden">
    <div ref={p.sceneContainerRef} className="absolute inset-0 bg-slate-200"/>
    <div className="pointer-events-none absolute top-3 right-4 flex gap-2">
      <span className="rounded border border-white/10 bg-slate-950/55 px-2 py-1 text-[9px] text-white backdrop-blur">3D VIEWPORT</span>
      <span className="rounded border border-white/10 bg-slate-950/55 px-2 py-1 text-[9px] text-white backdrop-blur">Orbit · Pan · Zoom</span>
    </div>
    <div className="pointer-events-none absolute bottom-3 left-4 flex gap-2">
      <span className="rounded border border-white/10 bg-slate-950/55 px-2 py-1 text-[9px] text-white backdrop-blur">WORLD · METRES</span>
      <span className="rounded border border-white/10 bg-slate-950/55 px-2 py-1 text-[9px] text-white backdrop-blur">{p.objectCount} OBJECTS</span>
    </div>
  </div>;
}

interface SavedSkill { id: string; name: string; definition: string; updatedAt: string }
function WorkflowDocumentPanel() {
  const p = useWorkbench();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [skillName, setSkillName] = useState("Pick and place");
  const [savedSkills, setSavedSkills] = useState<SavedSkill[]>(() => {
    try { return JSON.parse(window.localStorage.getItem("robotics-studio.skills") ?? "[]") as SavedSkill[]; }
    catch { return []; }
  });
  const fileRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.skills", JSON.stringify(savedSkills)); }
    catch { /* storage unavailable */ }
  }, [savedSkills]);
  const download = (definition: string, name: string) => {
    const url = URL.createObjectURL(new Blob([definition], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".mdsl";
    a.click();
    URL.revokeObjectURL(url);
  };
  const save = () => {
    const name = skillName.trim();
    if (!name || !p.workflowDraft.trim()) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    setSavedSkills(current => [{ id, name, definition: p.workflowDraft, updatedAt: new Date().toISOString() }, ...current.filter(item => item.id !== id)]);
  };
  const subtle = p.dark ? "text-slate-400" : "text-slate-500";
  const input = p.dark ? "bg-[#0d1016] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  const line = p.dark ? "border-white/10" : "border-slate-200";
  return <div className={"flex h-full min-h-0 flex-col " + (p.dark ? "bg-[#11151c] text-slate-100" : "bg-white text-slate-800")}>
    <div className={"flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 " + line}>
      <div className="min-w-0"><div className="flex items-center gap-2 text-[11px] font-semibold"><Braces size={14} className="text-indigo-500"/> Manipulation workflow</div><div className={"mt-0.5 text-[9px] " + subtle}>Mistreevous · behavior tree · editable skill definition</div></div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button onClick={() => setSourceOpen(v => !v)} className={"rounded border px-2.5 py-1.5 text-[10px] " + input}>{sourceOpen ? "Visual tree" : "MDSL source"}</button>
        <button onClick={() => p.onWorkflowDraftChange(PRIMITIVE_ACTION_EXAMPLE_TREE)} className="px-2 py-1.5 text-[10px] text-indigo-500">Example</button>
      </div>
    </div>
    {p.workflowNotice && <div className={"mx-4 mt-3 rounded border px-3 py-2 text-[10px] " + (p.dark ? "border-indigo-400/20 bg-indigo-400/10 text-indigo-200" : "border-indigo-200 bg-indigo-50 text-indigo-700")}>{p.workflowNotice}</div>}
    <div className="min-h-0 flex-1 p-3">
      <BehaviorTreeEditor value={p.workflowDraft} actions={ROBOT_ACTION_CATALOG} onChange={p.onWorkflowDraftChange} dark={p.dark} disabled={p.workflowRunning} showSource={sourceOpen} onToggleSource={() => setSourceOpen(v => !v)}/>
    </div>
    <div className={"shrink-0 border-t px-3 py-2.5 " + line}>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => p.onLoadWorkflow(p.workflowDraft)} disabled={p.workflowRunning} className={"rounded border px-3 py-2 text-[10px] font-semibold disabled:opacity-40 " + input}><Save size={12} className="mr-1 inline"/>Validate & load</button>
        {p.workflowRunning ? <button onClick={p.onStopWorkflow} className="rounded bg-rose-600 px-3 py-2 text-[10px] text-white"><CircleStop size={12} className="mr-1 inline"/>Stop</button> : <button onClick={() => p.onRunWorkflow(p.workflowDraft)} className="rounded bg-indigo-600 px-3 py-2 text-[10px] text-white"><Play size={12} className="mr-1 inline"/>Run workflow</button>}
        <div className="flex-1"/>
        <input value={skillName} onChange={e => setSkillName(e.target.value)} placeholder="Skill name" className={"min-w-28 rounded border px-2 py-2 text-[10px] " + input}/>
        <button onClick={save} className={"rounded border px-2.5 py-2 text-[10px] " + input}>Save skill</button>
        <button onClick={() => download(p.workflowDraft, skillName || "workflow")} className={"rounded border px-2.5 py-2 text-[10px] " + input}><Download size={12} className="mr-1 inline"/>Export</button>
        <button onClick={() => fileRef.current?.click()} className={"rounded border px-2.5 py-2 text-[10px] " + input}><Upload size={12} className="mr-1 inline"/>Import</button>
        <input ref={fileRef} type="file" accept=".mdsl,.txt" className="hidden" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; p.onWorkflowDraftChange(await file.text()); setSkillName(file.name.replace(/\.(mdsl|txt)$/i, "")); e.target.value = ""; }}/>
      </div>
      <div className="mt-2 flex min-w-0 items-center gap-2 overflow-x-auto">
        <span className={"shrink-0 text-[9px] uppercase tracking-wider " + subtle}>Library</span>
        {savedSkills.length ? savedSkills.map(skill => <div key={skill.id} className={"flex shrink-0 items-center gap-1 border-l pl-2 " + line}>
          <button title="Open saved skill" onClick={() => { setSkillName(skill.name); p.onWorkflowDraftChange(skill.definition); setSourceOpen(false); }} className="max-w-36 truncate text-[10px] hover:text-indigo-500">{skill.name}</button>
          <button title="Export skill" onClick={() => download(skill.definition, skill.name)} className={"px-1 text-[9px] " + subtle}><Download size={11}/></button>
          <button title="Delete skill" onClick={() => setSavedSkills(current => current.filter(item => item.id !== skill.id))} className="px-1 text-[9px] text-rose-500">×</button>
        </div>) : <span className={"text-[9px] " + subtle}>No saved skills yet.</span>}
      </div>
    </div>
  </div>;
}

function MjcfDocumentPanel() {
  const p = useWorkbench();
  const [draft, setDraft] = useState(p.sceneXml);
  useEffect(() => setDraft(p.sceneXml), [p.sceneXml]);
  const dark = p.dark;
  const input = dark ? "bg-[#0d1016] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  const line = dark ? "border-white/10" : "border-slate-200";
  const subtle = dark ? "text-slate-400" : "text-slate-500";
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([draft], { type: "application/xml" }));
    const a = document.createElement("a"); a.href = url; a.download = "scene.xml"; a.click(); URL.revokeObjectURL(url);
  };
  return <div className={"flex h-full min-h-0 flex-col " + (dark ? "bg-[#0b0e13] text-slate-100" : "bg-white text-slate-800")}>
    <div className={"flex shrink-0 items-center justify-between border-b px-4 py-2 " + line}>
      <div className="flex items-center gap-2"><FileCode2 size={14} className="text-indigo-500"/><b className="text-[11px]">scene.xml</b><span className={"text-[9px] " + subtle}>MuJoCo MJCF · metres · Z-up</span></div>
      <div className="flex gap-1.5">
        <button onClick={() => setDraft(p.sceneXml)} className={"rounded border px-2.5 py-1.5 text-[10px] " + input}>Revert</button>
        <button onClick={exportFile} className={"rounded border px-2.5 py-1.5 text-[10px] " + input}><Download size={12} className="mr-1 inline"/>Export</button>
        <button onClick={() => p.onReloadScene(draft)} disabled={!draft.trim() || draft === p.sceneXml} className="rounded bg-indigo-600 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">Apply & recompile</button>
      </div>
    </div>
    <textarea value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} className={"min-h-0 flex-1 resize-none p-5 font-mono text-[11px] leading-relaxed outline-none " + (dark ? "bg-[#0b0e13] text-sky-200" : "bg-[#fbfcfe] text-slate-800")}/>
    <div className={"flex h-7 shrink-0 items-center justify-between border-t px-3 text-[9px] " + line + " " + subtle}><span>Changes remain local until recompiled</span><span>{draft.split("\n").length} lines · {draft.length} chars</span></div>
  </div>;
}

function ConsolePanel() {
  const p = useWorkbench();
  const events = [...p.executionEvents].reverse().slice(0, 100);
  const subtle = p.dark ? "text-slate-400" : "text-slate-500";
  return <div className={"flex h-full min-h-0 flex-col " + (p.dark ? "bg-[#11151c] text-slate-100" : "bg-white text-slate-800")}>
    <div className={"flex h-8 shrink-0 items-center justify-between border-b px-3 " + (p.dark ? "border-white/10" : "border-slate-200")}>
      <div className="flex items-center gap-2 text-[10px] font-semibold"><Activity size={12} className="text-indigo-500"/> EXECUTION CONSOLE <span className={"font-normal " + subtle}>{p.executionEvents.length} events</span></div>
      <span className={"text-[9px] " + (p.workflowRunning ? "text-amber-500" : "text-emerald-500")}>{p.workflowRunning ? "● RUNNING" : "● IDLE"}</span>
    </div>
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
      {p.executionError && <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[10px] text-rose-500">{p.executionError}</div>}
      {events.length ? events.map(event => <div key={event.id} className={"flex items-start gap-3 rounded px-2 py-1.5 text-[10px] " + (p.dark ? "hover:bg-white/[0.03]" : "hover:bg-slate-50")}>
        <time className={"shrink-0 font-mono " + subtle}>{new Date(event.timestamp).toLocaleTimeString()}</time>
        <span className={"w-28 shrink-0 uppercase text-[8px] " + (event.status === "failed" ? "text-rose-500" : event.status === "succeeded" ? "text-emerald-500" : "text-indigo-500")}>{event.kind} · {event.status}</span>
        <span className="min-w-0 flex-1">{event.message}{event.target && <span className={"ml-2 font-mono " + subtle}>[{event.target.x.toFixed(3)}, {event.target.y.toFixed(3)}, {event.target.z.toFixed(3)}] m</span>}</span>
      </div>) : <div className={"flex h-full items-center justify-center text-[10px] " + subtle}>Waiting for execution events.</div>}
    </div>
  </div>;
}

const dockComponents = {
  scene: SceneViewportPanel,
  workflow: WorkflowDocumentPanel,
  mjcf: MjcfDocumentPanel,
  console: ConsolePanel,
};

export function IDEWorkbench({ context, onReady }: { context: IDEWorkbenchProps; onReady: (event: DockviewReadyEvent) => void }) {
  return <WorkbenchContext.Provider value={context}>
    <DockviewReact
      className="h-full w-full select-text robotics-dockview"
      theme={context.dark ? themeAbyss : themeLight}
      components={dockComponents}
      onReady={onReady}
    />
  </WorkbenchContext.Provider>;
}
