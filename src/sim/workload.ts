import { fnv1a32, SeededRng } from './prng';
import type { SimRequest, WorkloadConfig } from './types';

interface ConversationState {
  id: string;
  colorIndex: number;
  turn: number;
  baseBlockHashes: string[];
  accumulatedHashes: string[];
}

const SHARED_ORG_PREFIX_BLOCKS = 6;

/**
 * Deterministic multi-turn / agentic request stream generator.
 * Produces identical `SimRequest` objects cloned for both Cluster A and Cluster B.
 */
export class WorkloadGenerator {
  private readonly rng: SeededRng;
  private readonly blockSizeTokens: number;
  private config: WorkloadConfig;

  private seq = 0;
  private accumulator = 0;
  private readonly conversations: ConversationState[] = [];
  private readonly sharedSystemHashes: string[] = [];

  constructor(seed: number, blockSizeTokens: number, config: WorkloadConfig) {
    this.rng = new SeededRng(seed);
    this.blockSizeTokens = blockSizeTokens;
    this.config = { ...config };

    // Build a deterministic shared org/agent system prompt block chain
    let prev = 'root-system-prompt';
    for (let i = 0; i < SHARED_ORG_PREFIX_BLOCKS; i++) {
      prev = fnv1a32(`${prev}:sys:${i}`);
      this.sharedSystemHashes.push(prev);
    }

    this.initConversations(config.numConversations);
  }

  private initConversations(count: number): void {
    this.conversations.length = 0;
    const clamped = Math.max(2, Math.min(12, count));
    for (let i = 0; i < clamped; i++) {
      // Each conversation begins with a unique 4-block conversation/agent context
      // (or shares the org system prefix in mixed-burst / kv-heavy modes).
      const hashes: string[] = [];
      let prev = `conv-seed-${i}`;
      const baseLen = 5;
      for (let b = 0; b < baseLen; b++) {
        prev = fnv1a32(`${prev}:base:${i}:${b}`);
        hashes.push(prev);
      }
      this.conversations.push({
        id: `agent-${i + 1}`,
        colorIndex: i % 8,
        turn: 0,
        baseBlockHashes: hashes,
        accumulatedHashes: [...hashes],
      });
    }
  }

  updateConfig(partial: Partial<WorkloadConfig>): void {
    const prevConvs = this.config.numConversations;
    this.config = { ...this.config, ...partial };
    if (partial.numConversations !== undefined && partial.numConversations !== prevConvs) {
      this.initConversations(partial.numConversations);
    }
  }

  getConfig(): WorkloadConfig {
    return { ...this.config };
  }

  /**
   * Generates 0 or more requests arriving during `tick` based on Poisson-like
   * seeded arrivals driven by `arrivalRateRps`.
   */
  generateForTick(tick: number, tickMs: number): SimRequest[] {
    const requests: SimRequest[] = [];
    const expectedPerTick = (this.config.arrivalRateRps * tickMs) / 1000;
    // Use stochastic jitter around expectedPerTick so arrivals look organic
    // while staying tightly faithful to the configured RPS.
    const jitter = 0.55 + this.rng.next() * 0.9;
    this.accumulator += expectedPerTick * jitter;

    while (this.accumulator >= 1) {
      this.accumulator -= 1;
      requests.push(this.createOneRequest(tick, tickMs, {}));
    }
    return requests;
  }

  /** Creates a burst of requests immediately (e.g. user clicked "Inject Burst"). */
  createBurst(tick: number, tickMs: number, count: number): SimRequest[] {
    const out: SimRequest[] = [];
    for (let i = 0; i < count; i++) {
      out.push(
        this.createOneRequest(tick, tickMs, {
          isBurst: true,
          forceLong: i % 2 === 0,
        }),
      );
    }
    return out;
  }

  /** Creates one explicit header-triggered canary request on demand. */
  createHeaderTriggeredRequest(
    tick: number,
    tickMs: number,
    headerName: string,
    headerValue: string,
  ): SimRequest {
    return this.createOneRequest(tick, tickMs, {
      forceHeader: { name: headerName, value: headerValue },
      isHeaderTriggeredManual: true,
    });
  }

  private createOneRequest(
    tick: number,
    tickMs: number,
    opts: {
      isBurst?: boolean;
      forceLong?: boolean;
      forceHeader?: { name: string; value: string };
      isHeaderTriggeredManual?: boolean;
    },
  ): SimRequest {
    this.seq++;
    const seq = this.seq;
    const reqId = `req-${String(seq).padStart(4, '0')}`;

    const useSharedPrefix = this.rng.next() < this.config.sharedPrefixRatio;
    const headers: Record<string, string> = {
      'x-request-id': reqId,
    };

    if (opts.forceHeader) {
      headers[opts.forceHeader.name] = opts.forceHeader.value;
    } else if (
      this.config.headerTriggerRate > 0 &&
      this.config.headerName &&
      this.rng.next() < this.config.headerTriggerRate
    ) {
      headers[this.config.headerName] = this.config.headerValue;
    }

    let conversationId: string;
    let prefixGroupId: string;
    let colorIndex: number;
    let turn: number;
    let blockHashes: string[];
    let outputTokens: number;

    if (this.config.mode === 'mixed-burst') {
      const isLong = opts.forceLong ?? this.rng.next() < 0.35;
      if (useSharedPrefix) {
        const conv = this.conversations[this.rng.int(0, Math.min(2, this.conversations.length - 1))];
        conv.turn++;
        conversationId = conv.id;
        prefixGroupId = 'shared-repo-ctx';
        colorIndex = conv.colorIndex;
        turn = conv.turn;
        const extraBlocks = isLong ? this.rng.int(9, 13) : this.rng.int(1, 3);
        blockHashes = this.extendChain(this.sharedSystemHashes, `${conv.id}:t${conv.turn}`, extraBlocks);
      } else {
        conversationId = `oneoff-${seq}`;
        prefixGroupId = conversationId;
        colorIndex = 7;
        turn = 1;
        const totalBlocks = isLong ? this.rng.int(14, 18) : this.rng.int(3, 5);
        blockHashes = this.extendChain([], `oneoff:${seq}`, totalBlocks);
      }
      outputTokens = isLong ? this.rng.int(24, 42) : this.rng.int(12, 22);
    } else if (this.config.mode === 'kv-heavy') {
      // Heavy prompts + long decode outputs designed to stress KV pool capacity
      const conv = this.conversations[this.rng.int(0, Math.min(2, this.conversations.length - 1))];
      conv.turn++;
      conversationId = conv.id;
      prefixGroupId = useSharedPrefix ? 'heavy-shared-sys' : conv.id;
      colorIndex = conv.colorIndex;
      turn = conv.turn;
      const base = useSharedPrefix ? this.sharedSystemHashes : conv.baseBlockHashes;
      const extraBlocks = opts.forceLong ? 9 : this.rng.int(5, 8);
      blockHashes = this.extendChain(base, `${conv.id}:kv:${conv.turn}`, extraBlocks);
      outputTokens = this.rng.int(48, 84);
    } else {
      // 'agentic-multiturn' and 'canary' modes: growing multi-turn agent conversations
      if (useSharedPrefix) {
        const conv = this.rng.pick(this.conversations);
        conv.turn++;
        // Reset conversation after 8 turns so cache stays fresh & cyclic
        if (conv.turn > 8) {
          conv.turn = 1;
          conv.accumulatedHashes = [...conv.baseBlockHashes];
        }
        const newTurnBlocks = opts.forceLong ? 5 : this.rng.int(1, 2);
        const extended = this.extendChain(
          conv.accumulatedHashes,
          `${conv.id}:turn${conv.turn}:${seq}`,
          newTurnBlocks,
        );
        // Cap at 16 blocks so individual turns fit comfortably in pod KV pools
        conv.accumulatedHashes = extended.slice(0, 16);
        conversationId = conv.id;
        prefixGroupId = conv.id;
        colorIndex = conv.colorIndex;
        turn = conv.turn;
        blockHashes = [...conv.accumulatedHashes];
        outputTokens = this.rng.int(14, 28);
      } else {
        conversationId = `adhoc-${seq}`;
        prefixGroupId = conversationId;
        colorIndex = 7;
        turn = 1;
        const blocks = opts.forceLong ? 12 : this.rng.int(5, 9);
        blockHashes = this.extendChain([], `adhoc:${seq}`, blocks);
        outputTokens = this.rng.int(14, 26);
      }
    }

    const promptTokens = blockHashes.length * this.blockSizeTokens;

    return {
      id: reqId,
      seq,
      conversationId,
      prefixGroupId,
      colorIndex,
      turn,
      arrivalTick: tick,
      arrivalTimeMs: tick * tickMs,
      promptTokens,
      outputTokens,
      blockHashes,
      headers,
      isBurst: opts.isBurst,
      isHeaderTriggeredManual: opts.isHeaderTriggeredManual,
    };
  }

  private extendChain(prefix: readonly string[], salt: string, count: number): string[] {
    const out = [...prefix];
    let prev = out.length > 0 ? out[out.length - 1] : `chain-start-${salt}`;
    for (let i = 0; i < count; i++) {
      prev = fnv1a32(`${prev}:${salt}:${i}`);
      out.push(prev);
    }
    return out;
  }
}

export function cloneRequest(req: SimRequest): SimRequest {
  return {
    ...req,
    blockHashes: [...req.blockHashes],
    headers: { ...req.headers },
  };
}
