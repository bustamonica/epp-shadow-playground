import {
  Activity,
  Code2,
  GitCompareArrows,
  Pause,
  Play,
  RotateCcw,
  StepForward,
} from 'lucide-react';
import type { ScenarioPreset } from '../sim/types';

export type WorkspaceTab = 'arena' | 'yaml';

interface HeaderBarProps {
  presets: ScenarioPreset[];
  activePresetId: string;
  onSelectPreset: (id: string) => void;
  isRunning: boolean;
  onToggleRun: () => void;
  onStep: () => void;
  onReset: () => void;
  speed: number;
  onChangeSpeed: (speed: number) => void;
  activeTab: WorkspaceTab;
  onChangeTab: (tab: WorkspaceTab) => void;
  yamlValid: boolean;
  yamlErrorCount: number;
  simTimeMs: number;
  totalRequests: number;
}

const SPEEDS = [0.5, 1, 2, 4];

export function HeaderBar({
  presets,
  activePresetId,
  onSelectPreset,
  isRunning,
  onToggleRun,
  onStep,
  onReset,
  speed,
  onChangeSpeed,
  activeTab,
  onChangeTab,
  yamlValid,
  yamlErrorCount,
  simTimeMs,
  totalRequests,
}: HeaderBarProps) {
  return (
    <header className="border-b border-slate-800/90 bg-[#0b111d]/95 backdrop-blur sticky top-0 z-30">
      <div className="max-w-[1640px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-500/20 to-emerald-500/20 border border-cyan-500/35 flex items-center justify-center shadow-inner shadow-cyan-500/10">
            <GitCompareArrows className="w-5 h-5 text-cyan-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight text-slate-50">
                EPP Shadow-Routing Playground
              </h1>
              <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-slate-800/90 text-cyan-300 border border-slate-700/80">
                llm-d.ai/v1 · RFC #5198
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Synchronized dual-cluster GPU KV-cache simulator &amp; live{' '}
              <span className="font-mono text-slate-300">EndpointPickerConfig</span> evaluator
            </p>
          </div>
        </div>

        {/* Workspace View Switcher */}
        <div className="flex items-center bg-slate-900/90 p-1 rounded-lg border border-slate-800">
          <button
            type="button"
            onClick={() => onChangeTab('arena')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'arena'
                ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Cluster Race Arena</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('yaml')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'yaml'
                ? 'bg-violet-500/15 text-violet-200 border border-violet-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>YAML &amp; Decision Inspector</span>
            {!yamlValid && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-rose-500/20 text-rose-300 border border-rose-500/40">
                {yamlErrorCount} err
              </span>
            )}
          </button>
        </div>

        {/* Playback Controls */}
        <div className="flex items-center gap-2">
          <div className="hidden xl:flex items-center gap-2 mr-1 px-2.5 py-1 rounded-md bg-slate-900/80 border border-slate-800 text-[11px] font-mono text-slate-300 tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>{(simTimeMs / 1000).toFixed(1)}s</span>
            <span className="text-slate-600">·</span>
            <span>{totalRequests} reqs</span>
          </div>

          <button
            type="button"
            onClick={onToggleRun}
            aria-label={isRunning ? 'Pause simulation' : 'Play simulation'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
              isRunning
                ? 'bg-amber-500/15 text-amber-200 border-amber-500/35 hover:bg-amber-500/25'
                : 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35 hover:bg-emerald-500/25'
            }`}
          >
            {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isRunning ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={onStep}
            title="Advance simulation by 4 ticks (100ms)"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800/80 text-slate-200 border border-slate-700 hover:bg-slate-700/80 transition-colors cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Step</span>
          </button>

          <button
            type="button"
            onClick={onReset}
            title="Reset simulation state"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800/80 text-slate-300 border border-slate-700 hover:bg-slate-700/80 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>

          <div className="flex items-center rounded-md bg-slate-900 border border-slate-800 p-0.5">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChangeSpeed(s)}
                className={`px-1.5 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                  speed === s
                    ? 'bg-slate-700 text-slate-50 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Scenario Presets Strip */}
      <div className="border-t border-slate-800/70 bg-[#090e18]">
        <div className="max-w-[1640px] mx-auto px-4 py-1.5 flex items-center gap-2 overflow-x-auto">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 shrink-0 mr-1">
            Scenarios
          </span>
          {presets.map((preset, idx) => {
            const active = preset.id === activePresetId;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset.id)}
                title={preset.tagline}
                className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-all cursor-pointer ${
                  active
                    ? 'bg-slate-800 text-slate-50 border-cyan-500/50 shadow-sm shadow-cyan-500/10'
                    : 'bg-slate-900/60 text-slate-400 border-slate-800/90 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <span
                  className={`font-mono text-[10px] px-1 rounded ${
                    active ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {idx + 1}
                </span>
                <span>{preset.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}
