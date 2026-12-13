import { GPUCluster } from './cluster';
import { parseEndpointPickerConfig } from './config';
import {
  createPickerTieBreakState,
  evaluateEppProfile,
  evaluateRoundRobin,
  evaluateShadowOnSnapshot,
  type PickerTieBreakState,
} from './epp';
import { SeededRng } from './prng';
import type {
  ArenaSnapshot,
  BaselineMode,
  EndpointPickerConfig,
  FlightPacket,
  PluginSpec,
  ProfileDecision,
  RoutedDecisionRecord,
  ScenarioPreset,
  ShadowEvaluationRecord,
  ShadowMetrics,
  ShadowProfileConfig,
  SimRequest,
  TelemetryPoint,
  WorkloadConfig,
} from './types';
import { cloneRequest, WorkloadGenerator } from './workload';

const MAX_RECENT_DECISIONS = 40;
const MAX_HISTORY_POINTS = 75;
const HISTORY_SAMPLE_EVERY_TICKS = 8; // every 200ms simulated time
const FLIGHT_TTL_TICKS = 10;

/**
 * Orchestrates two synchronized GPU clusters (Left: Baseline/Primary vs.
 * Right: Candidate/Shadow) driven by the exact same multi-turn request stream,
 * while also executing authentic PR #5199 read-only shadow evaluation against
 * Cluster A's live pod snapshot.
 */
export class DualClusterSimulator {
  private preset: ScenarioPreset;
  private config: EndpointPickerConfig;
  private pluginsByName: Map<string, PluginSpec>;

  private clusterA: GPUCluster;
  private clusterB: GPUCluster;
  private workload: WorkloadGenerator;

  private tieStateA: PickerTieBreakState;
  private tieStateB: PickerTieBreakState;
  private shadowTieState: PickerTieBreakState;

  private pickerRngA: SeededRng;
  private pickerRngB: SeededRng;
  private shadowSampleRng: SeededRng;
  private shadowPickerRng: SeededRng;

  private tick = 0;
  private totalGeneratedRequests = 0;

  private recentDecisions: RoutedDecisionRecord[] = [];
  private latestDecisionA: ProfileDecision | null = null;
  private latestDecisionB: ProfileDecision | null = null;
  private history: TelemetryPoint[] = [];
  private flights: FlightPacket[] = [];

  // PR #5199 Shadow evaluation telemetry counters
  private shadowEvaluated = 0;
  private shadowSkipped = 0;
  private shadowHeaderTriggered = 0;
  private shadowSampled = 0;
  private shadowAgree = 0;
  private shadowDiverge = 0;
  private shadowAllFiltered = 0;
  private shadowMarginSum = 0;
  private shadowMarginCount = 0;

  constructor(preset: ScenarioPreset, overrideYaml?: string) {
    this.preset = preset;
    const parsed = parseEndpointPickerConfig(overrideYaml ?? preset.yaml);
    if (!parsed.ok || !parsed.config) {
      throw new Error(
        `Invalid preset YAML for '${preset.id}': ${parsed.errors.map((e) => e.message).join('; ')}`,
      );
    }
    this.config = parsed.config;
    this.pluginsByName = new Map(this.config.plugins.map((p) => [p.name, p]));

    this.clusterA = new GPUCluster(preset.hardware);
    this.clusterB = new GPUCluster(preset.hardware);
    this.workload = new WorkloadGenerator(preset.seed, preset.hardware.blockSizeTokens, preset.workload);

    this.tieStateA = createPickerTieBreakState();
    this.tieStateB = createPickerTieBreakState();
    this.shadowTieState = createPickerTieBreakState();

    const baseRng = new SeededRng(preset.seed ^ 0x5199a1b2);
    this.pickerRngA = baseRng.fork(1);
    this.pickerRngB = baseRng.fork(2);
    this.shadowSampleRng = baseRng.fork(3);
    this.shadowPickerRng = baseRng.fork(4);
  }

  /** Hot-applies a newly validated EndpointPickerConfig live without resetting pod state. */
  applyConfig(newConfig: EndpointPickerConfig): void {
    this.config = newConfig;
    this.pluginsByName = new Map(newConfig.plugins.map((p) => [p.name, p]));
  }

  updateWorkload(partial: Partial<WorkloadConfig>): void {
    this.workload.updateConfig(partial);
  }

  getBaselineMode(): BaselineMode {
    return this.preset.baselineMode;
  }

  getActiveShadowProfile(): ShadowProfileConfig | null {
    const primaryName = this.config.schedulingProfiles[0]?.name;
    if (!primaryName) return null;
    return (
      this.config.shadowProfiles.find((s) => s.targetProfile === primaryName) ??
      this.config.shadowProfiles[0] ??
      null
    );
  }

  /** Advances the synchronized dual-cluster simulation by `ticks` discrete ticks. */
  step(ticks = 1): void {
    for (let t = 0; t < ticks; t++) {
      this.tick++;
      const arrivals = this.workload.generateForTick(this.tick, this.preset.hardware.tickMs);
      for (const req of arrivals) {
        this.routeRequest(req);
      }

      this.clusterA.step(this.tick);
      this.clusterB.step(this.tick);

      // Prune expired flight animations
      if (this.flights.length > 0) {
        this.flights = this.flights.filter((f) => this.tick - f.createdTick <= FLIGHT_TTL_TICKS);
      }

      if (this.tick % HISTORY_SAMPLE_EVERY_TICKS === 0) {
        this.recordHistoryPoint();
      }
    }
  }

  /** Injects an immediate burst of synchronized requests into both clusters. */
  injectBurst(count = 12): void {
    const burst = this.workload.createBurst(this.tick, this.preset.hardware.tickMs, count);
    for (const req of burst) {
      this.routeRequest(req);
    }
  }

  /** Injects one request explicitly carrying the active shadow profile's header trigger. */
  sendHeaderTriggeredRequest(): RoutedDecisionRecord {
    const activeShadow = this.getActiveShadowProfile();
    const headerName = activeShadow?.headerTrigger ?? this.workload.getConfig().headerName ?? 'x-shadow-eval';
    const headerValue =
      headerName.toLowerCase() === 'x-shadow-eval'
        ? 'true'
        : (activeShadow?.name ?? 'true');
    const req = this.workload.createHeaderTriggeredRequest(
      this.tick,
      this.preset.hardware.tickMs,
      headerName,
      headerValue,
    );
    return this.routeRequest(req);
  }

  private routeRequest(req: SimRequest): RoutedDecisionRecord {
    this.totalGeneratedRequests++;
    const reqA = cloneRequest(req);
    const reqB = cloneRequest(req);

    const primaryProfile = this.config.schedulingProfiles[0];
    const activeShadow = this.getActiveShadowProfile();
    const viewsA = this.clusterA.getCandidateViews();
    const viewsB = this.clusterB.getCandidateViews();

    // Cluster A: Round-Robin baseline OR Primary schedulingProfile
    const decisionA =
      this.preset.baselineMode === 'round-robin'
        ? evaluateRoundRobin(reqA, viewsA, this.tieStateA)
        : evaluateEppProfile(
            primaryProfile,
            this.pluginsByName,
            reqA,
            viewsA,
            this.tieStateA,
            this.pickerRngA,
            this.preset.hardware.blockSizeTokens,
            `Primary: ${primaryProfile.name}`,
          );

    // Authentic PR #5199 read-only shadow evaluation against Cluster A's live snapshot
    let shadowEval: ShadowEvaluationRecord | null = null;
    if (activeShadow) {
      shadowEval = evaluateShadowOnSnapshot(
        activeShadow,
        decisionA,
        this.pluginsByName,
        reqA,
        viewsA,
        this.shadowTieState,
        this.shadowSampleRng,
        this.shadowPickerRng,
        this.preset.hardware.blockSizeTokens,
      );
      this.recordShadowEvalStats(shadowEval);
    }

    // Cluster B: Candidate profile running live in mirrored A/B race
    // - In round-robin baseline mode, Cluster B runs the primary EPP profile.
    // - In primary-profile mode, Cluster B runs the shadow profile (if configured), else primary.
    const clusterBProfile =
      this.preset.baselineMode === 'round-robin'
        ? primaryProfile
        : (activeShadow ?? primaryProfile);

    const decisionB = evaluateEppProfile(
      clusterBProfile,
      this.pluginsByName,
      reqB,
      viewsB,
      this.tieStateB,
      this.pickerRngB,
      this.preset.hardware.blockSizeTokens,
      this.preset.baselineMode === 'round-robin'
        ? `EPP: ${primaryProfile.name}`
        : activeShadow
          ? `Shadow Live: ${activeShadow.name}`
          : `Primary: ${primaryProfile.name}`,
    );

    const hitRatioA = this.clusterA.enqueue(decisionA.selectedPodId, reqA);
    const hitRatioB = this.clusterB.enqueue(decisionB.selectedPodId, reqB);

    this.latestDecisionA = decisionA;
    this.latestDecisionB = decisionB;

    const diverged =
      shadowEval?.ran === true
        ? shadowEval.outcome === 'diverge_top1'
        : decisionA.selectedPodId !== decisionB.selectedPodId;

    const headerTriggered = shadowEval?.triggerReason === 'headerTrigger';

    if (decisionA.selectedPodId) {
      this.flights.push({
        id: `${req.id}-A`,
        reqId: req.id,
        cluster: 'A',
        targetPodId: decisionA.selectedPodId,
        colorIndex: req.colorIndex,
        createdTick: this.tick,
        cacheHitRatio: hitRatioA,
        diverged,
        headerTriggered,
      });
    }
    if (decisionB.selectedPodId) {
      this.flights.push({
        id: `${req.id}-B`,
        reqId: req.id,
        cluster: 'B',
        targetPodId: decisionB.selectedPodId,
        colorIndex: req.colorIndex,
        createdTick: this.tick,
        cacheHitRatio: hitRatioB,
        diverged,
        headerTriggered,
      });
    }
    if (this.flights.length > 24) {
      this.flights = this.flights.slice(-24);
    }

    const record: RoutedDecisionRecord = {
      reqId: req.id,
      seq: req.seq,
      tick: this.tick,
      timeMs: this.tick * this.preset.hardware.tickMs,
      conversationId: req.conversationId,
      colorIndex: req.colorIndex,
      turn: req.turn,
      promptTokens: req.promptTokens,
      outputTokens: req.outputTokens,
      totalBlocks: req.blockHashes.length,
      headers: { ...req.headers },
      clusterADecision: decisionA,
      clusterBDecision: decisionB,
      shadowEval,
      clusterACacheHitRatio: hitRatioA,
      clusterBCacheHitRatio: hitRatioB,
    };

    this.recentDecisions.unshift(record);
    if (this.recentDecisions.length > MAX_RECENT_DECISIONS) {
      this.recentDecisions.length = MAX_RECENT_DECISIONS;
    }

    return record;
  }

  private recordShadowEvalStats(ev: ShadowEvaluationRecord): void {
    if (!ev.ran) {
      this.shadowSkipped++;
      return;
    }
    this.shadowEvaluated++;
    if (ev.triggerReason === 'headerTrigger') this.shadowHeaderTriggered++;
    if (ev.triggerReason === 'sampleRate') this.shadowSampled++;

    if (ev.outcome === 'agree_top1') this.shadowAgree++;
    else if (ev.outcome === 'diverge_top1') this.shadowDiverge++;
    else if (ev.outcome === 'shadow_all_filtered') this.shadowAllFiltered++;

    if (ev.scoreMargin !== null && ev.outcome === 'diverge_top1') {
      this.shadowMarginSum += ev.scoreMargin;
      this.shadowMarginCount++;
    }
  }

  private getShadowMetrics(): ShadowMetrics {
    const evals = this.shadowEvaluated;
    return {
      evaluatedCount: evals,
      skippedCount: this.shadowSkipped,
      headerTriggeredCount: this.shadowHeaderTriggered,
      sampledCount: this.shadowSampled,
      agreeCount: this.shadowAgree,
      divergeCount: this.shadowDiverge,
      shadowAllFilteredCount: this.shadowAllFiltered,
      divergenceRate: evals > 0 ? this.shadowDiverge / evals : 0,
      avgScoreMargin: this.shadowMarginCount > 0 ? this.shadowMarginSum / this.shadowMarginCount : 0,
    };
  }

  private recordHistoryPoint(): void {
    const simTimeMs = this.tick * this.preset.hardware.tickMs;
    const mA = this.clusterA.getMetrics(simTimeMs);
    const mB = this.clusterB.getMetrics(simTimeMs);
    const sm = this.getShadowMetrics();

    this.history.push({
      timeSec: simTimeMs / 1000,
      ttftA: mA.avgTtftMs,
      ttftB: mB.avgTtftMs,
      hitRateA: mA.prefixCacheHitRate * 100,
      hitRateB: mB.prefixCacheHitRate * 100,
      queueA: mA.totalQueueDepth,
      queueB: mB.totalQueueDepth,
      divergenceRate: sm.divergenceRate * 100,
    });
    if (this.history.length > MAX_HISTORY_POINTS) {
      this.history.shift();
    }
  }

  snapshot(): ArenaSnapshot {
    const simTimeMs = this.tick * this.preset.hardware.tickMs;
    const activeShadow = this.getActiveShadowProfile();
    const primaryName = this.config.schedulingProfiles[0]?.name ?? 'default';

    const clusterALabel =
      this.preset.baselineMode === 'round-robin'
        ? this.preset.clusterALabel
        : `Primary · ${primaryName}`;

    const clusterBLabel =
      this.preset.baselineMode === 'round-robin'
        ? `Candidate · EPP (${primaryName})`
        : activeShadow
          ? `Shadow · ${activeShadow.name}`
          : `Candidate · ${primaryName}`;

    return {
      tick: this.tick,
      simTimeMs,
      clusterALabel,
      clusterBLabel,
      baselineMode: this.preset.baselineMode,
      podsA: this.clusterA.snapshotPods(),
      podsB: this.clusterB.snapshotPods(),
      metricsA: this.clusterA.getMetrics(simTimeMs),
      metricsB: this.clusterB.getMetrics(simTimeMs),
      shadowMetrics: this.getShadowMetrics(),
      recentDecisions: [...this.recentDecisions],
      latestDecisionA: this.latestDecisionA,
      latestDecisionB: this.latestDecisionB,
      history: [...this.history],
      flights: [...this.flights],
      activeShadowProfileName: activeShadow?.name ?? null,
      activeHeaderTrigger: activeShadow?.headerTrigger ?? null,
      totalGeneratedRequests: this.totalGeneratedRequests,
    };
  }
}
