import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';
import {
  adapt, advance, emptyBridgeRuntime, sanitizeBridgeRuntime,
  ALLOSTATIC_HALFLIFE_HOURS, STRESS_DOSE_SCALE, MAX_LOAD,
  LOAD_BASELINE_GAIN, LOAD_IMPULSE_GAIN_BOOST,
} from '../src/bridge/index.ts';
import { coreConfigFor, initialState, EMOTION_IDS, AFFECT_POSITIONS } from '../src/core/index.ts';

const cfg = coreConfigFor('balanced');
const H = 3_600_000;

test('disabling stress stops modulation and deposits while old load decays', () => {
  const off = resolveConfig({ loadEnabled: false, timezone: 'UTC' });
  const on = resolveConfig({ loadEnabled: true, timezone: 'UTC' });
  const base = defaultAgentState('main', off);
  const start = base.core.affectAt;
  const loaded = { ...base, bridge: { ...base.bridge, load: 1, loadAt: start } };
  const later = start + ALLOSTATIC_HALFLIFE_HOURS * H;
  const disabled = applyTurn(loaded, off, later, [{ kind: 'stressDose', level: 1, at: later, source: 'self' }]);
  assert.deepEqual(disabled.state.core, applyTurn(base, off, later, []).state.core);
  assert.equal(disabled.state.bridge.load, 0.5);
  assert.ok(applyTurn(loaded, on, later, []).state.core.logits.sadness > disabled.state.core.logits.sadness);
});

/* ------------------------------------------------ state shape & backward compat */
test('empty runtime has a zero load with an anchor', () => {
  const rt = emptyBridgeRuntime(1000);
  assert.equal(rt.load, 0);
  assert.equal(rt.loadAt, 1000);
});

test('sanitize clamps load and fills a missing load from old stored runtimes', () => {
  const old = sanitizeBridgeRuntime({ version: 4, supportBuffer: 0.5 });
  assert.equal(old.load, 0, 'old runtime without load stays backward-compatible');
  assert.ok(old.loadAt > 0);
  const clamped = sanitizeBridgeRuntime({ version: 4, load: 99, loadAt: -5 });
  assert.equal(clamped.load, MAX_LOAD);
  assert.equal(clamped.loadAt, 0);
  const negative = sanitizeBridgeRuntime({ version: 4, load: -3 });
  assert.equal(negative.load, 0);
});

/* ------------------------------------------------ adapter: deposit & decay */
test('adapt: one stressDose deposits level * scale into load, no affect event', () => {
  const rt = emptyBridgeRuntime(0);
  const out = adapt(
    [{ kind: 'stressDose', at: 0, level: 1, source: 'self' }],
    rt,
    { now: 0, localHour: 12 },
  );
  assert.ok(Math.abs(out.runtime.load - STRESS_DOSE_SCALE) < 1e-9, 'load = level * scale');
  assert.equal(out.runtime.loadAt, 0);
  assert.ok(!out.events.some((e) => e.kind === 'affectSet' || e.kind === 'affect'),
    'stress produces no immediate emotion pulse');
});

test('adapt: load saturates at MAX_LOAD under repeated stress', () => {
  let rt = emptyBridgeRuntime(0);
  for (let i = 0; i < 40; i += 1) {
    rt = adapt([{ kind: 'stressDose', at: i, level: 1, source: 'self' }], rt, { now: i, localHour: 12 }).runtime;
  }
  assert.ok(rt.load <= MAX_LOAD + 1e-9, 'load never exceeds the cap');
  assert.ok(rt.load > 0.8, 'repeated stress converges toward the cap');
});

test('adapt: load decays by its half-life in the absence of stress', () => {
  const rt = { ...emptyBridgeRuntime(0), load: 1, loadAt: 0 };
  const later = adapt([], rt, { now: ALLOSTATIC_HALFLIFE_HOURS * H, localHour: 12 }).runtime;
  assert.ok(Math.abs(later.load - 0.5) < 1e-6, 'one half-life halves the load');
  const muchLater = adapt([], rt, { now: 2 * ALLOSTATIC_HALFLIFE_HOURS * H, localHour: 12 }).runtime;
  assert.ok(Math.abs(muchLater.load - 0.25) < 1e-6, 'two half-lives quarter it');
});

test('adapt: multiple stressDose in one turn are capped at level 1', () => {
  const rt = emptyBridgeRuntime(0);
  const inputs = [0.6, 0.6, 0.6].map((level) => ({ kind: 'stressDose', at: 0, level, source: 'self' }));
  const out = adapt(inputs, rt, { now: 0, localHour: 12 });
  assert.ok(Math.abs(out.runtime.load - STRESS_DOSE_SCALE) < 1e-9, 'sum is clamped to 1 before scaling');
});

/* ------------------------------------------------ facade: config-copy modulation */
test('advance: load raises negative baselines and gain on a config copy only', () => {
  const now = 0;
  const base = advance({
    core: initialState(cfg, now),
    runtime: emptyBridgeRuntime(now),
    config: cfg,
    inputs: [],
    now,
    localHour: 12,
  });
  const loaded = advance({
    core: initialState(cfg, now),
    runtime: { ...emptyBridgeRuntime(now), load: 1, loadAt: now },
    config: cfg,
    inputs: [],
    now,
    localHour: 12,
  });
  for (const id of EMOTION_IDS) {
    const neg = Math.max(0, -AFFECT_POSITIONS[id].valence);
    if (neg <= 0) continue;
    assert.ok(loaded.core.logits[id] >= base.core.logits[id], `${id}: negative baseline not lowered by load`);
  }
  // The input config object itself is never mutated.
  assert.equal(cfg.affect.gain, coreConfigFor('balanced').affect.gain, 'input config untouched');
});

test('facade modulation constants are bounded', () => {
  assert.ok(LOAD_BASELINE_GAIN > 0 && LOAD_BASELINE_GAIN <= 0.25);
  assert.ok(LOAD_IMPULSE_GAIN_BOOST > 0 && LOAD_IMPULSE_GAIN_BOOST <= 0.25);
});

/* ------------------------------------------------ load is opt-in at the tool layer */
function memoryBackend(initial = new Map()) {
  return {
    data: initial,
    async lookup(key) { return initial.get(key); },
    async register(key, value) { if (!initial.has(key)) initial.set(key, value); },
    async registerIfAbsent(key, value) { if (!initial.has(key)) { initial.set(key, value); return true; } return false; },
  };
}

test('stress reports reject a disabled loadEnabled config', async () => {
  const { createTools } = await import('../src/tools.ts');
  const { AgentStateStore } = await import('../src/state-store.ts');
  const { resolveConfig } = await import('../src/config.ts');
  const store = new AgentStateStore(memoryBackend());
  const disabled = resolveConfig({ whitelist: ['main'], loadEnabled: false });
  const tools = createTools(
    { store, getConfig: () => disabled, setConfig: () => {}, setSchedule: () => {} },
    { agentId: 'main', sessionKey: 'agent:main', sessionId: 's1', inputProvenance: { kind: 'external_user' } },
  );
  const report = tools.find((t) => t.name === 'psyche_report');
  assert.ok(report, 'psyche_report is registered');
  const result = await report.execute('c1', { kind: 'stress', level: 0.5 });
  assert.equal(result.details.ok, false);
  assert.match(result.content[0].text, /disabled/i);
});

test('stress reports deposit load and audit only magnitude when enabled', async () => {
  const { createTools } = await import('../src/tools.ts');
  const { AgentStateStore } = await import('../src/state-store.ts');
  const { resolveConfig } = await import('../src/config.ts');
  const { createDiagnostics } = await import('../src/diagnostics.ts');
  const store = new AgentStateStore(memoryBackend());
  const diagnostics = createDiagnostics();
  const enabled = resolveConfig({ whitelist: ['main'], loadEnabled: true });
  const tools = createTools(
    { store, getConfig: () => enabled, setConfig: () => {}, setSchedule: () => {}, diagnostics },
    { agentId: 'main', sessionKey: 'agent:main', sessionId: 's1', inputProvenance: { kind: 'external_user' } },
  );
  const report = tools.find((t) => t.name === 'psyche_report');
  const result = await report.execute('c1', { kind: 'stress', level: 0.6 });
  assert.equal(result.details.ok, true);
  const state = await store.get('main');
  assert.ok(state.bridge.load > 0, 'tool path deposits load');
  const snap = diagnostics.forAgent('main');
  assert.equal(snap.stress.doses, 1);
  assert.deepEqual(Object.keys(snap.stress.recent[0]).sort(), ['at', 'level', 'source']);
});
