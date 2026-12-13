export type ScorerPluginType =
  | 'prefix-cache-scorer'
  | 'queue-scorer'
  | 'kv-cache-utilization-scorer'
  | 'running-requests-scorer';

export type FilterPluginType = 'utilization-filter';

export type PickerPluginType =
  | 'max-score-picker'
  | 'random-picker'
  | 'weighted-random-picker';

export type SupportedPluginType =
  | ScorerPluginType
  | FilterPluginType
  | PickerPluginType;

export type UtilizationMetric =
  | 'kv-cache-utilization'
  | 'waiting-queue'
  | 'running-requests'
  | 'active-requests';

export interface UtilizationCondition {
  metric: UtilizationMetric;
  maxValue: number;
}

export interface UtilizationFilterParams {
  conditions: UtilizationCondition[];
  fallbackOnEmpty?: boolean;
}

export interface PrefixScorerParams {
  matchLengthWeight?: number;
  matchLengthScaleTokens?: number;
}

export interface PickerParams {
  maxNumOfEndpoints?: number;
}

export interface PluginSpec {
  name: string;
  type: SupportedPluginType;
  parameters?: Record<string, unknown>;
}

export interface SchedulingPluginRef {
  pluginRef: string;
  weight?: number;
}

export interface SchedulingProfileConfig {
  name: string;
  plugins: SchedulingPluginRef[];
}

export interface ShadowProfileConfig {
  name: string;
  targetProfile: string;
  sampleRate: number;
  headerTrigger?: string;
  plugins: SchedulingPluginRef[];
}

export interface EndpointPickerConfig {
  apiVersion: string;
  kind: 'EndpointPickerConfig';
  plugins: PluginSpec[];
  schedulingProfiles: SchedulingProfileConfig[];
  shadowProfiles: ShadowProfileConfig[];
}

export interface ConfigValidationError {
  path: string;
  message: string;
  line?: number;
}

export interface ConfigParseResult {
  ok: boolean;
  config?: EndpointPickerConfig;
  errors: ConfigValidationError[];
  warnings: string[];
}

export type BlockState = 'free' | 'active' | 'cached';

export interface KVBlockSlot {
  slotId: number;
  hash: string | null;
  groupId: string | null;
  colorIndex: number;
  state: BlockState;
  refCount: number;
  lastAccessedTick: number;
  evictedAtTick: number;
}

export interface SimRequest {
  id: string;
  seq: number;
  conversationId: string;
  prefixGroupId: string;
  colorIndex: number;
  turn: number;
  arrivalTick: number;
  arrivalTimeMs: number;
  promptTokens: number;
  outputTokens: number;
  blockHashes: string[];
  headers: Record<string, string>;
  isBurst?: boolean;
  isHeaderTriggeredManual?: boolean;
}

export type RequestPhase = 'waiting' | 'prefill' | 'decode' | 'done';

export interface ActivePodRequest {
  request: SimRequest;
  phase: RequestPhase;
  matchedBlocks: number;
  uncachedPromptTokens: number;
  prefilledTokens: number;
  generatedTokens: number;
  firstTokenTick: number | null;
  completedTick: number | null;
  preemptedCount: number;
  pinnedBlockSlots: number[];
  decodeBlockSlots: number[];
}

export interface PodSnapshot {
  id: string;
  address: string;
  waitingQueueSize: number;
  runningCount: number;
  prefillCount: number;
  decodeCount: number;
  activeRequests: number;
  kvActiveBlocks: number;
  kvCachedBlocks: number;
  kvFreeBlocks: number;
  kvCapacityBlocks: number;
  kvUsagePercent: number;
  totalPrefixHits: number;
  totalPrefixBlocks: number;
  preemptions: number;
  evictions: number;
  completedRequests: number;
  blocks: KVBlockSlot[];
  runningItems: Array<{
    reqId: string;
    phase: 'prefill' | 'decode';
    progress: number;
    colorIndex: number;
    turn: number;
    cacheHitRatio: number;
  }>;
  waitingItems: Array<{
    reqId: string;
    colorIndex: number;
    turn: number;
    promptTokens: number;
  }>;
}

export interface PodScoreBreakdown {
  podId: string;
  address: string;
  filteredOut: boolean;
  filteredBy: string | null;
  rawScores: Record<string, number>;
  weightedScores: Record<string, number>;
  totalScore: number;
  selected: boolean;
  prefixMatchBlocks: number;
  totalPromptBlocks: number;
  waitingQueue: number;
  runningCount: number;
  kvUsagePercent: number;
}

export interface FilterStepTrace {
  pluginName: string;
  pluginType: FilterPluginType;
  eliminatedPodIds: string[];
  usedFallbackOnEmpty: boolean;
}

export interface ProfileDecision {
  profileName: string;
  strategyLabel: string;
  selectedPodId: string | null;
  allFiltered: boolean;
  filterSteps: FilterStepTrace[];
  podBreakdowns: PodScoreBreakdown[];
  scorerNames: string[];
  pickerName: string;
}

export type ShadowOutcome =
  | 'agree_top1'
  | 'diverge_top1'
  | 'shadow_all_filtered'
  | 'target_all_filtered'
  | 'both_all_filtered';

export type ShadowTriggerReason = 'headerTrigger' | 'sampleRate' | 'skipped';

export interface ShadowEvaluationRecord {
  shadowProfileName: string;
  targetProfileName: string;
  ran: boolean;
  triggerReason: ShadowTriggerReason;
  matchedHeader?: string;
  outcome: ShadowOutcome | null;
  scoreMargin: number | null;
  decision: ProfileDecision | null;
}

export interface RoutedDecisionRecord {
  reqId: string;
  seq: number;
  tick: number;
  timeMs: number;
  conversationId: string;
  colorIndex: number;
  turn: number;
  promptTokens: number;
  outputTokens: number;
  totalBlocks: number;
  headers: Record<string, string>;
  clusterADecision: ProfileDecision;
  clusterBDecision: ProfileDecision;
  shadowEval: ShadowEvaluationRecord | null;
  clusterACacheHitRatio: number;
  clusterBCacheHitRatio: number;
}

export interface ClusterMetrics {
  completedRequests: number;
  inFlightRequests: number;
  droppedRequests: number;
  avgTtftMs: number;
  p50TtftMs: number;
  p95TtftMs: number;
  avgTpotMs: number;
  throughputTokPerSec: number;
  prefixCacheHitRate: number;
  avgKvUsagePercent: number;
  totalQueueDepth: number;
  totalPreemptions: number;
  totalEvictions: number;
}

export interface ShadowMetrics {
  evaluatedCount: number;
  skippedCount: number;
  headerTriggeredCount: number;
  sampledCount: number;
  agreeCount: number;
  divergeCount: number;
  shadowAllFilteredCount: number;
  divergenceRate: number;
  avgScoreMargin: number;
}

export interface TelemetryPoint {
  timeSec: number;
  ttftA: number;
  ttftB: number;
  hitRateA: number;
  hitRateB: number;
  queueA: number;
  queueB: number;
  divergenceRate: number;
}

export interface FlightPacket {
  id: string;
  reqId: string;
  cluster: 'A' | 'B';
  targetPodId: string;
  colorIndex: number;
  createdTick: number;
  cacheHitRatio: number;
  diverged: boolean;
  headerTriggered: boolean;
}

export type BaselineMode = 'round-robin' | 'primary-profile';

export type WorkloadMode =
  | 'agentic-multiturn'
  | 'mixed-burst'
  | 'kv-heavy'
  | 'canary';

export interface ClusterHardwareConfig {
  podCount: number;
  blockSizeTokens: number;
  kvBlocksPerPod: number;
  maxTokensPerTick: number;
  maxBatchSize: number;
  tickMs: number;
}

export interface WorkloadConfig {
  arrivalRateRps: number;
  sharedPrefixRatio: number;
  numConversations: number;
  mode: WorkloadMode;
  headerTriggerRate: number;
  headerName: string;
  headerValue: string;
}

export interface ScenarioPreset {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  baselineMode: BaselineMode;
  clusterALabel: string;
  clusterBLabel: string;
  hardware: ClusterHardwareConfig;
  workload: WorkloadConfig;
  yaml: string;
  seed: number;
}

export interface ArenaSnapshot {
  tick: number;
  simTimeMs: number;
  clusterALabel: string;
  clusterBLabel: string;
  baselineMode: BaselineMode;
  podsA: PodSnapshot[];
  podsB: PodSnapshot[];
  metricsA: ClusterMetrics;
  metricsB: ClusterMetrics;
  shadowMetrics: ShadowMetrics;
  recentDecisions: RoutedDecisionRecord[];
  latestDecisionA: ProfileDecision | null;
  latestDecisionB: ProfileDecision | null;
  history: TelemetryPoint[];
  flights: FlightPacket[];
  activeShadowProfileName: string | null;
  activeHeaderTrigger: string | null;
  totalGeneratedRequests: number;
}
