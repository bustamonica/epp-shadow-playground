import { Server } from 'lucide-react';
import { getGroupColor } from '../lib/colors';
import type { PodScoreBreakdown, PodSnapshot } from '../sim/types';

interface PodCardProps {
  pod: PodSnapshot;
  breakdown: PodScoreBreakdown | null;
  currentTick: number;
  clusterAccent: 'cyan' | 'emerald';
  isRecentlyTargeted: boolean;
  onSelectPod: (podId: string) => void;
}

export function PodCard({
  pod,
  breakdown,
  currentTick,
  clusterAccent,
  isRecentlyTargeted,
  onSelectPod,
}: PodCardProps) {
  const hitRate =
    pod.totalPrefixBlocks > 0 ? Math.round((pod.totalPrefixHits / pod.totalPrefixBlocks) * 100) : 0;
  const kvPct = Math.round(pod.kvUsagePercent * 100);
  const isFiltered = breakdown?.filteredOut ?? false;
  const isSelected = breakdown?.selected ?? false;

  const ringClass = isFiltered
    ? 'border-rose-500/45 bg-rose-950/10'
    : isSelected || isRecentlyTargeted
      ? clusterAccent === 'emerald'
        ? 'border-emerald-400/65 shadow-md shadow-emerald-500/10'
        : 'border-cyan-400/65 shadow-md shadow-cyan-500/10'
      : 'border-slate-800/90 hover:border-slate-700';

  return (
    <button
      type="button"
      onClick={() => onSelectPod(pod.id)}
      className={`text-left w-full rounded-xl bg-[#0b111e] border p-3 transition-all cursor-pointer group ${ringClass}`}
    >
      {/* Top Row: Pod Identity + Live EPP Score */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Server
            className={`w-3.5 h-3.5 shrink-0 ${
              isFiltered
                ? 'text-rose-400'
                : isSelected
                  ? clusterAccent === 'emerald'
                    ? 'text-emerald-400'
                    : 'text-cyan-400'
                  : 'text-slate-400'
            }`}
          />
          <span className="font-mono text-xs font-semibold text-slate-100">{pod.id}</span>
          <span className="font-mono text-[10px] text-slate-500 truncate hidden xl:inline">
            {pod.address}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isFiltered ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/35">
              FILTERED
            </span>
          ) : breakdown ? (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums border ${
                isSelected
                  ? clusterAccent === 'emerald'
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                    : 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                  : 'bg-slate-900 text-slate-400 border-slate-700/80'
              }`}
            >
              {isSelected ? '★ ' : ''}
              {breakdown.totalScore.toFixed(2)}
            </span>
          ) : null}
        </div>
      </div>

      {/* Waiting Queue + Active Batch Strip */}
      <div className="mb-2.5 space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-mono">
          <span className="text-slate-400">
            Batch{' '}
            <span className="text-amber-300">{pod.prefillCount}P</span>
            <span className="text-slate-600">/</span>
            <span className="text-cyan-300">{pod.decodeCount}D</span>
          </span>
          <span
            className={`tabular-nums ${
              pod.waitingQueueSize >= 3
                ? 'text-rose-300 font-semibold'
                : pod.waitingQueueSize > 0
                  ? 'text-amber-300'
                  : 'text-slate-500'
            }`}
          >
            Wait Q: {pod.waitingQueueSize}
          </span>
        </div>

        {/* Running Batch mini progress bars */}
        <div className="h-[34px] rounded-md bg-slate-950/70 border border-slate-800/80 px-1.5 py-1 flex flex-col justify-center gap-1 overflow-hidden">
          {pod.runningItems.length === 0 ? (
            <span className="text-[10px] font-mono text-slate-600 text-center">idle</span>
          ) : (
            <div className="grid grid-cols-2 gap-1">
              {pod.runningItems.slice(0, 4).map((item) => {
                const color = getGroupColor(item.colorIndex);
                const isPrefill = item.phase === 'prefill';
                return (
                  <div
                    key={item.reqId}
                    className="flex items-center gap-1 text-[9px] font-mono bg-slate-900/90 rounded px-1 py-0.5"
                    title={`${item.reqId} · ${item.phase} · cache hit ${Math.round(item.cacheHitRatio * 100)}%`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${color.dot}`} />
                    <span className={isPrefill ? 'text-amber-300' : 'text-emerald-300'}>
                      {isPrefill ? 'P' : 'D'}
                    </span>
                    <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${
                          isPrefill ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${Math.max(12, Math.round(item.progress * 100))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Waiting queue dots if non-empty */}
        {pod.waitingQueueSize > 0 && (
          <div className="flex items-center gap-1 overflow-hidden">
            <span className="text-[9px] font-mono text-slate-500 shrink-0">Q:</span>
            {pod.waitingItems.slice(0, 10).map((w) => {
              const color = getGroupColor(w.colorIndex);
              return (
                <span
                  key={w.reqId}
                  title={`Queued ${w.reqId} (${w.promptTokens} tok)`}
                  className={`w-2 h-2 rounded-sm ${color.activeBg} opacity-85 shrink-0`}
                />
              );
            })}
            {pod.waitingQueueSize > 10 && (
              <span className="text-[9px] font-mono text-rose-300">
                +{pod.waitingQueueSize - 10}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Visual Paged KV-Cache Block Grid */}
      <div className="mb-2">
        <div className="flex items-center justify-between text-[10px] font-mono mb-1">
          <span className="text-slate-400">Paged KV Pool ({pod.kvCapacityBlocks} blks)</span>
          <span
            className={`tabular-nums ${
              kvPct >= 75 ? 'text-rose-300 font-semibold' : kvPct >= 50 ? 'text-amber-300' : 'text-slate-300'
            }`}
          >
            {kvPct}% active · {pod.kvCachedBlocks} warm
          </span>
        </div>

        <div className="grid grid-cols-8 gap-[3px] p-1.5 rounded-lg bg-[#070b13] border border-slate-800/80">
          {pod.blocks.map((slot) => {
            const recentlyEvicted = currentTick - slot.evictedAtTick <= 5 && slot.state === 'free';
            if (slot.state === 'free') {
              return (
                <div
                  key={slot.slotId}
                  className={`h-2.5 rounded-[2px] border transition-colors ${
                    recentlyEvicted
                      ? 'bg-rose-500/30 border-rose-400 animate-evict-flash'
                      : 'bg-slate-900/90 border-slate-800/80'
                  }`}
                />
              );
            }
            const color = getGroupColor(slot.colorIndex);
            const isActive = slot.state === 'active';
            return (
              <div
                key={slot.slotId}
                title={`Slot #${slot.slotId} · ${slot.state} (refs=${slot.refCount}) · ${slot.groupId ?? ''}`}
                className={`h-2.5 rounded-[2px] border transition-all ${
                  isActive
                    ? `${color.activeBg} ${color.activeBorder}`
                    : `${color.cachedBg} ${color.cachedBorder}`
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Pod Telemetry Footer */}
      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800/70 tabular-nums">
        <span>
          Hit <strong className="text-slate-200">{hitRate}%</strong>
        </span>
        <span>
          Done <strong className="text-slate-200">{pod.completedRequests}</strong>
        </span>
        <span className={pod.preemptions > 0 ? 'text-rose-300 font-semibold' : 'text-slate-500'}>
          Preempt {pod.preemptions}
        </span>
      </div>
    </button>
  );
}
