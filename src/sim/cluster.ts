import type { CandidatePodView } from './epp';
import { PagedKVCachePool } from './kvCache';
import { fnv1a32 } from './prng';
import type {
  ActivePodRequest,
  ClusterHardwareConfig,
  ClusterMetrics,
  PodSnapshot,
  SimRequest,
} from './types';

class SimulatedPod {
  readonly id: string;
  readonly address: string;
  readonly kvPool: PagedKVCachePool;
  readonly waitingQueue: ActivePodRequest[] = [];
  readonly runningBatch: ActivePodRequest[] = [];

  totalPrefixHits = 0;
  totalPrefixBlocks = 0;
  preemptions = 0;
  completedRequests = 0;

  constructor(id: string, address: string, kvBlocks: number, blockSizeTokens: number) {
    this.id = id;
    this.address = address;
    this.kvPool = new PagedKVCachePool(kvBlocks, blockSizeTokens);
  }

  toCandidateView(): CandidatePodView {
    return {
      id: this.id,
      address: this.address,
      waitingQueueSize: this.waitingQueue.length,
      runningCount: this.runningBatch.length,
      activeRequests: this.waitingQueue.length + this.runningBatch.length,
      kvUsagePercent: this.kvPool.activeUsagePercent,
      matchPrefix: (blockHashes) => this.kvPool.matchPrefix(blockHashes),
    };
  }

  snapshot(): PodSnapshot {
    let prefillCount = 0;
    let decodeCount = 0;
    const runningItems = this.runningBatch.map((r) => {
      const phase: 'prefill' | 'decode' = r.phase === 'prefill' ? 'prefill' : 'decode';
      if (phase === 'prefill') prefillCount++;
      else decodeCount++;
      const totalBlocks = Math.max(1, r.request.blockHashes.length);
      const progress =
        phase === 'prefill'
          ? r.uncachedPromptTokens > 0
            ? Math.min(1, r.prefilledTokens / r.uncachedPromptTokens)
            : 1
          : Math.min(1, r.generatedTokens / Math.max(1, r.request.outputTokens));
      return {
        reqId: r.request.id,
        phase,
        progress,
        colorIndex: r.request.colorIndex,
        turn: r.request.turn,
        cacheHitRatio: r.matchedBlocks / totalBlocks,
      };
    });

    const waitingItems = this.waitingQueue.map((r) => ({
      reqId: r.request.id,
      colorIndex: r.request.colorIndex,
      turn: r.request.turn,
      promptTokens: r.request.promptTokens,
    }));

    return {
      id: this.id,
      address: this.address,
      waitingQueueSize: this.waitingQueue.length,
      runningCount: this.runningBatch.length,
      prefillCount,
      decodeCount,
      activeRequests: this.waitingQueue.length + this.runningBatch.length,
      kvActiveBlocks: this.kvPool.activeBlocksCount,
      kvCachedBlocks: this.kvPool.cachedBlocksCount,
      kvFreeBlocks: this.kvPool.freeBlocksCount,
      kvCapacityBlocks: this.kvPool.capacity,
      kvUsagePercent: this.kvPool.activeUsagePercent,
      totalPrefixHits: this.totalPrefixHits,
      totalPrefixBlocks: this.totalPrefixBlocks,
      preemptions: this.preemptions,
      evictions: this.kvPool.totalEvictions,
      completedRequests: this.completedRequests,
      blocks: this.kvPool.snapshotBlocks(),
      runningItems,
      waitingItems,
    };
  }
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

/**
 * Continuous-batching GPU cluster simulator.
 * Each pod executes chunked prefill + token-by-token decode iterations against
 * a real PagedKVCachePool with LRU eviction and KV-memory preemption.
 */
export class GPUCluster {
  readonly hw: ClusterHardwareConfig;
  readonly pods: SimulatedPod[];

  private readonly ttftSamples: number[] = [];
  private readonly tpotSamples: number[] = [];
  private totalGeneratedTokens = 0;
  private droppedRequests = 0;
  private completedRequests = 0;

  constructor(hw: ClusterHardwareConfig) {
    this.hw = hw;
    this.pods = Array.from({ length: hw.podCount }, (_, i) =>
      new SimulatedPod(
        `pod-${i}`,
        `10.244.0.${11 + i}:8000`,
        hw.kvBlocksPerPod,
        hw.blockSizeTokens,
      ),
    );
  }

  getCandidateViews(): CandidatePodView[] {
    return this.pods.map((p) => p.toCandidateView());
  }

  /**
   * Enqueues a routed request on `podId` (or records a drop if `podId === null`).
   * Returns the immediate prefix-cache hit ratio observed at admission/routing time.
   */
  enqueue(podId: string | null, request: SimRequest): number {
    if (!podId) {
      this.droppedRequests++;
      return 0;
    }
    const pod = this.pods.find((p) => p.id === podId);
    if (!pod) {
      this.droppedRequests++;
      return 0;
    }

    const previewMatch = pod.kvPool.matchPrefix(request.blockHashes);
    const active: ActivePodRequest = {
      request,
      phase: 'waiting',
      matchedBlocks: 0,
      uncachedPromptTokens: request.promptTokens,
      prefilledTokens: 0,
      generatedTokens: 0,
      firstTokenTick: null,
      completedTick: null,
      preemptedCount: 0,
      pinnedBlockSlots: [],
      decodeBlockSlots: [],
    };
    pod.waitingQueue.push(active);
    return previewMatch.totalBlocks > 0 ? previewMatch.matchedBlocks / previewMatch.totalBlocks : 0;
  }

  /** Advances continuous batching on every pod by one discrete tick. */
  step(tick: number): void {
    const tickMs = this.hw.tickMs;
    const nowMs = tick * tickMs;

    for (const pod of this.pods) {
      // 1. Admit waiting requests into runningBatch while batch & KV space allow.
      while (pod.runningBatch.length < this.hw.maxBatchSize && pod.waitingQueue.length > 0) {
        const next = pod.waitingQueue[0];
        const alloc = pod.kvPool.allocatePrompt(
          next.request.blockHashes,
          next.request.prefixGroupId,
          next.request.colorIndex,
          tick,
        );
        if (!alloc.ok) {
          // If pod has no running requests at all and a single prompt exceeds total KV pool,
          // admit truncated to pool capacity so simulation never deadlocks.
          if (pod.runningBatch.length === 0) {
            const cappedHashes = next.request.blockHashes.slice(0, Math.max(1, pod.kvPool.capacity - 1));
            const fallback = pod.kvPool.allocatePrompt(
              cappedHashes,
              next.request.prefixGroupId,
              next.request.colorIndex,
              tick,
            );
            if (!fallback.ok) break;
            pod.waitingQueue.shift();
            next.matchedBlocks = fallback.matchedBlocks;
            next.pinnedBlockSlots = fallback.pinnedSlots;
            next.uncachedPromptTokens = Math.max(
              this.hw.blockSizeTokens,
              (cappedHashes.length - fallback.matchedBlocks) * this.hw.blockSizeTokens,
            );
            next.prefilledTokens = 0;
            next.phase = 'prefill';
            pod.totalPrefixHits += fallback.matchedBlocks;
            pod.totalPrefixBlocks += next.request.blockHashes.length;
            pod.runningBatch.push(next);
            continue;
          }
          break;
        }

        pod.waitingQueue.shift();
        next.matchedBlocks = alloc.matchedBlocks;
        next.pinnedBlockSlots = alloc.pinnedSlots;
        const cachedTokens = Math.min(next.request.promptTokens, alloc.matchedBlocks * this.hw.blockSizeTokens);
        // Even on a 100% prefix hit, at least the final token block needs 1 forward pass.
        next.uncachedPromptTokens = Math.max(8, next.request.promptTokens - cachedTokens);
        next.prefilledTokens = 0;
        next.phase = 'prefill';

        // Only count prefix stats once per request (not re-counted after preemption)
        if (next.preemptedCount === 0) {
          pod.totalPrefixHits += alloc.matchedBlocks;
          pod.totalPrefixBlocks += next.request.blockHashes.length;
        }

        pod.runningBatch.push(next);
      }

      // 2. Execute continuous batching iteration within pod's token budget.
      let tokenBudget = this.hw.maxTokensPerTick;

      // 2a. Decode active decoding requests first (1 token each, reserving budget).
      const decoding = pod.runningBatch.filter((r) => r.phase === 'decode');
      // Mild memory-bandwidth contention when batch is heavily loaded:
      // every request decodes 1 token per tick when batch <= 4; heavier batches
      // consume slightly more token-budget per decode token.
      const decodeCostPerToken = pod.runningBatch.length > 4 ? 10 : 6;
      const finishedInTick: ActivePodRequest[] = [];

      for (let i = 0; i < decoding.length; i++) {
        const item = decoding[i];
        // Check if this item was preempted earlier in this tick
        if (item.phase !== 'decode') continue;
        if (tokenBudget < decodeCostPerToken) break;

        // Allocate a new KV block whenever decode crosses a block boundary
        if (item.generatedTokens > 0 && item.generatedTokens % this.hw.blockSizeTokens === 0) {
          const decodeBlockIdx = Math.floor(item.generatedTokens / this.hw.blockSizeTokens);
          const parentHash =
            item.request.blockHashes[item.request.blockHashes.length - 1] ?? item.request.id;
          const decodeHash = fnv1a32(`${parentHash}:d:${item.request.id}:${decodeBlockIdx}`);

          let alloc = pod.kvPool.allocateDecodeBlock(
            decodeHash,
            item.request.prefixGroupId,
            item.request.colorIndex,
            tick,
          );

          // If KV memory is completely saturated by active requests, preempt the newest victim!
          if (!alloc) {
            const victim = this.preemptVictim(pod, item, tick);
            if (victim) {
              alloc = pod.kvPool.allocateDecodeBlock(
                decodeHash,
                item.request.prefixGroupId,
                item.request.colorIndex,
                tick,
              );
            }
          }

          if (!alloc) {
            // Still unable to allocate: defer this decode step to next tick
            continue;
          }
          item.decodeBlockSlots.push(alloc.slotId);
        }

        tokenBudget -= decodeCostPerToken;
        item.generatedTokens++;
        this.totalGeneratedTokens++;

        if (item.generatedTokens >= item.request.outputTokens) {
          item.phase = 'done';
          item.completedTick = tick;
          finishedInTick.push(item);
        }
      }

      // 2b. Chunked prefill for prefilling requests using remaining compute token budget.
      const prefilling = pod.runningBatch.filter((r) => r.phase === 'prefill');
      for (const item of prefilling) {
        if (tokenBudget <= 0) break;
        const remaining = item.uncachedPromptTokens - item.prefilledTokens;
        const chunk = Math.min(remaining, tokenBudget);
        item.prefilledTokens += chunk;
        tokenBudget -= chunk;

        if (item.prefilledTokens >= item.uncachedPromptTokens) {
          // First token generated! Record TTFT.
          item.phase = 'decode';
          if (item.firstTokenTick === null) {
            item.firstTokenTick = tick;
            const ttftMs = Math.max(tickMs, nowMs - item.request.arrivalTimeMs + tickMs);
            this.ttftSamples.push(ttftMs);
          }
          item.generatedTokens++;
          this.totalGeneratedTokens++;
          if (item.generatedTokens >= item.request.outputTokens) {
            item.phase = 'done';
            item.completedTick = tick;
            finishedInTick.push(item);
          }
        }
      }

      // 3. Complete finished requests and release KV pins (keeping blocks warm in LRU cache!).
      if (finishedInTick.length > 0) {
        for (const item of finishedInTick) {
          const idx = pod.runningBatch.indexOf(item);
          if (idx >= 0) {
            pod.runningBatch.splice(idx, 1);
          }
          pod.kvPool.releaseSlots(item.pinnedBlockSlots, tick, false);
          pod.kvPool.releaseSlots(item.decodeBlockSlots, tick, false);
          item.pinnedBlockSlots = [];
          item.decodeBlockSlots = [];

          pod.completedRequests++;
          this.completedRequests++;

          if (item.firstTokenTick !== null && item.completedTick !== null && item.generatedTokens > 1) {
            const decodeMs = Math.max(tickMs, (item.completedTick - item.firstTokenTick) * tickMs);
            this.tpotSamples.push(decodeMs / (item.generatedTokens - 1));
          }
        }
      }
    }
  }

  /**
   * Preempts the most recently admitted running request (other than `protectedReq`)
   * back to the front of the waiting queue, freeing its unshared KV blocks.
   */
  private preemptVictim(
    pod: SimulatedPod,
    protectedReq: ActivePodRequest,
    tick: number,
  ): ActivePodRequest | null {
    for (let i = pod.runningBatch.length - 1; i >= 0; i--) {
      const candidate = pod.runningBatch[i];
      if (candidate === protectedReq) continue;
      pod.runningBatch.splice(i, 1);
      pod.kvPool.releaseSlots(candidate.pinnedBlockSlots, tick, true);
      pod.kvPool.releaseSlots(candidate.decodeBlockSlots, tick, true);
      candidate.pinnedBlockSlots = [];
      candidate.decodeBlockSlots = [];
      candidate.phase = 'waiting';
      candidate.prefilledTokens = 0;
      candidate.preemptedCount++;
      pod.preemptions++;
      pod.waitingQueue.unshift(candidate);
      return candidate;
    }
    return null;
  }

  snapshotPods(): PodSnapshot[] {
    return this.pods.map((p) => p.snapshot());
  }

  getMetrics(simTimeMs: number): ClusterMetrics {
    const recentTtft = this.ttftSamples.slice(-120);
    const avgTtftMs =
      recentTtft.length > 0
        ? recentTtft.reduce((a, b) => a + b, 0) / recentTtft.length
        : 0;
    const p50TtftMs = percentile(recentTtft, 0.5);
    const p95TtftMs = percentile(recentTtft, 0.95);

    const recentTpot = this.tpotSamples.slice(-120);
    const avgTpotMs =
      recentTpot.length > 0
        ? recentTpot.reduce((a, b) => a + b, 0) / recentTpot.length
        : 0;

    let totalHits = 0;
    let totalBlocks = 0;
    let totalKvUsage = 0;
    let totalQueue = 0;
    let inFlight = 0;
    let totalPreemptions = 0;
    let totalEvictions = 0;

    for (const pod of this.pods) {
      totalHits += pod.totalPrefixHits;
      totalBlocks += pod.totalPrefixBlocks;
      totalKvUsage += pod.kvPool.activeUsagePercent;
      totalQueue += pod.waitingQueue.length;
      inFlight += pod.waitingQueue.length + pod.runningBatch.length;
      totalPreemptions += pod.preemptions;
      totalEvictions += pod.kvPool.totalEvictions;
    }

    const simSec = Math.max(0.05, simTimeMs / 1000);

    return {
      completedRequests: this.completedRequests,
      inFlightRequests: inFlight,
      droppedRequests: this.droppedRequests,
      avgTtftMs,
      p50TtftMs,
      p95TtftMs,
      avgTpotMs,
      throughputTokPerSec: this.totalGeneratedTokens / simSec,
      prefixCacheHitRate: totalBlocks > 0 ? totalHits / totalBlocks : 0,
      avgKvUsagePercent: this.pods.length > 0 ? totalKvUsage / this.pods.length : 0,
      totalQueueDepth: totalQueue,
      totalPreemptions,
      totalEvictions,
    };
  }
}
