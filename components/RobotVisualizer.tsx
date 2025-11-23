import React from 'react';
import { AppState } from '../types';

interface RobotVisualizerProps {
  state: AppState;
  volume: number;
}

export const RobotVisualizer: React.FC<RobotVisualizerProps> = ({ state, volume }) => {
  // Determine color based on state
  const getColor = () => {
    switch (state) {
      case AppState.ERROR: return 'text-red-500 border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.4)]';
      case AppState.LISTENING: return 'text-emerald-500 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.4)]';
      case AppState.SPEAKING: return 'text-cyan-500 border-cyan-500 shadow-[0_0_20px_rgba(6,182,212,0.4)]';
      case AppState.THINKING: return 'text-fuchsia-500 border-fuchsia-500 shadow-[0_0_20px_rgba(217,70,239,0.4)]';
      default: return 'text-slate-400 border-slate-300 shadow-none';
    }
  };

  const getStatusText = () => {
     switch (state) {
      case AppState.IDLE: return "STANDBY";
      case AppState.CONNECTING: return "INIT_SYSTEM...";
      case AppState.LISTENING: return "LISTENING_MODE";
      case AppState.THINKING: return "ANALYZING_DATA";
      case AppState.SPEAKING: return "VOCALIZING_RESPONSE";
      case AppState.ERROR: return "SYSTEM_FAILURE";
      default: return "";
    }
  }

  // Calculate dynamic scale/glow based on volume for simple visualization
  const dynamicScale = state === AppState.SPEAKING || state === AppState.LISTENING 
    ? 1 + Math.min(volume * 1.5, 0.3) 
    : 1;
    
  const pulseClass = state === AppState.THINKING ? 'animate-pulse' : '';
  const colorClass = getColor();

  return (
    <div className="relative flex flex-col items-center justify-center p-4 bg-white/60 backdrop-blur-md rounded-3xl border border-slate-200 shadow-sm">
      {/* Outer Ring */}
      <div 
        className={`w-32 h-32 rounded-full border-2 flex items-center justify-center transition-all duration-300 ease-out ${colorClass} bg-white/50`}
        style={{ transform: `scale(${dynamicScale})` }}
      >
        {/* Inner Core */}
        <div className={`w-24 h-24 rounded-full border border-slate-200 flex items-center justify-center bg-slate-50 overflow-hidden relative shadow-inner`}>
             {/* Eye/Visor */}
             <div className={`w-16 h-2 bg-current rounded-full transition-all duration-75 ${pulseClass}`} 
                  style={{
                      height: state === AppState.SPEAKING ? `${4 + (volume * 60)}px` : '4px',
                      opacity: state === AppState.IDLE ? 0.3 : 1
                  }}
             />
             
             {/* Scanning Line (only when thinking) */}
             {state === AppState.THINKING && (
                 <div className="absolute inset-0 bg-gradient-to-b from-transparent via-current to-transparent opacity-30 animate-[scan_1s_ease-in-out_infinite]" />
             )}
             
             {/* Grid overlay for tech feel */}
             <div className="absolute inset-0 bg-[linear-gradient(rgba(0,0,0,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(0,0,0,0.03)_1px,transparent_1px)] bg-[size:10px_10px]" />
        </div>
      </div>

      <div className="mt-4 text-center">
        <h2 className={`font-display text-xs tracking-[0.2em] font-bold ${colorClass.split(' ')[0]}`}>
            {getStatusText()}
        </h2>
      </div>
    </div>
  );
};