import { Flame, Send, SlidersHorizontal } from 'lucide-react';
import type { ScenarioPreset } from '../sim/types';

interface ControlRibbonProps {
  preset: ScenarioPreset;
  arrivalRateRps: number;
  sharedPrefixRatio: number;
  onChangeArrivalRate: (rps: number) => void;
  onChangeSharedPrefix: (ratio: number) => void;
  onInjectBurst: () => void;
  onSendHeaderTriggered: () => void;
  activeHeaderTrigger: string | null;
}

export function ControlRibbon({
  preset,
  arrivalRateRps,
  sharedPrefixRatio,
  onChangeArrivalRate,
  onChangeSharedPrefix,
  onInjectBurst,
  onSendHeaderTriggered,
  activeHeaderTrigger,
}: ControlRibbonProps) {
  const headerBadge = activeHeaderTrigger
    ? `${activeHeaderTrigger}: ${activeHeaderTrigger.toLowerCase() === 'x-shadow-eval' ? 'true' : 'match'}`
    : 'x-shadow-eval: true';

  return (
    <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 max-w-xl">
        <SlidersHorizontal className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
        <p className="text-xs text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-100">{preset.tagline}.</span>{' '}
          <span className="text-slate-400 hidden lg:inline">{preset.description}</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {/* Traffic Rate Slider */}
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span className="text-slate-400 text-[11px] whitespace-nowrap">Traffic</span>
          <input
            type="range"
            min={1.5}
            max={12}
            step={0.5}
            value={arrivalRateRps}
            onChange={(e) => onChangeArrivalRate(Number(e.target.value))}
            aria-label="Traffic rate in requests per second"
            className="w-24 accent-cyan-400 cursor-pointer"
          />
          <span className="font-mono text-[11px] text-cyan-300 w-16 whitespace-nowrap tabular-nums">
            {arrivalRateRps.toFixed(1)} req/s
          </span>
        </label>

        {/* Shared Prefix Ratio Slider */}
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span className="text-slate-400 text-[11px] whitespace-nowrap">Shared Prefix</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(sharedPrefixRatio * 100)}
            onChange={(e) => onChangeSharedPrefix(Number(e.target.value) / 100)}
            aria-label="Shared prefix ratio percentage"
            className="w-24 accent-emerald-400 cursor-pointer"
          />
          <span className="font-mono text-[11px] text-emerald-300 w-9 tabular-nums">
            {Math.round(sharedPrefixRatio * 100)}%
          </span>
        </label>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onInjectBurst}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 text-amber-200 border border-amber-500/35 hover:bg-amber-500/25 transition-colors cursor-pointer"
          >
            <Flame className="w-3.5 h-3.5" />
            <span>Inject Burst (+12)</span>
          </button>

          <button
            type="button"
            onClick={onSendHeaderTriggered}
            title="Send a single request carrying the configured shadow header trigger"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-violet-500/15 text-violet-200 border border-violet-500/40 hover:bg-violet-500/25 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Header-Triggered</span>
            <code className="hidden sm:inline px-1.5 py-0.5 rounded bg-violet-950/80 text-[10px] text-violet-300 border border-violet-500/30">
              {headerBadge}
            </code>
          </button>
        </div>
      </div>
    </div>
  );
}
