/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/


import { Crosshair, FlaskConical, Moon, PanelRight, Pause, Play, RotateCcw, Sun, X } from 'lucide-react';

interface ToolbarProps {
  isPaused: boolean; 
  togglePause: () => void; 
  onReset: () => void;
  showSidebar: boolean;
  toggleSidebar: () => void;
  isDarkMode: boolean;
  toggleDarkMode: () => void;
  onClickToPick?: () => void;
  isClickToPickActive?: boolean;
  onRunTrials?: () => void;
  isRunningTrials?: boolean;
  trialProgress?: { completed: number; total: number } | null;
  trialStatus?: string | null;
}

/**
 * Toolbar
 * Floating control bar for simulation actions.
 */
export function Toolbar({ 
  isPaused, 
  togglePause, 
  onReset,
  showSidebar,
  toggleSidebar,
  isDarkMode,
  toggleDarkMode,
  onClickToPick,
  isClickToPickActive = false,
  onRunTrials,
  isRunningTrials = false,
  trialProgress = null,
  trialStatus = null,
}: ToolbarProps) {
  const panelStyle = isDarkMode ? "bg-slate-900/80 border-white/10 text-slate-100" : "bg-white/70 border-white/80 text-slate-800";
  const iconFill = isDarkMode ? "fill-slate-100" : "fill-slate-800";

  return (
    <div className="absolute bottom-10 left-1/2 -translate-x-1/2 min-[660px]:left-10 min-[660px]:translate-x-0 flex items-center gap-4 z-30">
      
      {/* Play/Pause Button */}
      <button 
        onClick={togglePause} 
        className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${panelStyle}`}
        title={isPaused ? "Resume" : "Pause"}
      >
        {isPaused ? <Play className={`w-6 h-6 ${iconFill}`} /> : <Pause className={`w-6 h-6 ${iconFill}`} />}
      </button>
      
      {/* Reset Button */}
      <button 
        onClick={onReset} 
        className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${panelStyle}`}
        title="Reset Simulation"
      >
        <RotateCcw className="w-6 h-6" />
      </button>

      {/* Click to Pick Button */}
      {onClickToPick && (
        <button 
          onClick={onClickToPick} 
          className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${isClickToPickActive ? (isDarkMode ? 'text-indigo-400 bg-slate-800 ring-2 ring-indigo-500/50' : 'text-indigo-600 bg-white ring-2 ring-indigo-500/50') : panelStyle}`}
          title="Click to Pick (Direct Visual Target Selection)"
        >
          <Crosshair className={`w-6 h-6 ${isClickToPickActive ? 'text-indigo-500 animate-pulse' : 'text-indigo-500'}`} />
        </button>
      )}

      {/* Autonomous ground-truth trial batch */}
      {onRunTrials && (
        <div className="relative flex flex-col items-center">
          <button
            onClick={onRunTrials}
            className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${panelStyle}`}
            title={isRunningTrials ? "Cancel ground-truth trials" : "Run 5 ground-truth trials (reads cube positions from MuJoCo)"}
          >
            {isRunningTrials ? <X className="w-6 h-6 text-rose-500" /> : <FlaskConical className="w-6 h-6 text-indigo-500" />}
          </button>
          <span className={`absolute top-16 whitespace-nowrap text-[9px] font-bold uppercase tracking-wider ${panelStyle}`}>
            {isRunningTrials && trialProgress ? `Trials ${trialProgress.completed}/${trialProgress.total}` : "Trials"}
          </span>
          {isRunningTrials && trialStatus && (
            <span className={`absolute bottom-16 left-1/2 -translate-x-1/2 whitespace-nowrap max-w-[260px] truncate text-[10px] font-semibold px-3 py-1.5 rounded-lg shadow ${panelStyle}`}>
              {trialStatus}
            </span>
          )}
        </div>
      )}

      {/* Dark Mode Toggle */}
      <button 
        onClick={toggleDarkMode} 
        className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${panelStyle}`}
        title={isDarkMode ? "Light Mode" : "Dark Mode"}
      >
        {isDarkMode ? <Sun className="w-6 h-6" /> : <Moon className="w-6 h-6" />}
      </button>

      {/* Sidebar Toggle */}
      <button 
        onClick={toggleSidebar} 
        className={`w-14 h-14 rounded-2xl glass-panel flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-xl ${showSidebar ? (isDarkMode ? 'text-indigo-400 bg-slate-800' : 'text-indigo-600 bg-white') : panelStyle}`}
        title="Toggle Analysis Panel"
      >
        <PanelRight className="w-6 h-6" />
      </button>
    </div>
  );
}
