import { ArrowRight, GitCompare, Radio, ShieldCheck, Sparkles } from 'lucide-react';
import { getGroupColor } from '../lib/colors';
import type {
  ArenaSnapshot,
  FlightPacket,
  PodScoreBreakdown,
  PodSnapshot,
  ProfileDecision,
} from '../sim/types';
import { PodCard } from './PodCard';

interface ClusterArenaProps {
  snapshot: ArenaSnapshot;
  onInspectDecision: (reqId: string, focusPodId?: string) => void;
}

export function ClusterArena({ snapshot, onInspectDecision }: ClusterArenaProps) {
  const latestReqId = snapshot.recentDecisions[0]?.reqId ?? '';

  const flightsA = snapshot.flights.filter((f) => f.cluster === 'A');
  const flightsB = snapshot.flights.filter((f) => f.cluster === 'B');

  return (
    <section className="space-y-3">
      {/* Synchronized Dual-Cluster Lanes */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ClusterLane
          side="A"
          title={snapshot.clusterALabel}
          subtitle={
            snapshot.baselineMode === 'round-robin'
              ? 'Stateless Envoy cyclic LB · ignores KV locality & queue depth'
              : 'Live Production SchedulingProfile · primary ext-proc routing'
          }
          accent="cyan"
          pods={snapshot.podsA}
          latestDecision={snapshot.latestDecisionA}
          flights={flightsA}
          currentTick={snapshot.tick}
          onSelectPod={(podId) => {
            if (latestReqId) onInspectDecision(latestReqId, podId);
          }}
        />

        <ClusterLane
          side="B"
          title={snapshot.clusterBLabel}
          subtitle={
            snapshot.baselineMode === 'round-robin'
              ? 'Live EPP Filter → Score → Pick pipeline on identical traffic'
              : snapshot.activeShadowProfileName
                ? `Mirrored live race running ${snapshot.activeShadowProfileName} on identical traffic`
                : 'Live EPP Filter → Score → Pick pipeline on identical traffic'
          }
          routerNodeLabel={snapshot.baselineMode === 'round-robin' ? 'ENVOY / EPP' : 'ENVOY / SHADOW'}
          accent="emerald"
          pods={snapshot.podsB}
          latestDecision={snapshot.latestDecisionB}
          flights={flightsB}
          currentTick={snapshot.tick}
          onSelectPod={(podId) => {
            if (latestReqId) onInspectDecision(latestReqId, podId);
          }}
        />
      </div>

      {/* KV Block Legend + Recent Routed Decisions Ticker */}
      <div className="bg-[#0e1525] border border-slate-800/90 rounded-xl px-4 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 text-slate-300 font-medium">
            <GitCompare className="w-3.5 h-3.5 text-violet-400" />
            <span>Recent Routed Decisions</span>
            <span className="text-slate-500 font-normal">
              (click any request or GPU pod to inspect exact EPP Filter → Score → Pick math)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-cyan-400 border border-cyan-200 inline-block" />
              Active KV (Pinned)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-cyan-500/30 border border-cyan-500/50 inline-block" />
              Warm Prefix Cache (LRU)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-slate-900 border border-slate-700 inline-block" />
              Free Block
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[2px] bg-rose-500/30 border border-rose-400 inline-block" />
              Evicted
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {snapshot.recentDecisions.length === 0 ? (
            <span className="text-xs text-slate-500 font-mono">
              Waiting for incoming requests...
            </span>
          ) : (
            snapshot.recentDecisions.slice(0, 14).map((rec) => {
              const color = getGroupColor(rec.colorIndex);
              const shadowOutcome = rec.shadowEval?.outcome;
              const isHeader = rec.shadowEval?.triggerReason === 'headerTrigger';
              const diverged =
                shadowOutcome === 'diverge_top1' ||
                (rec.shadowEval === null &&
                  rec.clusterADecision.selectedPodId !== rec.clusterBDecision.selectedPodId);
              const skipped = rec.shadowEval && !rec.shadowEval.ran;

              return (
                <button
                  key={rec.reqId}
                  type="button"
                  onClick={() => onInspectDecision(rec.reqId)}
                  className={`shrink-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                    isHeader
                      ? 'bg-violet-500/15 border-violet-500/45 text-violet-100 hover:bg-violet-500/25'
                      : diverged
                        ? 'bg-amber-500/10 border-amber-500/35 text-slate-200 hover:bg-amber-500/20'
                        : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${color.dot}`} />
                  <span className="font-semibold text-slate-100">{rec.reqId}</span>
                  <span className="text-slate-500">
                    {rec.conversationId}·T{rec.turn}
                  </span>
                  <span className="flex items-center gap-1 text-[10px]">
                    <span className="text-cyan-300">
                      {rec.clusterADecision.selectedPodId ?? 'drop'}
                    </span>
                    <ArrowRight className="w-2.5 h-2.5 text-slate-500" />
                    <span className="text-emerald-300">
                      {rec.clusterBDecision.selectedPodId ?? 'drop'}
                    </span>
                  </span>
                  {isHeader && (
                    <span className="px-1 py-0.2 rounded text-[9px] bg-violet-500/30 text-violet-200 border border-violet-400/40">
                      HDR
                    </span>
                  )}
                  {skipped ? (
                    <span className="px-1 py-0.2 rounded text-[9px] bg-slate-800 text-slate-400">
                      SKIP
                    </span>
                  ) : diverged ? (
                    <span className="px-1 py-0.2 rounded text-[9px] bg-amber-500/20 text-amber-300">
                      DIVERGE
                    </span>
                  ) : (
                    <span className="px-1 py-0.2 rounded text-[9px] bg-emerald-500/15 text-emerald-300">
                      AGREE
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

interface ClusterLaneProps {
  side: 'A' | 'B';
  title: string;
  subtitle: string;
  routerNodeLabel?: string;
  accent: 'cyan' | 'emerald';
  pods: PodSnapshot[];
  latestDecision: ProfileDecision | null;
  flights: FlightPacket[];
  currentTick: number;
  onSelectPod: (podId: string) => void;
}

function ClusterLane({
  side,
  title,
  subtitle,
  routerNodeLabel,
  accent,
  pods,
  latestDecision,
  flights,
  currentTick,
  onSelectPod,
}: ClusterLaneProps) {
  const breakdownByPod = new Map<string, PodScoreBreakdown>();
  if (latestDecision) {
    for (const b of latestDecision.podBreakdowns) {
      breakdownByPod.set(b.podId, b);
    }
  }

  const activeTargetPodIds = new Set(
    flights.filter((f) => currentTick - f.createdTick <= 4).map((f) => f.targetPodId),
  );

  const accentBorder = accent === 'emerald' ? 'border-emerald-500/30' : 'border-cyan-500/30';
  const accentBadge =
    accent === 'emerald'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';

  // Build 4-pod routing curve targets for the Envoy/EPP router bus SVG
  const podTargets = [
    { id: 'pod-0', x: 75 },
    { id: 'pod-1', x: 205 },
    { id: 'pod-2', x: 335 },
    { id: 'pod-3', x: 465 },
  ];

  const latestFlight = flights[flights.length - 1] ?? null;

  return (
    <div className={`bg-[#0e1525] border ${accentBorder} rounded-2xl p-3.5 flex flex-col gap-3`}>
      {/* Cluster Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${accentBadge}`}
            >
              CLUSTER {side}
            </span>
            <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400 shrink-0">
          {side === 'A' ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-cyan-300">
              <Radio className="w-3 h-3" />
              Envoy ext-proc
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-emerald-300">
              <Sparkles className="w-3 h-3" />
              EPP Pipeline
            </span>
          )}
        </div>
      </div>

      {/* Animated Envoy / EPP Routing Bus */}
      <div className="relative rounded-xl bg-[#090e19] border border-slate-800/80 px-3 pt-2 pb-1">
        <div className="flex items-center justify-between text-[10px] font-mono mb-0.5">
          <span className="text-slate-400 flex items-center gap-1.5">
            <ShieldCheck
              className={`w-3 h-3 ${accent === 'emerald' ? 'text-emerald-400' : 'text-cyan-400'}`}
            />
            <span>
              {latestDecision
                ? `${latestDecision.strategyLabel} (${latestDecision.pickerName})`
                : 'Envoy + EPP Router'}
            </span>
          </span>
          {latestFlight ? (
            <span className="flex items-center gap-1.5 text-slate-300">
              <span
                className={`w-1.5 h-1.5 rounded-full ${getGroupColor(latestFlight.colorIndex).dot}`}
              />
              <span>{latestFlight.reqId}</span>
              <ArrowRight className="w-2.5 h-2.5 text-slate-500" />
              <span className={accent === 'emerald' ? 'text-emerald-300' : 'text-cyan-300'}>
                {latestFlight.targetPodId}
              </span>
              <span className="text-slate-500">
                ({Math.round(latestFlight.cacheHitRatio * 100)}% hit)
              </span>
            </span>
          ) : (
            <span className="text-slate-600">ready</span>
          )}
        </div>

        <svg viewBox="0 0 540 34" className="w-full h-[32px] overflow-visible" aria-hidden="true">
          {/* Central router node */}
          <rect
            x="224"
            y="2"
            width="92"
            height="14"
            rx="4"
            fill="#111b2e"
            stroke={accent === 'emerald' ? '#10b981' : '#22d3ee'}
            strokeOpacity="0.55"
            strokeWidth="1"
          />
          <text
            x="270"
            y="12"
            textAnchor="middle"
            fill="#cbd5e1"
            fontSize="8.5"
            fontFamily="monospace"
          >
            {routerNodeLabel ?? (side === 'A' ? 'ENVOY / PRIMARY' : 'ENVOY / SHADOW')}
          </text>

          {/* Routing paths to the 4 GPU pods */}
          {podTargets.map((target) => {
            const matchingFlight = [...flights]
              .reverse()
              .find((f) => f.targetPodId === target.id && currentTick - f.createdTick <= 5);
            const active = Boolean(matchingFlight);
            const strokeColor = matchingFlight
              ? matchingFlight.headerTriggered
                ? '#a78bfa'
                : getGroupColor(matchingFlight.colorIndex).hex
              : '#1e293b';

            return (
              <g key={target.id}>
                <path
                  d={`M 270 16 C 270 25, ${target.x} 20, ${target.x} 32`}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={active ? 2.2 : 1.1}
                  strokeOpacity={active ? 0.95 : 0.7}
                />
                {active && (
                  <circle
                    cx={target.x}
                    cy={31}
                    r="3.2"
                    fill={strokeColor}
                    className="animate-pulse"
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* 2x2 Grid of GPU Pods */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {pods.map((pod) => (
          <PodCard
            key={pod.id}
            pod={pod}
            breakdown={breakdownByPod.get(pod.id) ?? null}
            currentTick={currentTick}
            clusterAccent={accent}
            isRecentlyTargeted={activeTargetPodIds.has(pod.id)}
            onSelectPod={onSelectPod}
          />
        ))}
      </div>
    </div>
  );
}
