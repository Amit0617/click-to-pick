import { Activity, Bot, Braces, CircleStop, FlaskConical, Gauge, Play, Radio, RotateCcw, Save, Terminal, Workflow, Wrench, Wifi, WifiOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ROBOT_ACTION_CATALOG, PRIMITIVE_ACTION_EXAMPLE_TREE } from "../behavior/defaultPickAndPlace";
import type { ExecutionEvent } from "../MujocoSim";
import type { TrialResult } from "../testing/TrialRunner";

export type WorkspaceTab = "overview" | "workcell" | "workflow" | "experiments" | "hardware" | "console";
interface WorkspaceObject { bodyId: number; name: string; position: { x: number; y: number; z: number } }
interface SavedSkill { id: string; name: string; definition: string; updatedAt: string }
interface RoboticsIDEProps {
  isDarkMode: boolean; isPaused: boolean; speedMultiplier: number; onSpeedChange: (speed: number) => void; onTogglePause: () => void; onReset: () => void;
  onOpenTargeting: () => void; onRefreshObjects: () => void; onExportWorkcell: () => void; objects: WorkspaceObject[];
  workflowRunning: boolean; workflowDraft: string; workflowNotice: string | null; onWorkflowDraftChange: (value: string) => void;
  onLoadWorkflow: (definition: string) => void; onRunWorkflow: (definition: string) => void; onStopWorkflow: () => void;
  executionEvents: ExecutionEvent[]; executionError: string | null;
  onRunTrials: () => void; trialStatus: string | null; trialSummary: string | null;
  trialResults: TrialResult[]; onExportTrials: () => void; isRunningTrials: boolean;
}
const NAV = [
  { id: "overview" as const, label: "Overview", icon: Gauge },
  { id: "workcell" as const, label: "Workcell", icon: Wrench },
  { id: "workflow" as const, label: "Workflows", icon: Workflow },
  { id: "experiments" as const, label: "Experiments", icon: FlaskConical },
  { id: "hardware" as const, label: "Hardware", icon: Wifi },
  { id: "console" as const, label: "Console", icon: Terminal },
];
export function RoboticsIDE(p: RoboticsIDEProps) {
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [showActions, setShowActions] = useState(false);
  const rosSocket = useRef<WebSocket | null>(null);
  const workflowFileRef = useRef<HTMLInputElement | null>(null);
  const [rosEndpoint, setRosEndpoint] = useState(() => {
    try { return window.localStorage.getItem("robotics-studio.rosbridge") ?? "ws://localhost:9090"; }
    catch { return "ws://localhost:9090"; }
  });
  const [rosStatus, setRosStatus] = useState<"disconnected" | "connecting" | "connected" | "error">("disconnected");
  const [rosError, setRosError] = useState<string | null>(null);
  const [jointTelemetry, setJointTelemetry] = useState<{ names: string[]; positions: number[]; receivedAt: number } | null>(null);
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.rosbridge", rosEndpoint); } catch { /* storage unavailable */ }
  }, [rosEndpoint]);
  useEffect(() => () => { rosSocket.current?.close(); }, []);
  const connectRosbridge = () => {
    rosSocket.current?.close();
    setRosError(null);
    setRosStatus("connecting");
    try {
      const socket = new WebSocket(rosEndpoint);
      rosSocket.current = socket;
      socket.onopen = () => {
        if (rosSocket.current !== socket) return;
        setRosStatus("connected");
        socket.send(JSON.stringify({ op: "subscribe", topic: "/joint_states", type: "sensor_msgs/msg/JointState", throttle_rate: 100 }));
      };
      socket.onmessage = message => {
        if (rosSocket.current !== socket) return;
        try {
          const payload = JSON.parse(String(message.data));
          const msg = payload?.msg;
          if (payload?.topic === "/joint_states" && Array.isArray(msg?.name) && Array.isArray(msg?.position)) {
            setJointTelemetry({ names: msg.name.map(String), positions: msg.position.map(Number), receivedAt: Date.now() });
          }
        } catch { /* Ignore non-JSON bridge messages. */ }
      };
      socket.onerror = () => {
        if (rosSocket.current === socket) {
          setRosStatus("error");
          setRosError("WebSocket connection failed. Check the ROS 2 rosbridge server and endpoint.");
        }
      };
      socket.onclose = () => {
        if (rosSocket.current === socket) {
          rosSocket.current = null;
          setRosStatus("disconnected");
        }
      };
    } catch (error) {
      setRosStatus("error");
      setRosError(error instanceof Error ? error.message : String(error));
    }
  };
  const disconnectRosbridge = () => {
    const socket = rosSocket.current;
    rosSocket.current = null;
    socket?.close();
    setRosStatus("disconnected");
  };
  const [skillName, setSkillName] = useState("Pick and place");
  const [savedSkills, setSavedSkills] = useState<SavedSkill[]>(() => {
    try { return JSON.parse(window.localStorage.getItem("robotics-studio.skills") ?? "[]") as SavedSkill[]; }
    catch { return []; }
  });
  useEffect(() => {
    try { window.localStorage.setItem("robotics-studio.skills", JSON.stringify(savedSkills)); } catch { /* storage unavailable */ }
  }, [savedSkills]);
  const saveSkill = () => {
    const name = skillName.trim();
    if (!name || !p.workflowDraft.trim()) return;
    const skill: SavedSkill = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, definition: p.workflowDraft, updatedAt: new Date().toISOString() };
    setSavedSkills(current => [skill, ...current.filter(item => item.id !== skill.id)]);
  };
  const exportWorkflow = () => {
    const blob = new Blob([p.workflowDraft], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (skillName.trim() || "workflow").toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".mdsl";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const actionSnippets: Record<string, string> = {
    MoveToPose: "action [MoveToPose, 0.35, 0.0, 0.45, 1.5]",
    MoveToHome: "action [MoveToHome, 2]",
    OpenGripper: "action [OpenGripper, 0.5]",
    CloseGripper: "action [CloseGripper, 0.5]",
    Wait: "action [Wait, 1]",
    BeginGraspVerification: "action [BeginGraspVerification, 1]",
    VerifyGrasp: "action [VerifyGrasp, 1, 0.015, 0.1]",
    VerifyObjectRetained: "action [VerifyObjectRetained, 1, 0.015]",
  };
  const theme = p.isDarkMode ? "bg-slate-950/95 border-white/10 text-slate-100" : "bg-white/95 border-slate-200 text-slate-800";
  const surface = p.isDarkMode ? "bg-white/5 border-white/10" : "bg-slate-50 border-slate-200";
  const muted = p.isDarkMode ? "text-slate-400" : "text-slate-500";
  const events = useMemo(() => [...p.executionEvents].reverse().slice(0, 30), [p.executionEvents]);
  const insertAction = (name: string) => {
    const trimmed = p.workflowDraft.trimEnd();
    const next = trimmed.endsWith("}") ? trimmed.slice(0, -1).trimEnd() + "\n    action [" + name + "]\n}" : trimmed + "\n    action [" + name + "]";
    p.onWorkflowDraftChange(next);
  };
  return <div className="absolute inset-0 z-30 pointer-events-none">
    <header className={"pointer-events-auto absolute top-3 left-3 right-3 h-12 rounded-xl border backdrop-blur-xl shadow-lg flex items-center justify-between px-3 " + theme}>
      <div className="flex items-center gap-3"><div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center"><Bot size={16}/></div><div className="leading-tight"><div className="text-xs font-bold tracking-wide">ROBOTICS STUDIO</div><div className={"text-[9px] " + muted}>Simulation workspace · Local session</div></div><span className={"hidden sm:inline text-[10px] ml-3 " + muted}>{p.workflowRunning ? "● Execution active" : "● Ready"}</span></div>
      <div className="flex items-center gap-1.5"><select aria-label="Simulation speed" value={p.speedMultiplier} onChange={e => p.onSpeedChange(Number(e.target.value))} className={"hidden sm:block px-2 py-1.5 rounded-lg text-[10px] border " + surface}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={20}>20×</option></select><button onClick={p.onTogglePause} className={"px-2.5 py-1.5 rounded-lg text-[10px] font-semibold border " + surface}>{p.isPaused ? "Resume" : "Pause"}</button><button onClick={p.onReset} className={"p-1.5 rounded-lg border " + surface} title="Reset simulation"><RotateCcw size={14}/></button><span className={"hidden md:inline text-[9px] ml-2 " + muted}>MUJOCO WASM</span></div>
    </header>
    <nav className={"pointer-events-auto absolute top-[4.25rem] left-3 bottom-20 w-12 rounded-xl border backdrop-blur-xl shadow-lg p-1.5 flex flex-col gap-1 " + theme}>
      {NAV.map(n => { const Icon = n.icon; return <button key={n.id} onClick={() => setTab(n.id)} title={n.label} className={"h-9 rounded-lg flex items-center justify-center " + (tab === n.id ? "bg-indigo-600 text-white" : muted + " hover:bg-slate-500/10")}><Icon size={16}/></button>; })}
      <div className="flex-1"/><div className={"text-[8px] text-center " + muted}>v0.1</div>
    </nav>
    <section className={"pointer-events-auto absolute top-[4.25rem] left-[4.25rem] bottom-20 w-[min(360px,calc(100vw-5.5rem))] rounded-xl border backdrop-blur-xl shadow-2xl overflow-hidden flex flex-col " + theme}>
      <div className={"h-10 shrink-0 px-3 flex items-center justify-between border-b " + (p.isDarkMode ? "border-white/10" : "border-slate-200")}><span className="text-[10px] font-bold uppercase tracking-widest">{NAV.find(n => n.id === tab)?.label}</span><span className={"text-[9px] " + muted}>Workspace</span></div>
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3 text-xs">
        {tab === "overview" && <>
          <div className={"p-3 rounded-xl border " + surface}><div className="flex items-center gap-2 mb-2"><Bot size={15} className="text-indigo-500"/><b>Simulation runtime</b></div><div className="grid grid-cols-2 gap-2"><div><div className={muted}>Physics</div><b>MuJoCo WASM</b></div><div><div className={muted}>Renderer</div><b>Three.js</b></div><div><div className={muted}>Workflow engine</div><b>Mistreevous</b></div><div><div className={muted}>Execution</div><b>{p.workflowRunning ? "Running" : "Idle"}</b></div></div></div>
          <div className={"p-3 rounded-xl border " + surface}><b>Quick actions</b><div className="grid grid-cols-2 gap-2 mt-2"><button onClick={p.onOpenTargeting} className="p-2 rounded-lg bg-indigo-600 text-white font-semibold">Target objects</button><button onClick={() => setTab("workflow")} className={"p-2 rounded-lg border " + theme}>Edit workflow</button><button onClick={() => setTab("workcell")} className={"p-2 rounded-lg border " + theme}>Inspect workcell</button><button onClick={() => setTab("console")} className={"p-2 rounded-lg border " + theme}>Open console</button></div></div>
          <div className={"p-3 rounded-xl border " + surface}><b>System status</b><div className={"flex justify-between py-1 " + muted}><span>Simulation</span><span className="text-emerald-500">Initialized</span></div><div className={"flex justify-between py-1 " + muted}><span>Robot profile</span><span>Franka Panda</span></div><div className={"flex justify-between py-1 " + muted}><span>Execution history</span><span>{p.executionEvents.length} events</span></div></div>
        </>}
        {tab === "workcell" && <>
          <div className="flex items-center justify-between"><div><b>Scene objects</b><p className={"text-[10px] " + muted}>MuJoCo world-frame body coordinates</p></div><div className="flex gap-1"><button onClick={p.onRefreshObjects} className="px-2 py-1.5 rounded-lg bg-indigo-600 text-white text-[10px] font-semibold">Read scene</button><button onClick={p.onExportWorkcell} className={"px-2 py-1.5 rounded-lg border text-[10px] " + surface}>Export JSON</button></div></div>
          <div className={"rounded-xl border overflow-hidden " + surface}><div className={"grid grid-cols-[1fr_42px_42px_42px] gap-1 px-2 py-2 text-[9px] uppercase " + muted}><span>Object</span><span>X</span><span>Y</span><span>Z</span></div>{p.objects.length ? p.objects.map(o => <div key={o.bodyId} className={"grid grid-cols-[1fr_42px_42px_42px] gap-1 px-2 py-2 border-t font-mono text-[9px] " + (p.isDarkMode ? "border-white/5" : "border-slate-200")}><span className="truncate font-sans font-semibold">{o.name}<small className={"block " + muted}>body {o.bodyId}</small></span><span>{o.position.x.toFixed(2)}</span><span>{o.position.y.toFixed(2)}</span><span>{o.position.z.toFixed(2)}</span></div>) : <p className={"p-4 text-center " + muted}>No scene snapshot loaded. Read scene to inspect cube bodies.</p>}</div>
          <div className={"p-3 rounded-xl border " + surface}><b>Robot configuration</b><div className="mt-2 space-y-1 text-[10px]"><div className="flex justify-between"><span className={muted}>Manipulator</span><b>Franka Panda · 7 DOF</b></div><div className="flex justify-between"><span className={muted}>End effector</span><b>Parallel-jaw gripper</b></div><div className="flex justify-between"><span className={muted}>IK backend</span><b>Analytical solver</b></div><div className="flex justify-between"><span className={muted}>Scene objects</span><b>{p.objects.length} detected</b></div></div></div><div className={"p-3 rounded-xl border " + surface}><b>Workcell model</b><p className={"mt-1 text-[10px] leading-relaxed " + muted}>Objects are identified by stable MuJoCo body IDs for this simulation session. Current edits use the live physics scene; persistent geometry and fixture authoring is the next scene-model layer.</p></div>
        </>}
        {tab === "workflow" && <>
          {p.workflowNotice && <div className={"p-2 rounded-lg border text-[10px] " + (p.isDarkMode ? "border-indigo-400/20 bg-indigo-400/10 text-indigo-200" : "border-indigo-200 bg-indigo-50 text-indigo-700")}>{p.workflowNotice}</div>}
          <div className="flex items-center justify-between"><div><b>Behavior tree definition</b><p className={"text-[10px] " + muted}>Mistreevous MDSL · Autosaved locally</p></div><button onClick={() => p.onWorkflowDraftChange(PRIMITIVE_ACTION_EXAMPLE_TREE)} className={"text-[10px] px-2 py-1 rounded border " + surface}>Load example</button></div>
          <div className="flex gap-2"><input value={skillName} onChange={e => setSkillName(e.target.value)} placeholder="Skill name" className={"min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-[10px] " + surface}/><button onClick={saveSkill} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[10px] font-semibold">Save skill</button><button onClick={exportWorkflow} className={"px-2 py-1.5 rounded-lg border text-[10px] " + surface}>Export</button><button onClick={() => workflowFileRef.current?.click()} className={"px-2 py-1.5 rounded-lg border text-[10px] " + surface}>Import</button><input ref={workflowFileRef} type="file" accept=".mdsl,.txt" className="hidden" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; p.onWorkflowDraftChange(await file.text()); setSkillName(file.name.replace(/\.(mdsl|txt)$/i, "")); e.target.value = ""; }}/></div>
          {savedSkills.length > 0 && <div className={"rounded-lg border p-2 " + surface}><div className={"text-[9px] uppercase tracking-wider mb-1 " + muted}>Skill library · {savedSkills.length}</div><div className="space-y-1 max-h-24 overflow-y-auto">{savedSkills.map(skill => <div key={skill.id} className="flex items-center gap-2"><button onClick={() => { setSkillName(skill.name); p.onWorkflowDraftChange(skill.definition); }} className="min-w-0 flex-1 text-left text-[10px] truncate hover:text-indigo-500">{skill.name}</button><button onClick={() => setSavedSkills(current => current.filter(item => item.id !== skill.id))} className="text-[9px] text-rose-500">Delete</button></div>)}</div></div>}
          <textarea value={p.workflowDraft} onChange={e => p.onWorkflowDraftChange(e.target.value)} spellCheck={false} className={"w-full h-64 resize-y rounded-xl border p-3 font-mono text-[10px] leading-relaxed outline-none focus:ring-2 focus:ring-indigo-500/30 " + (p.isDarkMode ? "bg-black/50 border-white/10 text-emerald-200" : "bg-slate-950 border-slate-800 text-emerald-300")}/>
          <div className="flex gap-2"><button onClick={() => p.onLoadWorkflow(p.workflowDraft)} disabled={p.workflowRunning} className="flex-1 p-2 rounded-lg border border-indigo-500/30 text-indigo-500 font-semibold disabled:opacity-40"><Save size={13} className="inline mr-1"/>Load</button>{p.workflowRunning ? <button onClick={p.onStopWorkflow} className="flex-1 p-2 rounded-lg bg-rose-600 text-white font-semibold"><CircleStop size={13} className="inline mr-1"/>Stop</button> : <button onClick={() => p.onRunWorkflow(p.workflowDraft)} className="flex-1 p-2 rounded-lg bg-indigo-600 text-white font-semibold"><Play size={13} className="inline mr-1"/>Deploy & Run</button>}</div>
          <div className={"rounded-xl border p-3 " + surface}><button onClick={() => setShowActions(v => !v)} className="w-full flex justify-between items-center font-bold"><span><Braces size={13} className="inline mr-1"/>Action catalog</span><span>{showActions ? "−" : "+"}</span></button>{showActions && <div className="mt-2 space-y-2">{ROBOT_ACTION_CATALOG.map(a => <button key={a.name} onClick={() => insertAction(a.name)} className="block text-left w-full p-2 rounded-lg hover:bg-indigo-500/10"><b className="text-indigo-500">{a.name}</b><span className={"block text-[9px] " + muted}>{a.description}</span></button>)}</div>}</div>
          <p className={"text-[9px] leading-relaxed " + muted}>Deploy validates and loads the definition before starting it. Invalid drafts do not replace the active workflow.</p>
        </>}
        {tab === "experiments" && <>
          <div className={"p-3 rounded-xl border " + surface}><div className="flex items-center gap-2 mb-1"><FlaskConical size={15} className="text-indigo-500"/><b>Ground-truth benchmark</b></div><p className={"text-[10px] leading-relaxed " + muted}>Five sequential trials using MuJoCo cube positions and the same pick-height contract as visual targeting.</p><button onClick={p.onRunTrials} disabled={p.isRunningTrials} className="mt-3 w-full p-2.5 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50">{p.isRunningTrials ? "Running trials…" : "Run 5 trials"}</button>{p.trialStatus && <p className={"mt-2 text-[10px] " + muted}>{p.trialStatus}</p>}{p.trialSummary && <p className="mt-2 text-[10px] font-semibold">{p.trialSummary}</p>}{p.trialResults.length > 0 && <><div className="mt-3 space-y-1">{p.trialResults.map(result => <div key={result.trial} className="flex justify-between text-[10px]"><span>Trial {result.trial}</span><span className={result.success ? "text-emerald-500" : "text-rose-500"}>{result.success ? "Passed" : "Failed"} · {(result.durationMs / 1000).toFixed(1)}s</span></div>)}</div><button onClick={p.onExportTrials} className="mt-3 w-full p-2 rounded-lg border border-indigo-500/30 text-indigo-500 font-semibold">Export CSV</button></>}</div>
          <div className={"p-3 rounded-xl border " + surface}><b>Experiment design</b><p className={"mt-1 text-[10px] leading-relaxed " + muted}>Per-run seed control, metric export, model matrices, and unattended regression scheduling are next on the roadmap.</p></div>
        </>}
        {tab === "hardware" && <>
          <div className={"p-3 rounded-xl border " + surface}>
            <div className="flex items-center justify-between"><div className="flex items-center gap-2"><Wifi size={15} className="text-indigo-500"/><b>ROS 2 telemetry bridge</b></div><span className={rosStatus === "connected" ? "text-emerald-500" : rosStatus === "error" ? "text-rose-500" : muted}>{rosStatus}</span></div>
            <p className={"mt-2 text-[10px] leading-relaxed " + muted}>Read-only connection over rosbridge WebSocket. This panel subscribes to joint states; it does not publish motion or actuator commands.</p>
            <label className={"block mt-3 mb-1 text-[9px] uppercase tracking-wider " + muted}>WebSocket endpoint</label>
            <input value={rosEndpoint} onChange={e => setRosEndpoint(e.target.value)} disabled={rosStatus === "connected" || rosStatus === "connecting"} spellCheck={false} className={"w-full rounded-lg border px-2 py-2 text-[10px] font-mono " + surface}/>
            <div className="flex gap-2 mt-2">{rosStatus === "connected" ? <button onClick={disconnectRosbridge} className="flex-1 p-2 rounded-lg bg-rose-600 text-white font-semibold"><WifiOff size={13} className="inline mr-1"/>Disconnect</button> : <button onClick={connectRosbridge} disabled={rosStatus === "connecting" || !rosEndpoint.trim()} className="flex-1 p-2 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50"><Wifi size={13} className="inline mr-1"/>Connect</button>}</div>
            {rosError && <p className="mt-2 text-[10px] text-rose-500">{rosError}</p>}
          </div>
          <div className={"p-3 rounded-xl border " + surface}>
            <div className="flex items-center justify-between"><b>Joint state stream</b><span className={"text-[9px] " + muted}>{jointTelemetry ? new Date(jointTelemetry.receivedAt).toLocaleTimeString() : "No messages"}</span></div>
            {jointTelemetry ? <div className="mt-2 space-y-1">{jointTelemetry.names.map((name, index) => <div key={name + index} className="flex justify-between gap-2 text-[10px]"><span className={muted}>{name}</span><span className="font-mono">{Number.isFinite(jointTelemetry.positions[index]) ? jointTelemetry.positions[index].toFixed(3) + " rad" : "—"}</span></div>)}</div> : <p className={"mt-2 text-[10px] " + muted}>Connect to rosbridge and publish sensor_msgs/msg/JointState on /joint_states to see live joint telemetry.</p>}
          </div>
          <div className={"p-3 rounded-xl border " + surface}><b>Hardware safety boundary</b><p className={"mt-1 text-[10px] leading-relaxed " + muted}>This first bridge is intentionally telemetry-only. Hardware motion requires a separately designed command adapter with robot-specific limits, enable state, emergency-stop handling, and explicit operator confirmation.</p></div>
        </>}
        {tab === "console" && <><div className="flex items-center justify-between"><b>Execution console</b><span className={muted}>{p.executionEvents.length} retained</span></div>{p.executionError && <div className="p-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-500 text-[10px]">{p.executionError}</div>}{events.length ? events.map(event => <div key={event.id} className={"p-2 rounded-lg border " + surface}><div className="flex justify-between gap-2"><b className={event.status === "failed" ? "text-rose-500" : event.status === "succeeded" ? "text-emerald-500" : "text-indigo-500"}>{event.message}</b><time className={"text-[9px] shrink-0 " + muted}>{new Date(event.timestamp).toLocaleTimeString()}</time></div>{event.target && <div className={"font-mono text-[9px] mt-1 " + muted}>XYZ {event.target.x.toFixed(3)}, {event.target.y.toFixed(3)}, {event.target.z.toFixed(3)} m</div>}{event.details && <div className={"font-mono text-[9px] mt-1 " + muted}>{Object.entries(event.details).map(([k,v]) => k + ": " + v).join(" · ")}</div>}</div>) : <p className={"text-center p-6 " + muted}>No events recorded yet.</p>}</>}
      </div>
      <footer className={"h-7 shrink-0 px-3 border-t flex items-center justify-between text-[9px] " + muted + " " + (p.isDarkMode ? "border-white/10" : "border-slate-200")}><span>Workspace session</span><span className="flex items-center gap-1"><Radio size={10}/> Browser runtime</span></footer>
    </section>
  </div>;
}
