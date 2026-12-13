import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Filter,
  GitBranch,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { getGroupColor } from '../lib/colors';
import type {
  ConfigParseResult,
  ProfileDecision,
  RoutedDecisionRecord,
} from '../sim/types';

interface YamlDecisionWorkbenchProps {
  yamlText: string;
  parseResult: ConfigParseResult;
  onChangeYaml: (text: string) => void;
  onResetYaml: () => void;
  decisions: RoutedDecisionRecord[];
  selectedReqId: string | null;
  focusedPodId: string | null;
  onSelectReqId: (reqId: string) => void;
  onSendHeaderTriggered: () => void;
}

export function YamlDecisionWorkbench({
  yamlText,
  parseResult,
  onChangeYaml,
  onResetYaml,
  decisions,
  selectedReqId,
  focusedPodId,
  onSelectReqId,
  onSendHeaderTriggered,
}: YamlDecisionWorkbenchProps) {
  const [inspectMode, setInspectMode] = useState<'shadow-snapshot' | 'ab-clusters'>('shadow-snapshot');
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const selectedDecision = useMemo(() => {
    if (decisions.length === 0) return null;
    if (selectedReqId) {
      const exact = decisions.find((d) => d.reqId === selectedReqId);
      if (exact) return exact;
    }
    // Prefer the most recent evaluated or diverged request for maximum insight
    return (
      decisions.find((d) => d.shadowEval?.ran && d.shadowEval.outcome === 'diverge_top1') ??
      decisions.find((d) => d.shadowEval?.ran) ??
      decisions[0]
    );
  }, [decisions, selectedReqId]);

  const lines = useMemo(() => yamlText.split('\n'), [yamlText]);

  const handleQuickSampleRate = (rate: string) => {
    if (/sampleRate:\s*[0-9.]+/.test(yamlText)) {
      onChangeYaml(yamlText.replace(/sampleRate:\s*[0-9.]+/, `sampleRate: ${rate}`));
    }
  };

  const handleBoostShadowPrefix = () => {
    // Increase the first prefix-cache-scorer weight inside shadowProfiles section
    const shadowIdx = yamlText.indexOf('shadowProfiles:');
    if (shadowIdx === -1) return;
    const before = yamlText.slice(0, shadowIdx);
    const after = yamlText.slice(shadowIdx);
    const updated = after.replace(
      /(pluginRef:\s*prefix-cache-scorer\s*\n\s*weight:\s*)([0-9.]+)/,
      (_, prefix: string, num: string) => `${prefix}${(parseFloat(num) + 1.5).toFixed(1)}`,
    );
    if (updated !== after) {
      onChangeYaml(before + updated);
    }
  };

  const handleEnableHeaderTrigger = () => {
    const shadowIdx = yamlText.indexOf('shadowProfiles:');
    if (shadowIdx === -1) return;
    const before = yamlText.slice(0, shadowIdx);
    let after = yamlText.slice(shadowIdx);
    if (/headerTrigger:/.test(after)) {
      after = after.replace(/headerTrigger:\s*\S+/, 'headerTrigger: x-shadow-eval');
    } else {
      after = after.replace(/(sampleRate:\s*[0-9.]+)/, '$1\n    headerTrigger: x-shadow-eval');
    }
    onChangeYaml(before + after);
  };

  const shadowProfile = parseResult.config?.shadowProfiles[0] ?? null;

  return (
    <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      {/* LEFT PANE: Live EndpointPickerConfig YAML Editor */}
      <div className="xl:col-span-5 bg-[#0e1525] border border-slate-800/90 rounded-2xl overflow-hidden flex flex-col">
        {/* Editor Header */}
        <div className="px-4 py-3 border-b border-slate-800/90 bg-[#0b111e] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-violet-400" />
            <h2 className="text-sm font-semibold text-slate-100">EndpointPickerConfig YAML</h2>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
              llm-d.ai/v1
            </span>
          </div>

          <div className="flex items-center gap-2">
            {parseResult.ok ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                <CheckCircle2 className="w-3 h-3" />
                Valid · Live Applied
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/35">
                <AlertCircle className="w-3 h-3" />
                {parseResult.errors.length} Error{parseResult.errors.length === 1 ? '' : 's'}
              </span>
            )}

            <button
              type="button"
              onClick={onResetYaml}
              title="Restore scenario default YAML"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-slate-800 text-slate-300 hover:text-slate-100 border border-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>

        {/* Quick Tweaks Strip */}
        <div className="px-3.5 py-2 border-b border-slate-800/70 bg-[#090e19] flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-1">
            Quick Tune
          </span>
          <button
            type="button"
            onClick={handleBoostShadowPrefix}
            className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-cyan-200 border border-slate-700 font-mono text-[10px] cursor-pointer"
          >
            +1.5 shadow prefix weight
          </button>
          <button
            type="button"
            onClick={() => handleQuickSampleRate(shadowProfile?.sampleRate === 0 ? '1.0' : '0.0')}
            className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-violet-200 border border-slate-700 font-mono text-[10px] cursor-pointer"
          >
            sampleRate: {shadowProfile?.sampleRate === 0 ? '1.0' : '0.0'}
          </button>
          <button
            type="button"
            onClick={handleEnableHeaderTrigger}
            className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-emerald-200 border border-slate-700 font-mono text-[10px] cursor-pointer"
          >
            set x-shadow-eval header
          </button>
        </div>

        {/* Code Editor with Line Gutter */}
        <div className="relative flex bg-[#070b13] h-[560px]">
          <div
            ref={gutterRef}
            aria-hidden="true"
            className="w-10 py-2.5 pr-2 text-right font-mono text-[11px] leading-[1.22rem] text-slate-600 select-none bg-[#090e18] border-r border-slate-800/80 overflow-hidden shrink-0"
          >
            {lines.map((_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          <textarea
            value={yamlText}
            onChange={(e) => onChangeYaml(e.target.value)}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            spellCheck={false}
            aria-label="EndpointPickerConfig YAML editor"
            className="flex-1 w-full h-full p-2.5 bg-transparent text-slate-100 font-mono text-[11px] leading-[1.22rem] resize-none focus:outline-none whitespace-pre overflow-auto"
          />
        </div>

        {/* Validation Feedback / Schema Summary */}
        <div className="p-3.5 border-t border-slate-800/90 bg-[#0b111e] space-y-2">
          {!parseResult.ok && (
            <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 p-2.5 space-y-1">
              <div className="text-[11px] font-semibold text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                Loader Validation Failed (previous valid config remains active)
              </div>
              {parseResult.errors.map((err, i) => (
                <div key={i} className="text-[11px] font-mono text-rose-200/90">
                  <span className="text-rose-400">
                    {err.line ? `L${err.line} ` : ''}
                    {err.path}:
                  </span>{' '}
                  {err.message}
                </div>
              ))}
            </div>
          )}

          {parseResult.warnings.length > 0 && (
            <div className="rounded-lg bg-amber-950/30 border border-amber-500/35 px-2.5 py-2 text-[11px] text-amber-200">
              {parseResult.warnings.join(' ')}
            </div>
          )}

          {parseResult.ok && parseResult.config && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
              <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-2">
                <div className="text-[10px] uppercase tracking-wider text-cyan-400 mb-1">
                  Primary Profile · {parseResult.config.schedulingProfiles[0]?.name}
                </div>
                <div className="flex flex-wrap gap-1">
                  {parseResult.config.schedulingProfiles[0]?.plugins.map((p, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px]"
                    >
                      {p.pluginRef}
                      {p.weight !== undefined ? `×${p.weight}` : ''}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-2">
                <div className="text-[10px] uppercase tracking-wider text-violet-400 mb-1">
                  Shadow Profile · {shadowProfile?.name ?? 'none'}
                </div>
                {shadowProfile ? (
                  <div className="space-y-1">
                    <div className="text-[10px] text-slate-300">
                      target: <span className="text-cyan-300">{shadowProfile.targetProfile}</span> ·
                      sample: <span className="text-emerald-300">{Math.round(shadowProfile.sampleRate * 100)}%</span>
                      {shadowProfile.headerTrigger && (
                        <>
                          {' '}
                          · hdr: <span className="text-violet-300">{shadowProfile.headerTrigger}</span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {shadowProfile.plugins.map((p, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 rounded bg-violet-950/60 text-violet-200 border border-violet-500/25 text-[10px]"
                        >
                          {p.pluginRef}
                          {p.weight !== undefined ? `×${p.weight}` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-500">
                    Add a shadowProfiles entry to evaluate candidates read-only.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANE: EPP Decision Breakdown Inspector */}
      <div className="xl:col-span-7 bg-[#0e1525] border border-slate-800/90 rounded-2xl overflow-hidden flex flex-col">
        {/* Inspector Header */}
        <div className="px-4 py-3 border-b border-slate-800/90 bg-[#0b111e] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              EPP Decision Breakdown · Filter → Score → Pick
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[11px]">
              <button
                type="button"
                onClick={() => setInspectMode('shadow-snapshot')}
                className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  inspectMode === 'shadow-snapshot'
                    ? 'bg-violet-500/20 text-violet-200 border border-violet-500/35'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                PR #5199 Same-Snapshot Shadow
              </button>
              <button
                type="button"
                onClick={() => setInspectMode('ab-clusters')}
                className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  inspectMode === 'ab-clusters'
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/35'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Mirrored Cluster A vs B
              </button>
            </div>
          </div>
        </div>

        {/* Recent Request Selector Strip */}
        <div className="px-4 py-2 border-b border-slate-800/70 bg-[#090e19] flex items-center gap-1.5 overflow-x-auto">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 shrink-0 mr-1">
            Requests
          </span>
          {decisions.slice(0, 16).map((d) => {
            const active = selectedDecision?.reqId === d.reqId;
            const isHdr = d.shadowEval?.triggerReason === 'headerTrigger';
            const diverged = d.shadowEval?.outcome === 'diverge_top1';
            return (
              <button
                key={d.reqId}
                type="button"
                onClick={() => onSelectReqId(d.reqId)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-md font-mono text-[10px] border transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-100 border-cyan-400/60'
                    : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${getGroupColor(d.colorIndex).dot}`} />
                <span>{d.reqId}</span>
                {isHdr && <span className="text-violet-300 font-semibold">HDR</span>}
                {diverged && <span className="text-amber-300 font-semibold">≠</span>}
              </button>
            );
          })}
        </div>

        {!selectedDecision ? (
          <div className="p-10 text-center text-sm text-slate-400 font-mono">
            Start or step the simulation to inspect EPP routing decisions.
          </div>
        ) : (
          <div className="p-4 space-y-4">
            {/* Request Context + Headers */}
            <div className="rounded-xl bg-[#090e18] border border-slate-800/90 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${getGroupColor(selectedDecision.colorIndex).dot}`}
                />
                <span className="font-semibold text-slate-100">{selectedDecision.reqId}</span>
                <span className="text-slate-400">
                  {selectedDecision.conversationId} · Turn {selectedDecision.turn}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 text-[10px]">
                  {selectedDecision.promptTokens} prompt tok ({selectedDecision.totalBlocks} blks)
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400 text-[10px]">
                  {selectedDecision.outputTokens} decode tok
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {Object.entries(selectedDecision.headers).map(([k, v]) => {
                  const isTrigger = k.toLowerCase() !== 'x-request-id';
                  return (
                    <span
                      key={k}
                      className={`px-2 py-0.5 rounded text-[10px] border ${
                        isTrigger
                          ? 'bg-violet-500/20 text-violet-200 border-violet-500/45'
                          : 'bg-slate-900 text-slate-400 border-slate-800'
                      }`}
                    >
                      {k}: {v}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* PR #5199 Shadow Runner Outcome Banner */}
            {selectedDecision.shadowEval && (
              <div
                className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 ${
                  !selectedDecision.shadowEval.ran
                    ? 'bg-slate-900/70 border-slate-800'
                    : selectedDecision.shadowEval.outcome === 'diverge_top1'
                      ? 'bg-violet-950/35 border-violet-500/45'
                      : 'bg-emerald-950/25 border-emerald-500/35'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                    <span className="font-semibold text-slate-100">
                      Shadow Profile: <code className="text-violet-300">{selectedDecision.shadowEval.shadowProfileName}</code>
                    </span>
                    <span className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-slate-900 border border-slate-700 text-slate-200">
                      trigger: {selectedDecision.shadowEval.triggerReason}
                      {selectedDecision.shadowEval.matchedHeader
                        ? ` (${selectedDecision.shadowEval.matchedHeader})`
                        : ''}
                    </span>
                    {selectedDecision.shadowEval.outcome && (
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                          selectedDecision.shadowEval.outcome === 'diverge_top1'
                            ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                            : selectedDecision.shadowEval.outcome === 'agree_top1'
                              ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                              : 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                        }`}
                      >
                        outcome: {selectedDecision.shadowEval.outcome}
                      </span>
                    )}
                    {selectedDecision.shadowEval.scoreMargin !== null &&
                      selectedDecision.shadowEval.outcome === 'diverge_top1' && (
                        <span className="px-2 py-0.5 rounded font-mono text-[10px] bg-violet-500/20 text-violet-200 border border-violet-500/35">
                          scoreMargin: +{selectedDecision.shadowEval.scoreMargin.toFixed(3)}
                        </span>
                      )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>
                      PR #5199 Read-Only <code className="text-slate-300">ScopeBuffer</code>:
                      production routing stayed invariant ({selectedDecision.clusterADecision.selectedPodId});
                      0 attribute writes &amp; 0 primary metric/trace pollution.
                    </span>
                  </div>
                </div>

                {!selectedDecision.shadowEval.ran && (
                  <button
                    type="button"
                    onClick={onSendHeaderTriggered}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-violet-500/20 text-violet-200 border border-violet-500/40 hover:bg-violet-500/30 cursor-pointer shrink-0"
                  >
                    Fire Header-Triggered Request
                  </button>
                )}
              </div>
            )}

            {/* Profile Decision Tables */}
            <div className="space-y-3">
              <DecisionBreakdownTable
                title={selectedDecision.clusterADecision.strategyLabel}
                badge="CLUSTER A · PRODUCTION"
                accent="cyan"
                decision={selectedDecision.clusterADecision}
                focusedPodId={focusedPodId}
              />

              {inspectMode === 'shadow-snapshot' ? (
                selectedDecision.shadowEval?.decision ? (
                  <DecisionBreakdownTable
                    title={`${selectedDecision.shadowEval.decision.strategyLabel} (Read-Only on Cluster A Snapshot)`}
                    badge="PR #5199 SHADOW"
                    accent="violet"
                    decision={selectedDecision.shadowEval.decision}
                    focusedPodId={focusedPodId}
                  />
                ) : (
                  <div className="rounded-xl bg-[#090e18] border border-dashed border-slate-700/80 p-4 text-xs text-slate-400 font-mono">
                    Shadow profile did not run on {selectedDecision.reqId} (trigger: skipped because{' '}
                    sampleRate did not hit and headerTrigger was absent). Click a violet{' '}
                    <span className="text-violet-300">HDR</span> request above or click{' '}
                    <span className="text-violet-300">Send Header-Triggered</span> to inspect a
                    shadow run.
                  </div>
                )
              ) : (
                <DecisionBreakdownTable
                  title={`${selectedDecision.clusterBDecision.strategyLabel} (Mirrored Cluster B State)`}
                  badge="CLUSTER B · LIVE RACE"
                  accent="emerald"
                  decision={selectedDecision.clusterBDecision}
                  focusedPodId={focusedPodId}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

interface DecisionBreakdownTableProps {
  title: string;
  badge: string;
  accent: 'cyan' | 'violet' | 'emerald';
  decision: ProfileDecision;
  focusedPodId: string | null;
}

function DecisionBreakdownTable({
  title,
  badge,
  accent,
  decision,
  focusedPodId,
}: DecisionBreakdownTableProps) {
  const maxTotal = Math.max(
    0.01,
    ...decision.podBreakdowns.map((b) => (b.filteredOut ? 0 : b.totalScore)),
  );

  const badgeClass =
    accent === 'violet'
      ? 'bg-violet-500/15 text-violet-300 border-violet-500/35'
      : accent === 'emerald'
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
        : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';

  const barClass =
    accent === 'violet'
      ? 'bg-violet-400'
      : accent === 'emerald'
        ? 'bg-emerald-400'
        : 'bg-cyan-400';

  return (
    <div className="rounded-xl bg-[#090e18] border border-slate-800/90 overflow-hidden">
      <div className="px-3.5 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-[#0b111e]">
        <div className="flex items-center gap-2">
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${badgeClass}`}>
            {badge}
          </span>
          <span className="text-xs font-semibold text-slate-100">{title}</span>
        </div>

        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
          {decision.filterSteps.length > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">
              <Filter className="w-2.5 h-2.5" />
              {decision.filterSteps.map((f) =>
                f.usedFallbackOnEmpty
                  ? `${f.pluginName} (fallback)`
                  : `${f.pluginName} (-${f.eliminatedPodIds.length})`,
              ).join(', ')}
            </span>
          )}
          <span>
            picker: <strong className="text-slate-200">{decision.pickerName}</strong>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-800/80 text-[10px] text-slate-400 bg-slate-950/50">
              <th className="py-2 px-3">Pod</th>
              <th className="py-2 px-2">State (Prefix · Q · KV)</th>
              {decision.scorerNames.map((name) => (
                <th key={name} className="py-2 px-2 text-right whitespace-nowrap">
                  {name.replace('-scorer', '').replace('kv-cache-utilization', 'kv-util')}
                </th>
              ))}
              <th className="py-2 px-3 text-right">Total Score</th>
            </tr>
          </thead>
          <tbody>
            {decision.podBreakdowns.map((row) => {
              const isFocused = focusedPodId === row.podId;
              return (
                <tr
                  key={row.podId}
                  className={`border-b border-slate-800/50 last:border-b-0 ${
                    row.selected
                      ? 'bg-slate-800/55'
                      : isFocused
                        ? 'bg-slate-900/70'
                        : ''
                  }`}
                >
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-slate-100">{row.podId}</span>
                      {row.selected && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          <Trophy className="w-2.5 h-2.5" />
                          PICK
                        </span>
                      )}
                      {row.filteredOut && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          FILTERED
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-2 px-2 text-[10px] text-slate-400 whitespace-nowrap">
                    <span className="text-emerald-300">
                      {row.prefixMatchBlocks}/{row.totalPromptBlocks}b
                    </span>
                    <span className="text-slate-600"> · </span>
                    <span>Q:{row.waitingQueue}</span>
                    <span className="text-slate-600"> · </span>
                    <span className={row.kvUsagePercent > 0.72 ? 'text-rose-300' : 'text-slate-300'}>
                      KV:{Math.round(row.kvUsagePercent * 100)}%
                    </span>
                  </td>

                  {decision.scorerNames.map((scorer) => {
                    if (row.filteredOut) {
                      return (
                        <td key={scorer} className="py-2 px-2 text-right text-slate-600">
                          —
                        </td>
                      );
                    }
                    const raw = row.rawScores[scorer] ?? 0;
                    const weighted = row.weightedScores[scorer] ?? 0;
                    return (
                      <td key={scorer} className="py-2 px-2 text-right whitespace-nowrap">
                        <span className="text-slate-100 font-medium">{weighted.toFixed(2)}</span>
                        <span className="text-slate-500 text-[10px]"> ({raw.toFixed(2)})</span>
                      </td>
                    );
                  })}

                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {row.filteredOut ? (
                      <span className="text-rose-400 text-[10px]">{row.filteredBy}</span>
                    ) : (
                      <div className="inline-flex items-center justify-end gap-2 min-w-[92px]">
                        <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barClass}`}
                            style={{
                              width: `${Math.max(4, Math.round((row.totalScore / maxTotal) * 100))}%`,
                            }}
                          />
                        </div>
                        <span
                          className={`font-semibold ${
                            row.selected ? 'text-slate-50' : 'text-slate-300'
                          }`}
                        >
                          {row.totalScore.toFixed(2)}
                        </span>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
