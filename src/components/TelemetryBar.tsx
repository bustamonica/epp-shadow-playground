import { AlertTriangle, Cpu, Gauge, GitBranch, Layers, Zap } from 'lucide-react';
import type { ClusterMetrics, ShadowMetrics, TelemetryPoint } from '../sim/types';

interface TelemetryBarProps {
  metricsA: ClusterMetrics;
  metricsB: ClusterMetrics;
  shadowMetrics: ShadowMetrics;
  history: TelemetryPoint[];
  clusterALabel: string;
  clusterBLabel: string;
  showSparklines: boolean;
}

function formatMs(ms: number): string {
  if (ms <= 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function TelemetryBar({
  metricsA,
  metricsB,
  shadowMetrics,
  history,
  clusterALabel,
  clusterBLabel,
  showSparklines,
}: TelemetryBarProps) {
  const ttftSpeedup =
    metricsA.avgTtftMs > 0 && metricsB.avgTtftMs > 0
      ? metricsA.avgTtftMs / metricsB.avgTtftMs
      : null;

  const hitGainPct = (metricsB.prefixCacheHitRate - metricsA.prefixCacheHitRate) * 100;
  const preemptionsSaved = metricsA.totalPreemptions - metricsB.totalPreemptions;
  const tputDeltaPct =
    metricsA.throughputTokPerSec > 0
      ? ((metricsB.throughputTokPerSec - metricsA.throughputTokPerSec) /
          metricsA.throughputTokPerSec) *
        100
      : 0;

  return (
    <section className="space-y-3">
      {/* 5 Delta KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Card 1: TTFT */}
        <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              Avg / p95 TTFT
            </span>
            {ttftSpeedup !== null && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums ${
                  ttftSpeedup >= 1.05
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : ttftSpeedup <= 0.95
                      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                      : 'bg-slate-800 text-slate-300'
                }`}
              >
                {ttftSpeedup >= 1
                  ? `${ttftSpeedup.toFixed(2)}x faster`
                  : `${(1 / ttftSpeedup).toFixed(2)}x slower`}
              </span>
            )}
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-cyan-400/90">Cluster A</div>
              <div className="text-base font-semibold text-slate-100">
                {formatMs(metricsA.avgTtftMs)}
              </div>
              <div className="text-[10px] text-slate-500">
                p50 {formatMs(metricsA.p50TtftMs)} · p95 {formatMs(metricsA.p95TtftMs)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-emerald-400/90">Cluster B</div>
              <div className="text-base font-semibold text-emerald-300">
                {formatMs(metricsB.avgTtftMs)}
              </div>
              <div className="text-[10px] text-slate-500">
                p50 {formatMs(metricsB.p50TtftMs)} · p95 {formatMs(metricsB.p95TtftMs)}
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Prefix Cache Hit Rate */}
        <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              Prefix Cache Hit Rate
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums ${
                hitGainPct >= 1
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : hitGainPct <= -1
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    : 'bg-slate-800 text-slate-300'
              }`}
            >
              {hitGainPct >= 0 ? '+' : ''}
              {hitGainPct.toFixed(1)} pts
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-cyan-400/90">Cluster A</div>
              <div className="text-base font-semibold text-slate-100">
                {(metricsA.prefixCacheHitRate * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                evictions {metricsA.totalEvictions}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-emerald-400/90">Cluster B</div>
              <div className="text-base font-semibold text-emerald-300">
                {(metricsB.prefixCacheHitRate * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                evictions {metricsB.totalEvictions}
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: PR #5199 Shadow Divergence */}
        <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5 text-violet-400" />
              Shadow Divergence
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-violet-500/15 text-violet-300 border border-violet-500/30 tabular-nums">
              {shadowMetrics.evaluatedCount} eval / {shadowMetrics.skippedCount} skip
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-violet-300/90">Top-1 Diverge</div>
              <div className="text-base font-semibold text-violet-200">
                {(shadowMetrics.divergenceRate * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                agree {shadowMetrics.agreeCount} · diverge {shadowMetrics.divergeCount}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400">Avg Margin</div>
              <div className="text-sm font-semibold text-slate-200">
                +{shadowMetrics.avgScoreMargin.toFixed(2)}
              </div>
              <div className="text-[10px] text-violet-400/90">
                hdr triggers: {shadowMetrics.headerTriggeredCount}
              </div>
            </div>
          </div>
        </div>

        {/* Card 4: Preemptions & Queue */}
        <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              Preemptions &amp; Queue
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums ${
                preemptionsSaved > 0
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : preemptionsSaved < 0
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    : 'bg-slate-800 text-slate-400'
              }`}
            >
              {preemptionsSaved > 0
                ? `${preemptionsSaved} saved`
                : preemptionsSaved < 0
                  ? `+${Math.abs(preemptionsSaved)} more`
                  : '0 delta'}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-cyan-400/90">Cluster A</div>
              <div
                className={`text-base font-semibold ${
                  metricsA.totalPreemptions > 0 ? 'text-rose-300' : 'text-slate-100'
                }`}
              >
                {metricsA.totalPreemptions} preempt
              </div>
              <div className="text-[10px] text-slate-500">
                waiting queue: {metricsA.totalQueueDepth}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-emerald-400/90">Cluster B</div>
              <div
                className={`text-base font-semibold ${
                  metricsB.totalPreemptions > 0 ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {metricsB.totalPreemptions} preempt
              </div>
              <div className="text-[10px] text-slate-500">
                waiting queue: {metricsB.totalQueueDepth}
              </div>
            </div>
          </div>
        </div>

        {/* Card 5: Throughput & KV Util */}
        <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl p-3 flex flex-col justify-between col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-cyan-400" />
              Throughput &amp; KV
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                tputDeltaPct >= 3
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {tputDeltaPct >= 0 ? '+' : ''}
              {tputDeltaPct.toFixed(0)}% tok/s
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-cyan-400/90">Cluster A</div>
              <div className="text-base font-semibold text-slate-100">
                {Math.round(metricsA.throughputTokPerSec)} tok/s
              </div>
              <div className="text-[10px] text-slate-500">
                KV {(metricsA.avgKvUsagePercent * 100).toFixed(0)}% · TPOT{' '}
                {metricsA.avgTpotMs > 0 ? `${metricsA.avgTpotMs.toFixed(0)}ms` : '—'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-emerald-400/90">Cluster B</div>
              <div className="text-base font-semibold text-emerald-300">
                {Math.round(metricsB.throughputTokPerSec)} tok/s
              </div>
              <div className="text-[10px] text-slate-500">
                KV {(metricsB.avgKvUsagePercent * 100).toFixed(0)}% · TPOT{' '}
                {metricsB.avgTpotMs > 0 ? `${metricsB.avgTpotMs.toFixed(0)}ms` : '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live SVG Sparklines */}
      {showSparklines && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SparklineCard
            title="Rolling Avg TTFT (ms) · Lower is Better"
            icon={<Gauge className="w-3.5 h-3.5 text-amber-400" />}
            labelA={clusterALabel}
            labelB={clusterBLabel}
            seriesA={history.map((h) => h.ttftA)}
            seriesB={history.map((h) => h.ttftB)}
            unit="ms"
            fixedMax={null}
          />
          <SparklineCard
            title="Prefix Cache Hit Rate (%) · Higher is Better"
            icon={<Layers className="w-3.5 h-3.5 text-emerald-400" />}
            labelA={clusterALabel}
            labelB={clusterBLabel}
            seriesA={history.map((h) => h.hitRateA)}
            seriesB={history.map((h) => h.hitRateB)}
            unit="%"
            fixedMax={100}
          />
        </div>
      )}
    </section>
  );
}

interface SparklineCardProps {
  title: string;
  icon: React.ReactNode;
  labelA: string;
  labelB: string;
  seriesA: number[];
  seriesB: number[];
  unit: string;
  fixedMax: number | null;
}

function SparklineCard({
  title,
  icon,
  labelA,
  labelB,
  seriesA,
  seriesB,
  unit,
  fixedMax,
}: SparklineCardProps) {
  const width = 520;
  const height = 74;
  const padX = 8;
  const padY = 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const count = Math.max(seriesA.length, seriesB.length);
  const rawMax = Math.max(10, ...seriesA, ...seriesB);
  const maxVal = fixedMax ?? Math.ceil(rawMax * 1.12);

  const buildPath = (vals: number[]): string => {
    if (vals.length === 0) return '';
    return vals
      .map((v, idx) => {
        const x = padX + (vals.length === 1 ? innerW : (idx / (vals.length - 1)) * innerW);
        const y = padY + innerH - (Math.min(maxVal, Math.max(0, v)) / maxVal) * innerH;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const pathA = buildPath(seriesA);
  const pathB = buildPath(seriesB);
  const areaB =
    pathB && seriesB.length > 1
      ? `${pathB} L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX},${(padY + innerH).toFixed(1)} Z`
      : '';

  const lastA = seriesA[seriesA.length - 1] ?? 0;
  const lastB = seriesB[seriesB.length - 1] ?? 0;

  return (
    <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <span className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
          {icon}
          {title}
        </span>
        <div className="flex items-center gap-3 text-[10px] font-mono tabular-nums">
          <span className="flex items-center gap-1.5 text-cyan-300">
            <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" />
            <span className="hidden sm:inline truncate max-w-[125px]">{labelA}</span>
            <strong className="text-slate-100">
              {Math.round(lastA)}
              {unit}
            </strong>
          </span>
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" />
            <span className="hidden sm:inline truncate max-w-[125px]">{labelB}</span>
            <strong className="text-emerald-200">
              {Math.round(lastB)}
              {unit}
            </strong>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[68px] overflow-visible"
        role="img"
        aria-label={title}
      >
        <defs>
          <linearGradient id={`grad-${unit}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal subtle grid lines */}
        {[0, 0.5, 1].map((frac) => {
          const y = padY + innerH * frac;
          return (
            <line
              key={frac}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="#1e293b"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}

        {count === 0 ? (
          <text
            x={width / 2}
            y={height / 2 + 4}
            textAnchor="middle"
            fill="#64748b"
            fontSize="11"
            fontFamily="monospace"
          >
            Collecting telemetry...
          </text>
        ) : (
          <>
            {areaB && <path d={areaB} fill={`url(#grad-${unit})`} />}
            {pathA && (
              <path
                d={pathA}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.75"
                strokeDasharray="4 2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {pathB && (
              <path
                d={pathB}
                fill="none"
                stroke="#10b981"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </>
        )}
      </svg>
    </div>
  );
}
