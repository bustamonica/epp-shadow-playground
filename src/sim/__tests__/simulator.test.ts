import { describe, expect, it } from 'vitest';
import { DualClusterSimulator } from '../arena';
import { GPUCluster } from '../cluster';
import { parseEndpointPickerConfig } from '../config';
import {
  compareShadowDecision,
  createPickerTieBreakState,
  evaluateEppProfile,
  evaluateShadowOnSnapshot,
  shouldRunShadowProfile,
} from '../epp';
import { PagedKVCachePool } from '../kvCache';
import { getPresetById, SCENARIO_PRESETS } from '../presets';
import { SeededRng } from '../prng';
import type { SimRequest } from '../types';

describe('EndpointPickerConfig YAML parser & validation (llm-d.ai/v1 + PR #5199)', () => {
  it('parses all 5 built-in scenario presets without errors', () => {
    for (const preset of SCENARIO_PRESETS) {
      const res = parseEndpointPickerConfig(preset.yaml);
      expect(res.ok, `Preset ${preset.id} failed: ${JSON.stringify(res.errors)}`).toBe(true);
      expect(res.config?.kind).toBe('EndpointPickerConfig');
      expect(res.config?.apiVersion).toBe('llm-d.ai/v1');
    }
  });

  it('applies default scorer weight (1.0) and default max-score-picker to primary and shadow profiles', () => {
    const res = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: queue-scorer
  - type: prefix-cache-scorer
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
shadowProfiles:
  - name: shadow-a
    targetProfile: default
    sampleRate: 0.5
    plugins:
      - pluginRef: prefix-cache-scorer
`);
    expect(res.ok).toBe(true);
    const primary = res.config!.schedulingProfiles[0];
    expect(primary.plugins.find((p) => p.pluginRef === 'queue-scorer')?.weight).toBe(1.0);
    expect(primary.plugins.some((p) => p.pluginRef === 'max-score-picker')).toBe(true);

    const shadow = res.config!.shadowProfiles[0];
    expect(shadow.plugins.find((p) => p.pluginRef === 'prefix-cache-scorer')?.weight).toBe(1.0);
    expect(shadow.plugins.some((p) => p.pluginRef === 'max-score-picker')).toBe(true);
  });

  it('rejects shadowProfiles validation errors matching pkg/epp/config/loader/validation.go', () => {
    // Name conflict with primary profile
    const conflict = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: queue-scorer
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
shadowProfiles:
  - name: default
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: queue-scorer
`);
    expect(conflict.ok).toBe(false);
    expect(conflict.errors.some((e) => e.message.includes('conflicts with a primary'))).toBe(true);

    // Undefined targetProfile
    const badTarget = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: queue-scorer
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
shadowProfiles:
  - name: candidate
    targetProfile: nonexistent
    sampleRate: 0.2
    plugins:
      - pluginRef: queue-scorer
`);
    expect(badTarget.ok).toBe(false);
    expect(badTarget.errors.some((e) => e.message.includes('undefined targetProfile'))).toBe(true);

    // sampleRate outside [0.0, 1.0]
    const badSample = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: queue-scorer
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
shadowProfiles:
  - name: candidate
    targetProfile: default
    sampleRate: 1.5
    plugins:
      - pluginRef: queue-scorer
`);
    expect(badSample.ok).toBe(false);
    expect(badSample.errors.some((e) => e.message.includes('sampleRate'))).toBe(true);

    // Undefined pluginRef in shadowProfile
    const badRef = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: queue-scorer
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
shadowProfiles:
  - name: candidate
    targetProfile: default
    sampleRate: 0.5
    plugins:
      - pluginRef: missing-scorer
`);
    expect(badRef.ok).toBe(false);
    expect(badRef.errors.some((e) => e.message.includes('undefined plugin'))).toBe(true);
  });

  it('rejects invalid utilization-filter parameters and duplicate pickers', () => {
    const badFilter = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - name: bad-util
    type: utilization-filter
    parameters:
      conditions:
        - metric: kv-cache-utilization
          maxValue: 1.4
  - type: max-score-picker
  - type: random-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: bad-util
      - pluginRef: max-score-picker
      - pluginRef: random-picker
`);
    expect(badFilter.ok).toBe(false);
    expect(badFilter.errors.some((e) => e.message.includes('fraction'))).toBe(true);
    expect(badFilter.errors.some((e) => e.message.includes('more than one picker'))).toBe(true);
  });
});

describe('PagedKVCachePool (prefix matching, LRU eviction, ref-counting)', () => {
  it('matches contiguous prefixes and reuses cached blocks across turns', () => {
    const pool = new PagedKVCachePool(8, 32);
    const turn1 = ['h0', 'h1', 'h2', 'h3'];
    const alloc1 = pool.allocatePrompt(turn1, 'conv-1', 0, 1);
    expect(alloc1.ok).toBe(true);
    expect(alloc1.matchedBlocks).toBe(0);
    expect(alloc1.allocatedNewBlocks).toBe(4);
    expect(pool.activeBlocksCount).toBe(4);

    // Release turn 1 -> blocks stay warm in cached state
    pool.releaseSlots(alloc1.pinnedSlots, 2, false);
    expect(pool.activeBlocksCount).toBe(0);
    expect(pool.cachedBlocksCount).toBe(4);

    // Turn 2 extends turn 1 with 2 new blocks -> 4 cache hits, only 2 new allocations!
    const turn2 = ['h0', 'h1', 'h2', 'h3', 'h4', 'h5'];
    const alloc2 = pool.allocatePrompt(turn2, 'conv-1', 0, 3);
    expect(alloc2.ok).toBe(true);
    expect(alloc2.matchedBlocks).toBe(4);
    expect(alloc2.allocatedNewBlocks).toBe(2);
    expect(pool.activeBlocksCount).toBe(6);
  });

  it('evicts least-recently-used unreferenced cached blocks when full and refuses to evict pinned active blocks', () => {
    const pool = new PagedKVCachePool(4, 32);
    const a1 = pool.allocatePrompt(['a0', 'a1'], 'g1', 0, 1);
    pool.releaseSlots(a1.pinnedSlots, 2, false); // cached, lastAccessed = 2

    const a2 = pool.allocatePrompt(['b0', 'b1'], 'g2', 1, 5);
    pool.releaseSlots(a2.pinnedSlots, 6, false); // cached, lastAccessed = 6

    // All 4 slots cached; allocating 2 new blocks must evict ['a0', 'a1'] (LRU) and keep ['b0', 'b1']
    const a3 = pool.allocatePrompt(['c0', 'c1'], 'g3', 2, 10);
    expect(a3.ok).toBe(true);
    expect(a3.evictedBlocks).toBe(2);
    expect(pool.totalEvictions).toBe(2);
    expect(pool.matchPrefix(['a0', 'a1']).matchedBlocks).toBe(0);
    expect(pool.matchPrefix(['b0', 'b1']).matchedBlocks).toBe(2);

    // Pin remaining 2 slots so all 4 are active
    const a4 = pool.allocatePrompt(['d0', 'd1'], 'g4', 3, 12);
    expect(a4.ok).toBe(true);
    expect(pool.activeBlocksCount).toBe(4);

    // No free or evictable blocks remain -> decode allocation fails (returns null to trigger preemption)
    expect(pool.allocateDecodeBlock('d2', 'g4', 3, 13)).toBeNull();
  });
});

describe('Continuous batching & KV preemption', () => {
  it('triggers KV-memory preemption when active decode requests exhaust a tight KV pool', () => {
    const cluster = new GPUCluster({
      podCount: 1,
      blockSizeTokens: 16,
      kvBlocksPerPod: 10,
      maxTokensPerTick: 128,
      maxBatchSize: 4,
      tickMs: 25,
    });

    // Enqueue 3 requests with 3 prompt blocks each (9/10 blocks active immediately)
    // and 40 output tokens (needing 2+ decode blocks each) -> forces preemption!
    for (let i = 0; i < 3; i++) {
      const req: SimRequest = {
        id: `req-${i}`,
        seq: i + 1,
        conversationId: `c-${i}`,
        prefixGroupId: `c-${i}`,
        colorIndex: i,
        turn: 1,
        arrivalTick: 0,
        arrivalTimeMs: 0,
        promptTokens: 48,
        outputTokens: 40,
        blockHashes: [`r${i}-0`, `r${i}-1`, `r${i}-2`],
        headers: {},
      };
      cluster.enqueue('pod-0', req);
    }

    for (let t = 1; t <= 160; t++) {
      cluster.step(t);
    }

    const metrics = cluster.getMetrics(160 * 25);
    expect(metrics.totalPreemptions).toBeGreaterThan(0);
    // All requests still make forward progress and complete cleanly
    expect(metrics.completedRequests).toBe(3);
  });
});

describe('Shadow sampling, headerTrigger, and read-only comparison semantics', () => {
  it('matches PR #5199 headerTrigger (case-insensitive header, trimmed name or true) and sampleRate', () => {
    const shadow = {
      name: 'canary-v2',
      targetProfile: 'default',
      sampleRate: 0.0,
      headerTrigger: 'X-EPP-Shadow-Profile',
      plugins: [{ pluginRef: 'queue-scorer', weight: 1.0 }],
    };

    const rng = new SeededRng(42);
    expect(shouldRunShadowProfile(shadow, {}, rng).ran).toBe(false);
    expect(
      shouldRunShadowProfile(shadow, { 'x-epp-shadow-profile': '  canary-v2  ' }, rng),
    ).toMatchObject({ ran: true, triggerReason: 'headerTrigger' });
    expect(
      shouldRunShadowProfile(shadow, { 'X-EPP-Shadow-Profile': 'other' }, rng).ran,
    ).toBe(false);
    expect(
      shouldRunShadowProfile(
        { ...shadow, headerTrigger: 'x-shadow-eval' },
        { 'x-shadow-eval': 'true' },
        rng,
      ),
    ).toMatchObject({ ran: true, triggerReason: 'headerTrigger' });

    // sampleRate = 0.5 triggers roughly half of requests deterministically
    const sampledShadow = { ...shadow, headerTrigger: undefined, sampleRate: 0.5 };
    const sampleRng = new SeededRng(1234);
    let hits = 0;
    for (let i = 0; i < 200; i++) {
      if (shouldRunShadowProfile(sampledShadow, {}, sampleRng).ran) hits++;
    }
    expect(hits).toBeGreaterThan(75);
    expect(hits).toBeLessThan(125);
  });

  it('computes agree_top1, diverge_top1 with scoreMargin, and shadow_all_filtered read-only', () => {
    const parsed = parseEndpointPickerConfig(`
apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - name: strict-kv
    type: utilization-filter
    parameters:
      fallbackOnEmpty: false
      conditions:
        - metric: kv-cache-utilization
          maxValue: 0.5
  - type: queue-scorer
  - type: prefix-cache-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
        weight: 2.0
      - pluginRef: max-score-picker
shadowProfiles:
  - name: prefix-shadow
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 3.0
      - pluginRef: max-score-picker
  - name: strict-shadow
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: strict-kv
      - pluginRef: queue-scorer
        weight: 1.0
      - pluginRef: max-score-picker
`);
    expect(parsed.ok).toBe(true);
    const cfg = parsed.config!;
    const pluginsByName = new Map(cfg.plugins.map((p) => [p.name, p]));

    // pod-0 has shorter queue (0), pod-1 has warm prefix cache (4/4 blocks) and queue=3
    const pods = [
      {
        id: 'pod-0',
        address: '10.0.0.1:8000',
        waitingQueueSize: 0,
        runningCount: 1,
        activeRequests: 1,
        kvUsagePercent: 0.6,
        matchPrefix: () => ({ matchedBlocks: 0, totalBlocks: 4 }),
      },
      {
        id: 'pod-1',
        address: '10.0.0.2:8000',
        waitingQueueSize: 3,
        runningCount: 2,
        activeRequests: 5,
        kvUsagePercent: 0.7,
        matchPrefix: () => ({ matchedBlocks: 4, totalBlocks: 4 }),
      },
    ];

    const req: SimRequest = {
      id: 'req-test',
      seq: 1,
      conversationId: 'c1',
      prefixGroupId: 'c1',
      colorIndex: 0,
      turn: 2,
      arrivalTick: 1,
      arrivalTimeMs: 25,
      promptTokens: 128,
      outputTokens: 16,
      blockHashes: ['a', 'b', 'c', 'd'],
      headers: {},
    };

    const primaryDecision = evaluateEppProfile(
      cfg.schedulingProfiles[0],
      pluginsByName,
      req,
      pods,
      createPickerTieBreakState(),
      new SeededRng(1),
      32,
    );
    expect(primaryDecision.selectedPodId).toBe('pod-0');

    // prefix-shadow diverges to pod-1 with exact scoreMargin = 3.0 - 0.0 = 3.0
    const divergeEval = evaluateShadowOnSnapshot(
      cfg.shadowProfiles[0],
      primaryDecision,
      pluginsByName,
      req,
      pods,
      createPickerTieBreakState(),
      new SeededRng(2),
      new SeededRng(3),
      32,
    );
    expect(divergeEval.ran).toBe(true);
    expect(divergeEval.outcome).toBe('diverge_top1');
    expect(divergeEval.decision?.selectedPodId).toBe('pod-1');
    expect(divergeEval.scoreMargin).toBeCloseTo(3.0, 5);

    // strict-shadow filters out both pods -> shadow_all_filtered
    const filteredEval = evaluateShadowOnSnapshot(
      cfg.shadowProfiles[1],
      primaryDecision,
      pluginsByName,
      req,
      pods,
      createPickerTieBreakState(),
      new SeededRng(2),
      new SeededRng(3),
      32,
    );
    expect(filteredEval.outcome).toBe('shadow_all_filtered');
    expect(compareShadowDecision(primaryDecision, primaryDecision).outcome).toBe('agree_top1');
  });
});

describe('DualClusterSimulator determinism and end-to-end scenario behavior', () => {
  it('is 100% deterministic for identical seed and preset', () => {
    const preset = getPresetById('primary-vs-shadow-prefix');
    const sim1 = new DualClusterSimulator(preset);
    const sim2 = new DualClusterSimulator(preset);

    sim1.step(200);
    sim2.step(200);

    const s1 = sim1.snapshot();
    const s2 = sim2.snapshot();

    expect(s1.metricsA).toEqual(s2.metricsA);
    expect(s1.metricsB).toEqual(s2.metricsB);
    expect(s1.shadowMetrics).toEqual(s2.shadowMetrics);
    expect(s1.recentDecisions.map((d) => [d.reqId, d.clusterADecision.selectedPodId, d.clusterBDecision.selectedPodId]))
      .toEqual(
        s2.recentDecisions.map((d) => [d.reqId, d.clusterADecision.selectedPodId, d.clusterBDecision.selectedPodId]),
      );
  });

  it('demonstrates clear prefix-cache hit rate and TTFT speedup for EPP over Round-Robin', () => {
    const preset = getPresetById('round-robin-vs-epp');
    const sim = new DualClusterSimulator(preset);
    sim.step(400);
    const snap = sim.snapshot();

    expect(snap.metricsA.completedRequests).toBeGreaterThan(20);
    expect(snap.metricsB.completedRequests).toBeGreaterThan(20);
    expect(snap.metricsB.prefixCacheHitRate).toBeGreaterThan(snap.metricsA.prefixCacheHitRate + 0.25);
    expect(snap.metricsB.avgTtftMs).toBeLessThan(snap.metricsA.avgTtftMs);
  });

  it('demonstrates selective header-triggered canary evaluation with sampleRate: 0.0', () => {
    const preset = getPresetById('header-triggered-canary');
    const sim = new DualClusterSimulator(preset);
    sim.step(200);

    const before = sim.snapshot().shadowMetrics;
    expect(before.sampledCount).toBe(0);
    expect(before.headerTriggeredCount).toBeGreaterThan(0);
    expect(before.skippedCount).toBeGreaterThan(0);

    const manual = sim.sendHeaderTriggeredRequest();
    expect(manual.shadowEval?.ran).toBe(true);
    expect(manual.shadowEval?.triggerReason).toBe('headerTrigger');
    expect(sim.snapshot().shadowMetrics.headerTriggeredCount).toBe(before.headerTriggeredCount + 1);
  });

  it('demonstrates KV preemption reduction in KV Saturation preset', () => {
    const preset = getPresetById('kv-saturation-preemption');
    const sim = new DualClusterSimulator(preset);
    sim.step(450);
    const snap = sim.snapshot();

    expect(snap.metricsA.totalPreemptions).toBeGreaterThan(0);
    expect(snap.metricsB.totalPreemptions).toBeLessThan(snap.metricsA.totalPreemptions);
  });
});
