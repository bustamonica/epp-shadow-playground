# EPP Shadow-Routing Playground (`llm-d-router`)

A standalone, zero-backend interactive simulator and visual playground for **`llm-d/llm-d-router`** Endpoint Picker (EPP) scheduling and **RFC #5198 / PR #5199 `shadowProfiles`** evaluation.

## Grounding in `llm-d/llm-d-router`

The YAML parser, validator, plugin math, and shadow runner are grounded directly in `llm-d/llm-d-router`:

- **Schema (`apix/config/v1/endpointpickerconfig_types.go`)**: Parses `apiVersion: llm-d.ai/v1`, `kind: EndpointPickerConfig`, `plugins`, `schedulingProfiles`, and `shadowProfiles` (`name`, `targetProfile`, `sampleRate`, `headerTrigger`, `plugins`).
- **Validation & Defaults (`pkg/epp/config/loader/{validation,defaults}.go`)**: Enforces unique shadow profile names distinct from primary profiles, valid `targetProfile` references, finite `sampleRate` in `[0.0, 1.0]`, valid `pluginRef` bindings, single-picker limits, default scorer weight (`1.0`), and default `max-score-picker`.
- **EPP Pipeline (`pkg/epp/scheduling/scheduler_profile.go` & plugins)**:
  - **Filters**: `utilization-filter` (`kv-cache-utilization`, `waiting-queue`, `running-requests`, `active-requests`, `fallbackOnEmpty`)
  - **Scorers**: `prefix-cache-scorer` (match ratio + optional `matchLengthWeight`/`matchLengthScaleTokens`), `queue-scorer` (min-max normalized), `kv-cache-utilization-scorer` (`1 - kvUsage`), `running-requests-scorer`
  - **Pickers**: `max-score-picker` (highest weighted score with deterministic round-robin tie-breaking), `random-picker`, `weighted-random-picker`
- **Read-Only Shadow Runner (`pkg/epp/scheduling/shadow.go`, PR #5199)**: Evaluates `shadowProfiles` against the exact endpoint snapshot seen by the primary profile when `headerTrigger` matches or `sampleRate` hits, classifying outcomes (`agree_top1`, `diverge_top1`, `shadow_all_filtered`, `target_all_filtered`, `both_all_filtered`) and `scoreMargin` without mutating production routing or pod state.

## What the Simulator Models

Two synchronized GPU clusters (Left: Baseline / Primary vs. Right: Candidate / Shadow) process the **exact same seeded multi-turn / agentic request stream**:

- **Continuous Batching**: Per-pod waiting queue, chunked prefill token budget, and token-by-token decode iterations.
- **Paged KV-Cache Block Pool**: Fixed-size token blocks with chained prefix hashing for Automatic Prefix Caching (APC), active reference-counting pins, LRU eviction of warm unreferenced blocks, and KV-memory preemption when active decode saturates memory.
- **5 Built-In Scenarios**:
  1. *Round-Robin vs. EPP Prefix+Load*
  2. *Primary vs. Shadow High-Prefix Weight*
  3. *Mixed Short + Long Prompt Burst* (head-of-line blocking)
  4. *KV Memory Saturation & Preemption*
  5. *Header-Triggered Shadow Canary* (`x-shadow-eval: true` with `sampleRate: 0.0`)

## Local Development

```bash
npm install
npm test            # Run Vitest simulation & YAML schema unit tests
npx tsc --noEmit    # Strict TypeScript check
npm run dev         # Start local Vite dev server
npm run build       # Production static bundle in dist/
```
