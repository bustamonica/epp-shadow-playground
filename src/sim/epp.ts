import { isFilterType, isPickerType, isScorerType } from './config';
import type { SeededRng } from './prng';
import type {
  FilterStepTrace,
  PluginSpec,
  PodScoreBreakdown,
  PrefixScorerParams,
  ProfileDecision,
  SchedulingProfileConfig,
  ShadowEvaluationRecord,
  ShadowOutcome,
  ShadowProfileConfig,
  SimRequest,
  UtilizationFilterParams,
  UtilizationMetric,
} from './types';

export interface CandidatePodView {
  id: string;
  address: string;
  waitingQueueSize: number;
  runningCount: number;
  activeRequests: number;
  kvUsagePercent: number;
  matchPrefix: (blockHashes: readonly string[]) => { matchedBlocks: number; totalBlocks: number };
}

export interface PickerTieBreakState {
  maxScoreCounter: number;
  roundRobinCounter: number;
}

export function createPickerTieBreakState(): PickerTieBreakState {
  return { maxScoreCounter: 0, roundRobinCounter: 0 };
}

function clamp01(score: number): number {
  if (score < 0) return 0;
  if (score > 1) return 1;
  return score;
}

/**
 * Evaluates a baseline Round-Robin load balancer (Envoy default without EPP).
 * Still computes prefix match metadata per pod for transparent inspection.
 */
export function evaluateRoundRobin(
  request: SimRequest,
  pods: readonly CandidatePodView[],
  tieState: PickerTieBreakState,
): ProfileDecision {
  if (pods.length === 0) {
    return {
      profileName: 'round-robin',
      strategyLabel: 'Round-Robin (Baseline)',
      selectedPodId: null,
      allFiltered: true,
      filterSteps: [],
      podBreakdowns: [],
      scorerNames: [],
      pickerName: 'round-robin',
    };
  }

  const idx = tieState.roundRobinCounter % pods.length;
  tieState.roundRobinCounter++;
  const chosen = pods[idx];

  const podBreakdowns: PodScoreBreakdown[] = pods.map((pod) => {
    const match = pod.matchPrefix(request.blockHashes);
    return {
      podId: pod.id,
      address: pod.address,
      filteredOut: false,
      filteredBy: null,
      rawScores: {},
      weightedScores: {},
      totalScore: pod.id === chosen.id ? 1 : 0,
      selected: pod.id === chosen.id,
      prefixMatchBlocks: match.matchedBlocks,
      totalPromptBlocks: match.totalBlocks,
      waitingQueue: pod.waitingQueueSize,
      runningCount: pod.runningCount,
      kvUsagePercent: pod.kvUsagePercent,
    };
  });

  return {
    profileName: 'round-robin',
    strategyLabel: 'Round-Robin (Envoy Baseline)',
    selectedPodId: chosen.id,
    allFiltered: false,
    filterSteps: [],
    podBreakdowns,
    scorerNames: [],
    pickerName: 'round-robin',
  };
}

/**
 * Executes an authentic llm-d-router `Filter -> Score -> Pick` cycle for a
 * primary `SchedulingProfile` or read-only `ShadowProfile`.
 */
export function evaluateEppProfile(
  profile: SchedulingProfileConfig | ShadowProfileConfig,
  pluginsByName: ReadonlyMap<string, PluginSpec>,
  request: SimRequest,
  pods: readonly CandidatePodView[],
  tieState: PickerTieBreakState,
  pickerRng: SeededRng,
  blockSizeTokens: number,
  strategyLabel?: string,
): ProfileDecision {
  const filters: PluginSpec[] = [];
  const scorers: Array<{ spec: PluginSpec; weight: number }> = [];
  let pickerSpec: PluginSpec | null = null;

  for (const ref of profile.plugins) {
    const spec = pluginsByName.get(ref.pluginRef);
    if (!spec) continue;
    if (isFilterType(spec.type)) {
      filters.push(spec);
    } else if (isScorerType(spec.type)) {
      scorers.push({ spec, weight: ref.weight ?? 1.0 });
    } else if (isPickerType(spec.type)) {
      pickerSpec = spec;
    }
  }

  // Pre-compute prefix match for every pod for transparent reporting.
  const prefixMatches = new Map<string, { matchedBlocks: number; totalBlocks: number }>();
  for (const pod of pods) {
    prefixMatches.set(pod.id, pod.matchPrefix(request.blockHashes));
  }

  // 1. FILTER STAGE
  let surviving = [...pods];
  const filteredByPod = new Map<string, string>();
  const filterSteps: FilterStepTrace[] = [];

  for (const filter of filters) {
    if (filter.type === 'utilization-filter') {
      const params = (filter.parameters ?? {}) as unknown as UtilizationFilterParams;
      const conditions = params.conditions ?? [];
      const fallbackOnEmpty = Boolean(params.fallbackOnEmpty);

      const kept: CandidatePodView[] = [];
      const eliminated: string[] = [];

      for (const pod of surviving) {
        const passes = conditions.every((cond) => readUtilMetric(pod, cond.metric) <= cond.maxValue);
        if (passes) {
          kept.push(pod);
        } else {
          eliminated.push(pod.id);
        }
      }

      if (kept.length === 0 && fallbackOnEmpty) {
        filterSteps.push({
          pluginName: filter.name,
          pluginType: filter.type,
          eliminatedPodIds: eliminated,
          usedFallbackOnEmpty: true,
        });
        // Candidates restored intact per utilization/filter.go
      } else {
        for (const id of eliminated) {
          filteredByPod.set(id, filter.name);
        }
        filterSteps.push({
          pluginName: filter.name,
          pluginType: filter.type,
          eliminatedPodIds: eliminated,
          usedFallbackOnEmpty: false,
        });
        surviving = kept;
      }

      if (surviving.length === 0) {
        break;
      }
    }
  }

  const scorerNames = scorers.map((s) => s.spec.name);
  const pickerName = pickerSpec?.name ?? 'max-score-picker';

  if (surviving.length === 0) {
    const podBreakdowns: PodScoreBreakdown[] = pods.map((pod) => {
      const m = prefixMatches.get(pod.id)!;
      return {
        podId: pod.id,
        address: pod.address,
        filteredOut: true,
        filteredBy: filteredByPod.get(pod.id) ?? null,
        rawScores: {},
        weightedScores: {},
        totalScore: 0,
        selected: false,
        prefixMatchBlocks: m.matchedBlocks,
        totalPromptBlocks: m.totalBlocks,
        waitingQueue: pod.waitingQueueSize,
        runningCount: pod.runningCount,
        kvUsagePercent: pod.kvUsagePercent,
      };
    });

    return {
      profileName: profile.name,
      strategyLabel: strategyLabel ?? profile.name,
      selectedPodId: null,
      allFiltered: true,
      filterSteps,
      podBreakdowns,
      scorerNames,
      pickerName,
    };
  }

  // 2. SCORE STAGE
  const rawByPod = new Map<string, Record<string, number>>();
  const weightedByPod = new Map<string, Record<string, number>>();
  const totalByPod = new Map<string, number>();

  for (const pod of surviving) {
    rawByPod.set(pod.id, {});
    weightedByPod.set(pod.id, {});
    totalByPod.set(pod.id, 0);
  }

  for (const { spec, weight } of scorers) {
    const scores = scoreCandidates(spec, surviving, prefixMatches, blockSizeTokens);
    for (const pod of surviving) {
      const raw = clamp01(scores.get(pod.id) ?? 0);
      const weighted = raw * weight;
      rawByPod.get(pod.id)![spec.name] = raw;
      weightedByPod.get(pod.id)![spec.name] = weighted;
      totalByPod.set(pod.id, (totalByPod.get(pod.id) ?? 0) + weighted);
    }
  }

  // 3. PICK STAGE
  const selectedPod = pickCandidate(
    pickerSpec?.type ?? 'max-score-picker',
    surviving,
    totalByPod,
    tieState,
    pickerRng,
  );

  const podBreakdowns: PodScoreBreakdown[] = pods.map((pod) => {
    const m = prefixMatches.get(pod.id)!;
    const isFiltered = filteredByPod.has(pod.id);
    return {
      podId: pod.id,
      address: pod.address,
      filteredOut: isFiltered,
      filteredBy: filteredByPod.get(pod.id) ?? null,
      rawScores: isFiltered ? {} : (rawByPod.get(pod.id) ?? {}),
      weightedScores: isFiltered ? {} : (weightedByPod.get(pod.id) ?? {}),
      totalScore: isFiltered ? 0 : (totalByPod.get(pod.id) ?? 0),
      selected: selectedPod?.id === pod.id,
      prefixMatchBlocks: m.matchedBlocks,
      totalPromptBlocks: m.totalBlocks,
      waitingQueue: pod.waitingQueueSize,
      runningCount: pod.runningCount,
      kvUsagePercent: pod.kvUsagePercent,
    };
  });

  return {
    profileName: profile.name,
    strategyLabel: strategyLabel ?? profile.name,
    selectedPodId: selectedPod?.id ?? null,
    allFiltered: selectedPod === null,
    filterSteps,
    podBreakdowns,
    scorerNames,
    pickerName,
  };
}

function readUtilMetric(pod: CandidatePodView, metric: UtilizationMetric): number {
  switch (metric) {
    case 'kv-cache-utilization':
      return pod.kvUsagePercent;
    case 'waiting-queue':
      return pod.waitingQueueSize;
    case 'running-requests':
      return pod.runningCount;
    case 'active-requests':
      return pod.activeRequests;
  }
}

function scoreCandidates(
  spec: PluginSpec,
  candidates: readonly CandidatePodView[],
  prefixMatches: ReadonlyMap<string, { matchedBlocks: number; totalBlocks: number }>,
  blockSizeTokens: number,
): Map<string, number> {
  const scores = new Map<string, number>();

  switch (spec.type) {
    case 'prefix-cache-scorer': {
      const params = (spec.parameters ?? {}) as PrefixScorerParams;
      const matchLengthWeight = params.matchLengthWeight ?? 0.0;
      const matchLengthScaleTokens = params.matchLengthScaleTokens ?? 8192;
      for (const pod of candidates) {
        const m = prefixMatches.get(pod.id);
        if (!m || m.totalBlocks === 0) {
          scores.set(pod.id, 0);
          continue;
        }
        const matchRatioScore = m.matchedBlocks / m.totalBlocks;
        let matchLengthScore = 0;
        if (matchLengthWeight > 0 && blockSizeTokens > 0) {
          const norm = Math.min(1.0, (m.matchedBlocks * blockSizeTokens) / matchLengthScaleTokens);
          matchLengthScore = norm * norm;
        }
        scores.set(
          pod.id,
          matchLengthWeight * matchLengthScore + (1.0 - matchLengthWeight) * matchRatioScore,
        );
      }
      return scores;
    }

    case 'queue-scorer': {
      let minQ = Infinity;
      let maxQ = -Infinity;
      for (const pod of candidates) {
        if (pod.waitingQueueSize < minQ) minQ = pod.waitingQueueSize;
        if (pod.waitingQueueSize > maxQ) maxQ = pod.waitingQueueSize;
      }
      if (maxQ === minQ) {
        for (const pod of candidates) scores.set(pod.id, 1.0);
        return scores;
      }
      const span = maxQ - minQ;
      for (const pod of candidates) {
        scores.set(pod.id, (maxQ - pod.waitingQueueSize) / span);
      }
      return scores;
    }

    case 'kv-cache-utilization-scorer': {
      for (const pod of candidates) {
        scores.set(pod.id, 1.0 - pod.kvUsagePercent);
      }
      return scores;
    }

    case 'running-requests-scorer': {
      let minR = Infinity;
      let maxR = -Infinity;
      for (const pod of candidates) {
        if (pod.runningCount < minR) minR = pod.runningCount;
        if (pod.runningCount > maxR) maxR = pod.runningCount;
      }
      if (maxR === minR) {
        for (const pod of candidates) scores.set(pod.id, 1.0);
        return scores;
      }
      const span = maxR - minR;
      for (const pod of candidates) {
        scores.set(pod.id, (maxR - pod.runningCount) / span);
      }
      return scores;
    }

    default:
      return scores;
  }
}

function pickCandidate(
  pickerType: string,
  candidates: readonly CandidatePodView[],
  totalByPod: ReadonlyMap<string, number>,
  tieState: PickerTieBreakState,
  rng: SeededRng,
): CandidatePodView | null {
  if (candidates.length === 0) return null;

  if (pickerType === 'random-picker') {
    return candidates[Math.floor(rng.next() * candidates.length)];
  }

  if (pickerType === 'weighted-random-picker') {
    let totalWeight = 0;
    for (const c of candidates) {
      totalWeight += Math.max(0, totalByPod.get(c.id) ?? 0);
    }
    if (totalWeight <= 0) {
      return candidates[Math.floor(rng.next() * candidates.length)];
    }
    let threshold = rng.next() * totalWeight;
    for (const c of candidates) {
      threshold -= Math.max(0, totalByPod.get(c.id) ?? 0);
      if (threshold <= 0) return c;
    }
    return candidates[candidates.length - 1];
  }

  // Default: max-score-picker (highest score, deterministic round-robin tie-break per maxscore/picker.go)
  const sorted = [...candidates].sort((a, b) => {
    const sa = totalByPod.get(a.id) ?? 0;
    const sb = totalByPod.get(b.id) ?? 0;
    if (Math.abs(sb - sa) > 1e-9) return sb - sa;
    return a.id.localeCompare(b.id);
  });

  const topScore = totalByPod.get(sorted[0].id) ?? 0;
  const topTier = sorted.filter((c) => Math.abs((totalByPod.get(c.id) ?? 0) - topScore) <= 1e-9);
  const counter = tieState.maxScoreCounter++;
  return topTier[counter % topTier.length];
}

/**
 * Matches `pkg/epp/scheduling/shadow.go` `shouldRun`:
 * - Checks `headerTrigger` case-insensitively (matches when trimmed value equals
 *   `shadowProfile.name`, or `'true'` for boolean canary headers like `x-shadow-eval: true`).
 * - Falls back to random `sampleRate` in `[0.0, 1.0]`.
 */
export function shouldRunShadowProfile(
  shadow: ShadowProfileConfig,
  headers: Record<string, string>,
  sampleRng: SeededRng,
): { ran: boolean; triggerReason: 'headerTrigger' | 'sampleRate' | 'skipped'; matchedHeader?: string } {
  if (shadow.headerTrigger && shadow.name) {
    const targetKey = shadow.headerTrigger.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === targetKey) {
        const trimmed = v.trim();
        if (trimmed === shadow.name || trimmed.toLowerCase() === 'true') {
          return {
            ran: true,
            triggerReason: 'headerTrigger',
            matchedHeader: `${k}: ${trimmed}`,
          };
        }
      }
    }
  }

  if (shadow.sampleRate <= 0) {
    return { ran: false, triggerReason: 'skipped' };
  }
  if (shadow.sampleRate >= 1) {
    return { ran: true, triggerReason: 'sampleRate' };
  }
  if (sampleRng.next() < shadow.sampleRate) {
    return { ran: true, triggerReason: 'sampleRate' };
  }
  return { ran: false, triggerReason: 'skipped' };
}

/**
 * Classifies Primary vs. Shadow routing comparison identically to
 * `compareShadowResult` in `pkg/epp/scheduling/shadow.go` (PR #5199).
 */
export function compareShadowDecision(
  targetDecision: ProfileDecision,
  shadowDecision: ProfileDecision,
): { outcome: ShadowOutcome; scoreMargin: number | null } {
  const targetTop1 = targetDecision.selectedPodId;
  const shadowTop1 = shadowDecision.selectedPodId;

  if (!targetTop1 && !shadowTop1) {
    return { outcome: 'both_all_filtered', scoreMargin: null };
  }
  if (!targetTop1) {
    return { outcome: 'target_all_filtered', scoreMargin: null };
  }
  if (!shadowTop1) {
    return { outcome: 'shadow_all_filtered', scoreMargin: null };
  }
  if (targetTop1 === shadowTop1) {
    return { outcome: 'agree_top1', scoreMargin: 0 };
  }

  const shadowBreakdown = shadowDecision.podBreakdowns.find((b) => b.podId === shadowTop1 && !b.filteredOut);
  const targetBreakdown = shadowDecision.podBreakdowns.find((b) => b.podId === targetTop1 && !b.filteredOut);

  if (shadowBreakdown && targetBreakdown) {
    return {
      outcome: 'diverge_top1',
      scoreMargin: shadowBreakdown.totalScore - targetBreakdown.totalScore,
    };
  }
  return { outcome: 'diverge_top1', scoreMargin: null };
}

/**
 * Runs one read-only PR #5199 shadow evaluation against the exact same pod
 * snapshot seen by the primary scheduling profile. Does not mutate pods.
 */
export function evaluateShadowOnSnapshot(
  shadow: ShadowProfileConfig,
  primaryDecision: ProfileDecision,
  pluginsByName: ReadonlyMap<string, PluginSpec>,
  request: SimRequest,
  pods: readonly CandidatePodView[],
  shadowTieState: PickerTieBreakState,
  sampleRng: SeededRng,
  pickerRng: SeededRng,
  blockSizeTokens: number,
): ShadowEvaluationRecord {
  const trigger = shouldRunShadowProfile(shadow, request.headers, sampleRng);
  if (!trigger.ran) {
    return {
      shadowProfileName: shadow.name,
      targetProfileName: shadow.targetProfile,
      ran: false,
      triggerReason: 'skipped',
      outcome: null,
      scoreMargin: null,
      decision: null,
    };
  }

  const decision = evaluateEppProfile(
    shadow,
    pluginsByName,
    request,
    pods,
    shadowTieState,
    pickerRng,
    blockSizeTokens,
    `Shadow: ${shadow.name}`,
  );
  const { outcome, scoreMargin } = compareShadowDecision(primaryDecision, decision);

  return {
    shadowProfileName: shadow.name,
    targetProfileName: shadow.targetProfile,
    ran: true,
    triggerReason: trigger.triggerReason,
    matchedHeader: trigger.matchedHeader,
    outcome,
    scoreMargin,
    decision,
  };
}
