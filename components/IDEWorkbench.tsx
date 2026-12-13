import { createContext, useContext, useEffect, useState } from "react";
import { Activity, Braces, FileCode2, Download } from "lucide-react";
import {
  DockviewReact,
  themeAbyss, themeAbyssSpaced, themeLight, themeLightSpaced, themeDark,
  themeVisualStudio, themeDracula, themeNord, themeNordSpaced,
  themeCatppuccinMocha, themeCatppuccinMochaSpaced, themeMonokai,
  themeSolarizedLight, themeSolarizedLightSpaced, themeGithubDark,
  themeGithubDarkSpaced, themeGithubLight, themeGithubLightSpaced,
  type DockviewReadyEvent,
} from "dockview-react";

export const DOCK_THEMES = {
  abyss: themeAbyss,
  "abyss-spaced": themeAbyssSpaced,
  dark: themeDark,
  light: themeLight,
  "light-spaced": themeLightSpaced,
  "visual-studio": themeVisualStudio,
  dracula: themeDracula,
  nord: themeNord,
  "nord-spaced": themeNordSpaced,
  catppuccin: themeCatppuccinMocha,
  "catppuccin-spaced": themeCatppuccinMochaSpaced,
  monokai: themeMonokai,
  "solarized-light": themeSolarizedLight,
  "solarized-light-spaced": themeSolarizedLightSpaced,
  "github-dark": themeGithubDark,
  "github-dark-spaced": themeGithubDarkSpaced,
  "github-light": themeGithubLight,
  "github-light-spaced": themeGithubLightSpaced,
} as const;
export type DockThemeName = keyof typeof DOCK_THEMES;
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

function WorkflowDocumentPanel() {
  const p = useWorkbench();
  const [sourceOpen, setSourceOpen] = useState(false);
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
      theme={context.theme}
      components={dockComponents}
      onReady={onReady}
    />
  </WorkbenchContext.Provider>;
}
