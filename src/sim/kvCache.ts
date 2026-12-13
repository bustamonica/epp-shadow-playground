import type { KVBlockSlot } from './types';

export interface PrefixMatchResult {
  matchedBlocks: number;
  totalBlocks: number;
  matchedSlots: number[];
}

export interface AllocationResult {
  ok: boolean;
  matchedBlocks: number;
  allocatedNewBlocks: number;
  evictedBlocks: number;
  pinnedSlots: number[];
}

/**
 * Models a vLLM-style PagedAttention KV-cache block pool on a single GPU pod.
 *
 * - Fixed capacity of token blocks (`capacityBlocks * blockSizeTokens` tokens).
 * - Blocks with `refCount > 0` are `active` (pinned by running requests) and
 *   cannot be evicted unless a running request is preempted.
 * - Blocks with `refCount === 0` and a prefix hash stay `cached` for Automatic
 *   Prefix Caching (APC) until reclaimed by LRU eviction.
 */
export class PagedKVCachePool {
  readonly capacity: number;
  readonly blockSizeTokens: number;
  private readonly slots: KVBlockSlot[];
  private readonly hashToSlot = new Map<string, number>();

  totalEvictions = 0;

  constructor(capacityBlocks: number, blockSizeTokens: number) {
    this.capacity = capacityBlocks;
    this.blockSizeTokens = blockSizeTokens;
    this.slots = Array.from({ length: capacityBlocks }, (_, i) => ({
      slotId: i,
      hash: null,
      groupId: null,
      colorIndex: -1,
      state: 'free',
      refCount: 0,
      lastAccessedTick: -1,
      evictedAtTick: -100,
    }));
  }

  /**
   * Matches the longest contiguous cached prefix starting from block 0,
   * mirroring vLLM Automatic Prefix Caching and llm-d-router's prefix indexer.
   */
  matchPrefix(blockHashes: readonly string[]): PrefixMatchResult {
    const matchedSlots: number[] = [];
    for (let i = 0; i < blockHashes.length; i++) {
      const slotId = this.hashToSlot.get(blockHashes[i]);
      if (slotId === undefined) {
        break;
      }
      matchedSlots.push(slotId);
    }
    return {
      matchedBlocks: matchedSlots.length,
      totalBlocks: blockHashes.length,
      matchedSlots,
    };
  }

  get activeBlocksCount(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].state === 'active') count++;
    }
    return count;
  }

  get cachedBlocksCount(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].state === 'cached') count++;
    }
    return count;
  }

  get freeBlocksCount(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].state === 'free') count++;
    }
    return count;
  }

  /**
   * Active KV-cache utilization fraction in [0, 1].
   * Matches vLLM's `gpu_cache_usage_perc`: pinned active blocks divided by
   * total KV pool capacity (warm `cached` blocks with refCount=0 are evictable).
   */
  get activeUsagePercent(): number {
    return this.capacity > 0 ? this.activeBlocksCount / this.capacity : 0;
  }

  /** Number of slots immediately available (free + evictable cached). */
  availableSlotsCount(excludedSlots?: Set<number>): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.state === 'free') {
        count++;
      } else if (s.state === 'cached' && s.refCount === 0) {
        if (!excludedSlots || !excludedSlots.has(s.slotId)) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Attempts to pin all matched prefix blocks and allocate slots for the
   * remaining uncached prompt blocks. Atomic: if capacity is insufficient even
   * after LRU eviction, no state is mutated and `{ ok: false }` is returned.
   */
  allocatePrompt(
    blockHashes: readonly string[],
    groupId: string,
    colorIndex: number,
    tick: number,
  ): AllocationResult {
    const match = this.matchPrefix(blockHashes);
    const uncachedCount = blockHashes.length - match.matchedBlocks;

    // Exclude matched slots from eviction candidates since they are about to be pinned.
    const matchedSet = new Set<number>(match.matchedSlots);
    if (this.availableSlotsCount(matchedSet) < uncachedCount) {
      return {
        ok: false,
        matchedBlocks: match.matchedBlocks,
        allocatedNewBlocks: 0,
        evictedBlocks: 0,
        pinnedSlots: [],
      };
    }

    const pinnedSlots: number[] = [];

    // 1. Pin matched prefix blocks (cache hit!)
    for (const slotId of match.matchedSlots) {
      const slot = this.slots[slotId];
      slot.refCount++;
      slot.state = 'active';
      slot.lastAccessedTick = tick;
      pinnedSlots.push(slotId);
    }

    // 2. Allocate remaining prompt blocks
    let evictedBlocks = 0;
    for (let i = match.matchedBlocks; i < blockHashes.length; i++) {
      const target = this.claimSlot(tick);
      if (!target) {
        // Should be impossible due to upfront check, but keep safe.
        this.releaseSlots(pinnedSlots, tick, false);
        return {
          ok: false,
          matchedBlocks: match.matchedBlocks,
          allocatedNewBlocks: 0,
          evictedBlocks,
          pinnedSlots: [],
        };
      }
      if (target.evicted) {
        evictedBlocks++;
      }
      const slot = target.slot;
      const hash = blockHashes[i];
      // Guard against duplicate hash edge case
      const existing = this.hashToSlot.get(hash);
      if (existing !== undefined && existing !== slot.slotId) {
        // Reuse existing block instead
        const existingSlot = this.slots[existing];
        existingSlot.refCount++;
        existingSlot.state = 'active';
        existingSlot.lastAccessedTick = tick;
        pinnedSlots.push(existing);
        continue;
      }
      slot.hash = hash;
      slot.groupId = groupId;
      slot.colorIndex = colorIndex;
      slot.state = 'active';
      slot.refCount = 1;
      slot.lastAccessedTick = tick;
      this.hashToSlot.set(hash, slot.slotId);
      pinnedSlots.push(slot.slotId);
    }

    return {
      ok: true,
      matchedBlocks: match.matchedBlocks,
      allocatedNewBlocks: uncachedCount,
      evictedBlocks,
      pinnedSlots,
    };
  }

  /**
   * Allocates one active block for decode generation.
   * Returns slotId or `null` if all slots are pinned active (triggers preemption).
   */
  allocateDecodeBlock(
    hash: string | null,
    groupId: string,
    colorIndex: number,
    tick: number,
  ): { slotId: number; evicted: boolean } | null {
    const claimed = this.claimSlot(tick);
    if (!claimed) {
      return null;
    }
    const slot = claimed.slot;
    if (hash && !this.hashToSlot.has(hash)) {
      slot.hash = hash;
      this.hashToSlot.set(hash, slot.slotId);
    } else {
      slot.hash = null;
    }
    slot.groupId = groupId;
    slot.colorIndex = colorIndex;
    slot.state = 'active';
    slot.refCount = 1;
    slot.lastAccessedTick = tick;
    return { slotId: slot.slotId, evicted: claimed.evicted };
  }

  /**
   * Releases references held by a finished or preempted request.
   * When `discardUnshared` is true (preemption), unreferenced blocks are freed
   * immediately to relieve KV memory pressure. When false (normal completion),
   * hashed blocks transition to warm `'cached'` state for prefix reuse.
   */
  releaseSlots(slotIds: readonly number[], tick: number, discardUnshared: boolean): void {
    for (const slotId of slotIds) {
      const slot = this.slots[slotId];
      if (!slot || slot.refCount <= 0) continue;
      slot.refCount--;
      if (slot.refCount === 0) {
        if (discardUnshared || slot.hash === null) {
          if (slot.hash !== null) {
            this.hashToSlot.delete(slot.hash);
          }
          slot.hash = null;
          slot.groupId = null;
          slot.colorIndex = -1;
          slot.state = 'free';
          slot.lastAccessedTick = tick;
        } else {
          slot.state = 'cached';
          slot.lastAccessedTick = tick;
        }
      }
    }
  }

  private claimSlot(tick: number): { slot: KVBlockSlot; evicted: boolean } | null {
    // 1. Prefer free slots
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].state === 'free') {
        return { slot: this.slots[i], evicted: false };
      }
    }

    // 2. LRU eviction among unreferenced cached slots
    let lruSlot: KVBlockSlot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.state === 'cached' && s.refCount === 0) {
        if (lruSlot === null || s.lastAccessedTick < lruSlot.lastAccessedTick) {
          lruSlot = s;
        }
      }
    }

    if (!lruSlot) {
      return null;
    }

    if (lruSlot.hash !== null) {
      this.hashToSlot.delete(lruSlot.hash);
    }
    lruSlot.hash = null;
    lruSlot.groupId = null;
    lruSlot.colorIndex = -1;
    lruSlot.state = 'free';
    lruSlot.evictedAtTick = tick;
    this.totalEvictions++;
    return { slot: lruSlot, evicted: true };
  }

  snapshotBlocks(): KVBlockSlot[] {
    return this.slots.map((s) => ({ ...s }));
  }
}
