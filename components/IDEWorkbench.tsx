import { createContext, useContext, useEffect, useState } from "react";
import { Activity, Braces, FileCode2, Download } from "lucide-react";
import { DockviewReact, type DockviewReadyEvent } from "dockview-react";
import { DOCK_THEMES, type DockThemeName } from "./dockThemes";
export { DOCK_THEMES };
export type { DockThemeName };
import "dockview-react/dist/styles/dockview.css";
import { BehaviorTreeEditor } from "../packages/behavior-tree-editor/src";
import { PRIMITIVE_ACTION_EXAMPLE_TREE, ROBOT_ACTION_CATALOG } from "../behavior/defaultPickAndPlace";
import type { ExecutionEvent } from "../MujocoSim";

export interface IDEWorkbenchProps {
  dark: boolean;
  theme: (typeof DOCK_THEMES)[DockThemeName];
  sceneContainerRef: (element: HTMLDivElement | null) => void;
  objectCount: number;
  sceneXml: string;
  composedSceneXml: string;
  onReloadScene: (xml: string) => Promise<void>;
  sceneNotice: string | null;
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
    <div ref={p.sceneContainerRef} className="robotics-viewport-bg absolute inset-0"/>
    <div className="pointer-events-none absolute top-3 right-4 flex gap-2">
      <span className="robotics-viewport-chip rounded border px-2 py-1 text-[9px] backdrop-blur">3D VIEWPORT</span>
      <span className="robotics-viewport-chip rounded border px-2 py-1 text-[9px] backdrop-blur">Orbit · Pan · Zoom</span>
    </div>
    <div className="pointer-events-none absolute bottom-3 left-4 flex gap-2">
      <span className="robotics-viewport-chip rounded border px-2 py-1 text-[9px] backdrop-blur">WORLD · METRES</span>
      <span className="robotics-viewport-chip rounded border px-2 py-1 text-[9px] backdrop-blur">{p.objectCount} OBJECTS</span>
    </div>
  </div>;
}

function WorkflowDocumentPanel() {
  const p = useWorkbench();
  const [sourceOpen, setSourceOpen] = useState(false);
  const subtle = "robotics-muted";
  const input = "robotics-control";
  const line = "robotics-border";
  return <div className="robotics-document flex h-full min-h-0 flex-col">
    <div className="robotics-toolbar flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
      <div className="min-w-0"><div className="flex items-center gap-2 text-[11px] font-semibold"><Braces size={14} className="text-indigo-500"/> Manipulation workflow</div><div className={"mt-0.5 text-[9px] " + subtle}>Mistreevous · behavior tree · editable skill definition</div></div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button onClick={() => setSourceOpen(v => !v)} className={"rounded border px-2.5 py-1.5 text-[10px] " + input}>{sourceOpen ? "Visual tree" : "MDSL source"}</button>
        <button onClick={() => p.onWorkflowDraftChange(PRIMITIVE_ACTION_EXAMPLE_TREE)} className="px-2 py-1.5 text-[10px] text-indigo-500">Example</button>
      </div>
    </div>
    {p.workflowNotice && <div className="robotics-notice mx-4 mt-3 rounded border px-3 py-2 text-[10px]">{p.workflowNotice}</div>}
    <div className="min-h-0 flex-1 p-3">
      <BehaviorTreeEditor value={p.workflowDraft} actions={ROBOT_ACTION_CATALOG} onChange={p.onWorkflowDraftChange} dark={p.dark} disabled={p.workflowRunning} showSource={sourceOpen} onToggleSource={() => setSourceOpen(v => !v)}/>
    </div>

  </div>;
}

function MjcfDocumentPanel() {
  const p = useWorkbench();
  const [draft, setDraft] = useState(p.sceneXml);
  const [applying, setApplying] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [view, setView] = useState<"authored" | "composed">("authored");
  useEffect(() => setDraft(p.sceneXml), [p.sceneXml]);
  const input = "robotics-control", line = "robotics-border", subtle = "robotics-muted";
  const dirty = draft !== p.sceneXml, authored = view === "authored";
  const displayValue = authored ? draft : p.composedSceneXml;
  const lineCount = displayValue.split("\n").length;
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([displayValue], { type: "application/xml" }));
    const a = document.createElement("a"); a.href = url; a.download = authored ? "scene-authored.xml" : "scene-composed.xml"; a.click(); URL.revokeObjectURL(url);
  };
  const apply = async () => { setApplying(true); try { await p.onReloadScene(draft); } finally { setApplying(false); } };
  return <div className="robotics-document flex h-full min-h-0 flex-col">
    <div className="robotics-toolbar flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
      <div className="min-w-0"><div className="flex items-center gap-2"><FileCode2 size={14} className="text-indigo-500"/><b className="text-[11px]">{authored ? "scene.xml" : "scene.composed.xml"}</b><span className={"text-[9px] " + subtle}>{authored ? "AUTHORED MJCF" : "GENERATED MJCF"}</span>{authored && <span className={"text-[9px] " + (dirty ? "text-amber-500" : "text-emerald-500")}>{dirty ? "● Modified" : "● Applied"}</span>}</div><div className={"mt-0.5 text-[9px] " + subtle}>{authored ? "Editable source · generated components excluded" : "Read-only compile input · authored source plus generated components"}</div></div>
      <div className="flex shrink-0 items-center gap-1.5">
        <div className={"flex rounded-md border p-0.5 " + line}>
          <button onClick={() => setView("authored")} className={"rounded px-2 py-1 text-[9px] " + (authored ? "bg-indigo-600 text-white" : subtle)}>Authored</button>
          <button onClick={() => setView("composed")} className={"rounded px-2 py-1 text-[9px] " + (!authored ? "bg-indigo-600 text-white" : subtle)}>Composed</button>
        </div>
        {authored && <button onClick={() => setDraft(p.sceneXml)} disabled={!dirty || applying} className={"rounded border px-2.5 py-1.5 text-[10px] disabled:opacity-40 " + input}>Revert</button>}
        <button onClick={exportFile} disabled={!displayValue.trim()} className={"rounded border px-2.5 py-1.5 text-[10px] disabled:opacity-40 " + input}><Download size={12} className="mr-1 inline"/>Export</button>
        {authored && <button onClick={apply} disabled={!dirty || !draft.trim() || applying || p.workflowRunning} className="rounded bg-indigo-600 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">{applying ? "Compiling…" : "Apply"}</button>}
      </div>
    </div>
    {p.sceneNotice && <div className={"shrink-0 border-b px-4 py-2 text-[10px] " + (p.sceneNotice.startsWith("Apply failed") || p.sceneNotice.startsWith("Composition failed") ? "text-rose-500" : subtle)}>{p.sceneNotice}</div>}
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div aria-hidden="true" className={"w-12 shrink-0 overflow-hidden border-r py-4 text-right font-mono text-[11px] leading-[1.65] " + line + " " + subtle} style={{ transform: `translateY(-${scrollTop}px)` }}>
        {Array.from({ length: lineCount }, (_, index) => <div key={index} className="px-2">{index + 1}</div>)}
      </div>
      <textarea aria-label={authored ? "Authored MJCF source editor" : "Composed MJCF preview"} value={displayValue} onChange={event => authored && setDraft(event.target.value)} readOnly={!authored} onScroll={event => setScrollTop(event.currentTarget.scrollTop)} spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off" wrap="off" className={"robotics-code-editor min-h-0 min-w-0 flex-1 resize-none overflow-auto px-4 py-4 font-mono text-[11px] leading-[1.65] outline-none whitespace-pre " + (!authored ? "opacity-80" : "")}/>
    </div>
    <div className={"flex h-7 shrink-0 items-center justify-between border-t px-3 text-[9px] " + line + " " + subtle}><span>{authored ? (dirty ? "Unapplied authored changes · current simulation is unchanged" : "Generated components are composed at compile time") : "Read-only output · do not edit generated component blocks here"}</span><span>{lineCount} lines · {displayValue.length.toLocaleString()} chars</span></div>
  </div>;
}
function ConsolePanel() {
  const p = useWorkbench();
  const events = [...p.executionEvents].reverse().slice(0, 100);
  const subtle = "robotics-muted";
  return <div className="robotics-document flex h-full min-h-0 flex-col">
    <div className="robotics-toolbar flex h-8 shrink-0 items-center justify-between border-b px-3">
      <div className="flex items-center gap-2 text-[10px] font-semibold"><Activity size={12} className="text-indigo-500"/> EXECUTION CONSOLE <span className={"font-normal " + subtle}>{p.executionEvents.length} events</span></div>
      <span className={"text-[9px] " + (p.workflowRunning ? "text-amber-500" : "text-emerald-500")}>{p.workflowRunning ? "● RUNNING" : "● IDLE"}</span>
    </div>
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
      {p.executionError && <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[10px] text-rose-500">{p.executionError}</div>}
      {events.length ? events.map(event => <div key={event.id} className={"flex items-start gap-3 rounded px-2 py-1.5 text-[10px] " + "hover:bg-[var(--app-hover)]"}>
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
      theme={context.theme}
      components={dockComponents}
      onReady={onReady}
    />
  </WorkbenchContext.Provider>;
}
