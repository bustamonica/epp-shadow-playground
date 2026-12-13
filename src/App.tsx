import { useCallback, useEffect, useRef, useState } from 'react';
import { ClusterArena } from './components/ClusterArena';
import { ControlRibbon } from './components/ControlRibbon';
import { HeaderBar, type WorkspaceTab } from './components/HeaderBar';
import { TelemetryBar } from './components/TelemetryBar';
import { YamlDecisionWorkbench } from './components/YamlDecisionWorkbench';
import { DualClusterSimulator } from './sim/arena';
import { parseEndpointPickerConfig } from './sim/config';
import { getPresetById, SCENARIO_PRESETS } from './sim/presets';
import type { ArenaSnapshot, ConfigParseResult } from './sim/types';

function createWarmSimulator(presetId: string, overrideYaml?: string): DualClusterSimulator {
  const preset = getPresetById(presetId);
  const sim = new DualClusterSimulator(preset, overrideYaml);
  // Pre-warm a few ticks so the initial frame immediately displays live KV blocks & routing
  sim.step(60);
  return sim;
}

export function App() {
  const initialPreset = SCENARIO_PRESETS[0];

  const [activePresetId, setActivePresetId] = useState<string>(initialPreset.id);
  const [yamlText, setYamlText] = useState<string>(initialPreset.yaml);
  const [parseResult, setParseResult] = useState<ConfigParseResult>(() =>
    parseEndpointPickerConfig(initialPreset.yaml),
  );
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('arena');

  const [arrivalRateRps, setArrivalRateRps] = useState<number>(
    initialPreset.workload.arrivalRateRps,
  );
  const [sharedPrefixRatio, setSharedPrefixRatio] = useState<number>(
    initialPreset.workload.sharedPrefixRatio,
  );

  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [focusedPodId, setFocusedPodId] = useState<string | null>(null);

  const simRef = useRef<DualClusterSimulator | null>(null);
  if (!simRef.current) {
    simRef.current = createWarmSimulator(initialPreset.id);
  }
  const [snapshot, setSnapshot] = useState<ArenaSnapshot>(() => simRef.current!.snapshot());

  const activePreset = getPresetById(activePresetId);

  // Simulation animation loop
  useEffect(() => {
    if (!isRunning) return;
    // 100ms UI cadence -> at 1x speed advances 2 ticks (50ms sim time -> 0.5x real-time for crisp readability)
    // At 2x speed -> 4 ticks (real-time 1x), at 4x -> 8 ticks (2x fast-forward)
    const ticksPerFrame = Math.max(1, Math.round(speed * 2));
    const timer = window.setInterval(() => {
      if (!simRef.current) return;
      simRef.current.step(ticksPerFrame);
      setSnapshot(simRef.current.snapshot());
    }, 90);

    return () => window.clearInterval(timer);
  }, [isRunning, speed]);

  const handleSelectPreset = useCallback((id: string) => {
    const nextPreset = getPresetById(id);
    setActivePresetId(nextPreset.id);
    setYamlText(nextPreset.yaml);
    setParseResult(parseEndpointPickerConfig(nextPreset.yaml));
    setArrivalRateRps(nextPreset.workload.arrivalRateRps);
    setSharedPrefixRatio(nextPreset.workload.sharedPrefixRatio);
    setSelectedReqId(null);
    setFocusedPodId(null);

    const sim = createWarmSimulator(nextPreset.id);
    simRef.current = sim;
    setSnapshot(sim.snapshot());
  }, []);

  const handleReset = useCallback(() => {
    const parsed = parseEndpointPickerConfig(yamlText);
    const sim = new DualClusterSimulator(
      activePreset,
      parsed.ok ? yamlText : activePreset.yaml,
    );
    sim.updateWorkload({ arrivalRateRps, sharedPrefixRatio });
    sim.step(20);
    simRef.current = sim;
    setSelectedReqId(null);
    setFocusedPodId(null);
    setSnapshot(sim.snapshot());
  }, [activePreset, yamlText, arrivalRateRps, sharedPrefixRatio]);

  const handleStep = useCallback(() => {
    if (!simRef.current) return;
    simRef.current.step(4);
    setSnapshot(simRef.current.snapshot());
  }, []);

  const handleChangeYaml = useCallback((nextText: string) => {
    setYamlText(nextText);
    const parsed = parseEndpointPickerConfig(nextText);
    setParseResult(parsed);
    if (parsed.ok && parsed.config && simRef.current) {
      simRef.current.applyConfig(parsed.config);
      setSnapshot(simRef.current.snapshot());
    }
  }, []);

  const handleResetYaml = useCallback(() => {
    handleChangeYaml(activePreset.yaml);
  }, [activePreset.yaml, handleChangeYaml]);

  const handleChangeArrivalRate = useCallback((rps: number) => {
    setArrivalRateRps(rps);
    if (simRef.current) {
      simRef.current.updateWorkload({ arrivalRateRps: rps });
    }
  }, []);

  const handleChangeSharedPrefix = useCallback((ratio: number) => {
    setSharedPrefixRatio(ratio);
    if (simRef.current) {
      simRef.current.updateWorkload({ sharedPrefixRatio: ratio });
    }
  }, []);

  const handleInjectBurst = useCallback(() => {
    if (!simRef.current) return;
    simRef.current.injectBurst(12);
    simRef.current.step(1);
    setSnapshot(simRef.current.snapshot());
  }, []);

  const handleSendHeaderTriggered = useCallback(() => {
    if (!simRef.current) return;
    const rec = simRef.current.sendHeaderTriggeredRequest();
    simRef.current.step(1);
    setSelectedReqId(rec.reqId);
    setSnapshot(simRef.current.snapshot());
  }, []);

  const handleInspectDecision = useCallback((reqId: string, focusPod?: string) => {
    setSelectedReqId(reqId);
    setFocusedPodId(focusPod ?? null);
    setActiveTab('yaml');
  }, []);

  return (
    <div className="min-h-screen bg-[#080c14] text-slate-100 flex flex-col">
      <HeaderBar
        presets={SCENARIO_PRESETS}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        isRunning={isRunning}
        onToggleRun={() => setIsRunning((r) => !r)}
        onStep={handleStep}
        onReset={handleReset}
        speed={speed}
        onChangeSpeed={setSpeed}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        yamlValid={parseResult.ok}
        yamlErrorCount={parseResult.errors.length}
        simTimeMs={snapshot.simTimeMs}
        totalRequests={snapshot.totalGeneratedRequests}
      />

      <main className="flex-1 max-w-[1640px] w-full mx-auto px-4 py-3.5 space-y-3.5">
        <ControlRibbon
          preset={activePreset}
          arrivalRateRps={arrivalRateRps}
          sharedPrefixRatio={sharedPrefixRatio}
          onChangeArrivalRate={handleChangeArrivalRate}
          onChangeSharedPrefix={handleChangeSharedPrefix}
          onInjectBurst={handleInjectBurst}
          onSendHeaderTriggered={handleSendHeaderTriggered}
          activeHeaderTrigger={snapshot.activeHeaderTrigger}
        />

        <TelemetryBar
          metricsA={snapshot.metricsA}
          metricsB={snapshot.metricsB}
          shadowMetrics={snapshot.shadowMetrics}
          history={snapshot.history}
          clusterALabel={snapshot.clusterALabel}
          clusterBLabel={snapshot.clusterBLabel}
          showSparklines={activeTab === 'arena'}
        />

        {activeTab === 'arena' ? (
          <ClusterArena snapshot={snapshot} onInspectDecision={handleInspectDecision} />
        ) : (
          <YamlDecisionWorkbench
            yamlText={yamlText}
            parseResult={parseResult}
            onChangeYaml={handleChangeYaml}
            onResetYaml={handleResetYaml}
            decisions={snapshot.recentDecisions}
            selectedReqId={selectedReqId}
            focusedPodId={focusedPodId}
            onSelectReqId={setSelectedReqId}
            onSendHeaderTriggered={handleSendHeaderTriggered}
          />
        )}
      </main>

      <footer className="border-t border-slate-800/70 py-2.5 px-4 text-center text-[11px] text-slate-500 font-mono">
        Zero-backend deterministic discrete-event simulator grounded in{' '}
        <span className="text-slate-300">llm-d/llm-d-router</span>{' '}
        (<span className="text-cyan-400/90">apix/config/v1</span> · RFC #5198 · PR #5199{' '}
        <span className="text-violet-400/90">shadowProfiles</span>)
      </footer>
    </div>
  );
}

export default App;
