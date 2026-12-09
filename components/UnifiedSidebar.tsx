import { Check, ChevronDown, Crosshair, Loader2, MousePointer2, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { DetectedItem, DetectType, LogEntry } from "../types";
import type { ExecutionEvent } from "../MujocoSim";

interface UnifiedSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onSend: (prompt: string, type: DetectType, temperature: number, enableThinking: boolean, modelId: string) => void;
  onPickup: () => void;
  onClickToPick?: (selectedType?: DetectType) => void;
  onGroundTruth?: () => void;
  isLoading: boolean;
  hasDetectedItems: boolean;
  logs: LogEntry[];
  onOpenLog: (log: LogEntry) => void;
  isDarkMode: boolean;
  isPickingUp?: boolean;
  playbackSpeed?: number;
  executionSnapshot?: {
    state: unknown; isRunning: boolean; nodes: unknown;
    action: { name: string; status: "running" | "succeeded" | "failed"; target?: { x: number; y: number; z: number }; startedAt: number; finishedAt?: number } | null;
    events: ExecutionEvent[]; legacyStep: { index: number; name: string } | null;
    motionActive: boolean; gripperActive: boolean; waitActive: boolean; error: string | null;
  } | null;
}

/** Small source picker. Target acquisition is intentionally separate from execution controls. */
export function UnifiedSidebar({ isOpen, onClose, onSend, onClickToPick, onGroundTruth, isLoading, hasDetectedItems, isDarkMode }: UnifiedSidebarProps) {
  const [targetMode, setTargetMode] = useState("click-to-pick");
  const [prompt, setPrompt] = useState("red cubes");
  const [type, setType] = useState<DetectType>("Points");
  if (!isOpen) return null;
  const isClick = targetMode === "click-to-pick";
  const isGroundTruth = targetMode === "ground-truth";
  const isAi = !isClick && !isGroundTruth;
  const panel = isDarkMode ? "bg-[#171a21] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  const input = isDarkMode ? "bg-[#0d1016] border-white/10 text-slate-100" : "bg-white border-slate-200 text-slate-800";
  return <section className={"absolute z-40 top-16 right-4 w-[320px] max-w-[calc(100%-2rem)] rounded-xl border shadow-2xl overflow-hidden " + panel}>
    <header className={"h-11 px-3 flex items-center justify-between border-b " + (isDarkMode ? "border-white/10 bg-white/[0.03]" : "border-slate-200 bg-slate-50")}>
      <div className="flex items-center gap-2 text-[11px] font-semibold"><Crosshair size={14} className="text-indigo-500"/> Target source</div>
      <button onClick={onClose} title="Close" className="p-1 rounded hover:bg-slate-500/10"><X size={14}/></button>
    </header>
    <div className="p-3 space-y-3">
      <label className="block text-[9px] font-semibold uppercase tracking-wider text-slate-500">Selection provider
        <span className="relative block mt-1.5">
          <select value={targetMode} onChange={e => setTargetMode(e.target.value)} className={"w-full appearance-none rounded-md border px-2.5 py-2 pr-8 text-[10px] " + input}>
            <option value="click-to-pick">Click-to-Pick</option>
            <option value="ground-truth">Ground Truth</option>
            <option value="gemini-robotics-er-2-preview">Gemini Robotics ER</option>
            <option value="gemini-flash-latest">Gemini Vision</option>
          </select><ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-500"/>
        </span>
      </label>
      {isClick && <div className="space-y-2">
        <div className="text-[10px] text-slate-500">Choose how to mark objects in the top-down scene.</div>
        <div className="grid grid-cols-2 gap-1">
          {(["Points","2D bounding boxes"] as DetectType[]).map(value => <button key={value} onClick={() => setType(value)} className={"rounded-md border px-2 py-1.5 text-[9px] " + (type===value ? "border-indigo-500 bg-indigo-500/10 text-indigo-500" : input)}><MousePointer2 size={11} className="inline mr-1"/>{value==="Points"?"Point":"Box"}</button>)}
        </div>
      </div>}
      {isAi && <label className="block text-[9px] font-semibold uppercase tracking-wider text-slate-500">What should the robot find?
        <input value={prompt} onChange={e => setPrompt(e.target.value)} className={"mt-1.5 w-full rounded-md border px-2.5 py-2 text-[10px] normal-case font-normal " + input}/>
      </label>}
      {hasDetectedItems && <div className="text-[9px] text-emerald-500 flex items-center gap-1"><Check size={12}/> Targets already selected in the scene</div>}
      <button disabled={isLoading || (isAi && !prompt.trim())} onClick={() => isClick ? onClickToPick?.(type) : isGroundTruth ? onGroundTruth?.() : onSend(prompt,type,0.1,false,targetMode)} className="w-full flex items-center justify-center gap-2 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white py-2 text-[10px] font-semibold">
        {isLoading ? <Loader2 size={12} className="animate-spin"/> : isAi ? <Sparkles size={12}/> : <Crosshair size={12}/>}
        {isLoading ? "Acquiring…" : isClick ? "Select in scene" : isGroundTruth ? "Acquire scene objects" : "Detect targets"}
      </button>
    </div>
  </section>;
}
