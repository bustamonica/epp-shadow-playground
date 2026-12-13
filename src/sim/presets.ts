import type { ScenarioPreset } from './types';

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'round-robin-vs-epp',
    name: 'Round-Robin vs. EPP Prefix+Load',
    shortName: 'RR vs EPP',
    tagline: 'Why stateless Round-Robin destroys KV prefix cache locality on multi-turn agents',
    description:
      'Cluster A uses stateless Envoy Round-Robin while Cluster B runs llm-d-router EPP with prefix-cache, queue, and KV-utilization scorers. Multi-turn agentic chats reuse cached prompt blocks on Cluster B for dramatically lower TTFT.',
    baselineMode: 'round-robin',
    clusterALabel: 'Baseline · Round-Robin LB',
    clusterBLabel: 'Candidate · EPP Prefix + Load',
    hardware: {
      podCount: 4,
      blockSizeTokens: 32,
      kvBlocksPerPod: 48,
      maxTokensPerTick: 128,
      maxBatchSize: 6,
      tickMs: 25,
    },
    workload: {
      arrivalRateRps: 7.5,
      sharedPrefixRatio: 0.88,
      numConversations: 6,
      mode: 'agentic-multiturn',
      headerTriggerRate: 0,
      headerName: 'x-shadow-eval',
      headerValue: 'true',
    },
    seed: 20260519,
    yaml: `apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: prefix-cache-scorer
  - type: queue-scorer
  - type: kv-cache-utilization-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 3.0
      - pluginRef: queue-scorer
        weight: 2.0
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.0
      - pluginRef: max-score-picker
shadowProfiles:
  - name: high-prefix-candidate
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 4.5
      - pluginRef: queue-scorer
        weight: 1.5
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.0
      - pluginRef: max-score-picker
`,
  },
  {
    id: 'primary-vs-shadow-prefix',
    name: 'Primary vs. Shadow High-Prefix Weight',
    shortName: 'Shadow Prefix',
    tagline: 'Evaluate a higher prefix-cache weight via RFC #5198 shadowProfiles',
    description:
      'Runs an authentic EndpointPickerConfig with a queue-heavy primary profile (default) against a prefix-weighted shadow profile (high-prefix-shadow) at sampleRate: 1.0. Observe exact PR #5199 divergence metrics alongside the live counterfactual cluster race.',
    baselineMode: 'primary-profile',
    clusterALabel: 'Primary · default (Queue-Heavy)',
    clusterBLabel: 'Shadow · high-prefix-shadow',
    hardware: {
      podCount: 4,
      blockSizeTokens: 32,
      kvBlocksPerPod: 48,
      maxTokensPerTick: 128,
      maxBatchSize: 6,
      tickMs: 25,
    },
    workload: {
      arrivalRateRps: 7.2,
      sharedPrefixRatio: 0.85,
      numConversations: 6,
      mode: 'agentic-multiturn',
      headerTriggerRate: 0.15,
      headerName: 'X-EPP-Shadow-Profile',
      headerValue: 'high-prefix-shadow',
    },
    seed: 519901,
    yaml: `apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: prefix-cache-scorer
    parameters:
      matchLengthWeight: 0.25
      matchLengthScaleTokens: 2048
  - type: queue-scorer
  - type: kv-cache-utilization-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
        weight: 3.5
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.5
      - pluginRef: prefix-cache-scorer
        weight: 0.4
      - pluginRef: max-score-picker
shadowProfiles:
  - name: high-prefix-shadow
    targetProfile: default
    sampleRate: 1.0
    headerTrigger: X-EPP-Shadow-Profile
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 4.5
      - pluginRef: queue-scorer
        weight: 1.2
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.0
      - pluginRef: max-score-picker
`,
  },
  {
    id: 'mixed-prompt-burst',
    name: 'Mixed Short + Long Prompt Burst',
    shortName: 'HOL Burst',
    tagline: 'Head-of-line blocking when greedy prefix affinity piles bursts onto one pod',
    description:
      'Short interactive queries mix with long RAG prompts sharing a repo prefix. Primary over-weights prefix affinity and piles requests onto a single hot pod, causing head-of-line blocking. Shadow rebalances queue-scorer weight to cut tail TTFT.',
    baselineMode: 'primary-profile',
    clusterALabel: 'Primary · Greedy Prefix Affinity',
    clusterBLabel: 'Shadow · Queue-Balanced EPP',
    hardware: {
      podCount: 4,
      blockSizeTokens: 32,
      kvBlocksPerPod: 48,
      maxTokensPerTick: 112,
      maxBatchSize: 5,
      tickMs: 25,
    },
    workload: {
      arrivalRateRps: 7.8,
      sharedPrefixRatio: 0.8,
      numConversations: 4,
      mode: 'mixed-burst',
      headerTriggerRate: 0,
      headerName: 'x-shadow-eval',
      headerValue: 'true',
    },
    seed: 519903,
    yaml: `apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: prefix-cache-scorer
  - type: queue-scorer
  - type: kv-cache-utilization-scorer
  - type: running-requests-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 5.0
      - pluginRef: queue-scorer
        weight: 0.25
      - pluginRef: max-score-picker
shadowProfiles:
  - name: hol-balanced-shadow
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: queue-scorer
        weight: 4.0
      - pluginRef: running-requests-scorer
        weight: 2.0
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.5
      - pluginRef: prefix-cache-scorer
        weight: 1.5
      - pluginRef: max-score-picker
`,
  },
  {
    id: 'kv-saturation-preemption',
    name: 'KV Memory Saturation & Preemption',
    shortName: 'KV Preemption',
    tagline: 'Preventing KV-memory thrashing with utilization-filter & KV-utilization scorer',
    description:
      'Tight 32-block KV pools under sustained long-context decode load. Primary ignores KV pressure and triggers costly request preemptions; Shadow combines utilization-filter (max kv <= 0.72, fallbackOnEmpty: true) with kv-cache-utilization-scorer to protect memory headroom.',
    baselineMode: 'primary-profile',
    clusterALabel: 'Primary · KV-Blind Prefix Routing',
    clusterBLabel: 'Shadow · KV-Safe Filter + Scorer',
    hardware: {
      podCount: 4,
      blockSizeTokens: 32,
      kvBlocksPerPod: 32,
      maxTokensPerTick: 128,
      maxBatchSize: 6,
      tickMs: 25,
    },
    workload: {
      arrivalRateRps: 4.4,
      sharedPrefixRatio: 0.45,
      numConversations: 3,
      mode: 'kv-heavy',
      headerTriggerRate: 0,
      headerName: 'x-shadow-eval',
      headerValue: 'true',
    },
    seed: 519904,
    yaml: `apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - name: kv-guard-filter
    type: utilization-filter
    parameters:
      fallbackOnEmpty: true
      conditions:
        - metric: kv-cache-utilization
          maxValue: 0.72
  - type: prefix-cache-scorer
  - type: queue-scorer
  - type: kv-cache-utilization-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 4.0
      - pluginRef: queue-scorer
        weight: 0.5
      - pluginRef: max-score-picker
shadowProfiles:
  - name: kv-headroom-shadow
    targetProfile: default
    sampleRate: 1.0
    plugins:
      - pluginRef: kv-guard-filter
      - pluginRef: kv-cache-utilization-scorer
        weight: 4.5
      - pluginRef: queue-scorer
        weight: 2.0
      - pluginRef: prefix-cache-scorer
        weight: 1.2
      - pluginRef: max-score-picker
`,
  },
  {
    id: 'header-triggered-canary',
    name: 'Header-Triggered Shadow Canary',
    shortName: 'Header Canary',
    tagline: 'Zero-overhead selective evaluation via x-shadow-eval: true (sampleRate: 0.0)',
    description:
      'Matches PR #5199 selective canary gating: sampleRate is 0.0 so normal production traffic skips shadow execution completely. Requests carrying x-shadow-eval: true (or matching the shadow profile name) trigger read-only shadow evaluation with zero attribute or metric pollution.',
    baselineMode: 'primary-profile',
    clusterALabel: 'Primary · default (Production)',
    clusterBLabel: 'Shadow Canary · canary-prefix-v2',
    hardware: {
      podCount: 4,
      blockSizeTokens: 32,
      kvBlocksPerPod: 48,
      maxTokensPerTick: 128,
      maxBatchSize: 6,
      tickMs: 25,
    },
    workload: {
      arrivalRateRps: 6.8,
      sharedPrefixRatio: 0.85,
      numConversations: 6,
      mode: 'canary',
      headerTriggerRate: 0.28,
      headerName: 'x-shadow-eval',
      headerValue: 'true',
    },
    seed: 519905,
    yaml: `apiVersion: llm-d.ai/v1
kind: EndpointPickerConfig
plugins:
  - type: prefix-cache-scorer
  - type: queue-scorer
  - type: kv-cache-utilization-scorer
  - type: max-score-picker
schedulingProfiles:
  - name: default
    plugins:
      - pluginRef: queue-scorer
        weight: 3.0
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.5
      - pluginRef: prefix-cache-scorer
        weight: 0.5
      - pluginRef: max-score-picker
shadowProfiles:
  - name: canary-prefix-v2
    targetProfile: default
    sampleRate: 0.0
    headerTrigger: x-shadow-eval
    plugins:
      - pluginRef: prefix-cache-scorer
        weight: 4.0
      - pluginRef: queue-scorer
        weight: 1.5
      - pluginRef: kv-cache-utilization-scorer
        weight: 1.0
      - pluginRef: max-score-picker
`,
  },
];

export function getPresetById(id: string): ScenarioPreset {
  return SCENARIO_PRESETS.find((p) => p.id === id) ?? SCENARIO_PRESETS[0];
}
