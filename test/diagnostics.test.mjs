import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnostics, MAX_INJECTION_SAMPLES, MAX_SIGNAL_RECORDS } from '../src/diagnostics.ts';
import { createPsycheCommand } from '../src/commands.ts';
import { AgentStateStore } from '../src/state-store.ts';
import { resolveConfig } from '../src/config.ts';

function memoryBackend() {
  const data = new Map();
  return {
    async lookup(k) { return data.get(k); },
    async register(k, v) { data.set(k, v); },
    async registerIfAbsent(k, v) { if (data.has(k)) return false; data.set(k, v); return true; },
  };
}

test('diagnostics counters accumulate and never expose live objects', () => {
  const d = createDiagnostics();
  d.noteRequest('main', 'attached');
  d.forAgent('main').requests.attached++;
  assert.equal(d.forAgent('main').requests.attached, 1);
  d.noteBuffered('main', 'toolFailure');
  d.noteBuffered('main', 'toolSuccess');
  d.noteConsumed('main', 1, 1);
  const view = d.forAgent('main');
  assert.equal(view.signals.buffered, 2);
  assert.equal(view.signals.consumed, 1);
  assert.equal(view.signals.deduped, 1);
  assert.equal(view.signals.byKind.toolFailure, 1);
  assert.equal(view.signals.byKind.toolSuccess, 1);
  // Mutation of the returned copy cannot affect internal counters.
  view.signals.buffered = 999;
  view.signals.byKind.toolFailure = 999;
  assert.equal(d.forAgent('main').signals.buffered, 2);
  assert.equal(d.forAgent('main').signals.byKind.toolFailure, 1);
});

test('signal audit records are newest-first, bounded and copy-safe', () => {
  const d = createDiagnostics();
  for (let i = 0; i < MAX_SIGNAL_RECORDS + 5; i++) {
    d.noteSignalOutcome('main', 'toolFailure', 0.1 + i / 1000, 'consumed', 1000 + i);
  }
  d.noteSignalOutcome('main', 'deliverySuccess', 0.02, 'deduped', 2000);
  const view = d.forAgent('main');
  assert.equal(view.signals.recent.length, MAX_SIGNAL_RECORDS);
  assert.equal(view.signals.recent[0].status, 'deduped');
  assert.equal(view.signals.recent[0].kind, 'deliverySuccess');
  assert.equal(view.signals.recent[0].dose, 0.02);
  assert.ok(view.signals.recent[1].at > view.signals.recent[2].at, 'newest first');
  view.signals.recent[0].dose = 999;
  assert.equal(d.forAgent('main').signals.recent[0].dose, 0.02, 'returned copy is isolated');
  // Bad kinds/status are ignored without throwing.
  d.noteSignalOutcome('main', 'bogus', 1, 'consumed', 3000);
  d.noteSignalOutcome('main', 'toolFailure', 1, 'ignored', 3000);
  d.noteSignalOutcome('main', 'toolFailure', NaN, 'consumed', NaN);
  assert.equal(d.forAgent('main').signals.recent.length, MAX_SIGNAL_RECORDS);
  assert.ok(Number.isFinite(d.forAgent('main').signals.recent[0].at));
});

test('diagnostics isolates agents and tolerates bad input', () => {
  const d = createDiagnostics();
  d.noteBuffered('a', 'deliveryFailure');
  assert.equal(d.forAgent('b').signals.buffered, 0);
  assert.equal(d.forAgent('a').signals.byKind.deliveryFailure, 1);
  d.noteConsumed('a', NaN, -5);
  assert.equal(d.forAgent('a').signals.deduped, 0, 'negative dedupe clamped');
  d.noteBuffered('a', 'bogus');
  assert.equal(d.forAgent('a').signals.buffered, 1, 'unknown kind does not increment total');
});

test('injection samples are newest-first and bounded', () => {
  const d = createDiagnostics();
  for (let i = 0; i < MAX_INJECTION_SAMPLES + 5; i++) {
    d.noteInjection('main', 100 + i, 'max', 6000, 1000 + i);
  }
  const view = d.forAgent('main');
  assert.equal(view.injections.length, MAX_INJECTION_SAMPLES);
  assert.ok(view.injections[0].chars > view.injections[1].chars, 'newest first');
  assert.equal(view.lastInjectionAt, view.injections[0].at);
  d.noteInjection('main', NaN, undefined, NaN, NaN);
  assert.ok(Number.isFinite(d.forAgent('main').injections[0].at));
});

test('/psyche diagnostics exposes counters without touching model prompt', async () => {
  const d = createDiagnostics();
  d.noteBuffered('main', 'toolFailure');
  d.noteConsumed('main', 1, 0);
  d.noteSignalOutcome('main', 'toolFailure', 0.15, 'consumed', 1700000000000);
  d.noteStressDose('main', 0.4, 'self', 1700000000000);
  d.noteInjection('main', 812, 'standard', 2400, 1700000000000);
  const config = resolveConfig({ whitelist: ['main'], hostSignalsEnabled: true, loadEnabled: true });
  const store = new AgentStateStore(memoryBackend());
  const command = createPsycheCommand({ store, getConfig: () => config, diagnostics: d });
  const text = (await command.handler({ agentId: 'main', args: 'diagnostics' })).text;
  assert.match(text, /host signals: on · stress tracking: on/);
  assert.match(text, /buffered 1 · consumed 1 · deduped 0/);
  assert.match(text, /stress: doses 1 · total level 0\.400/);
  assert.match(text, /recent stress \(newest first\):/);
  assert.match(text, /toolFailure 1/);
  assert.match(text, /recent signals \(newest first\):/);
  assert.match(text, /toolFailure · dose 0\.150 · consumed/);
  assert.match(text, /standard · 812\/2400 chars/);
  assert.match(text, /injection path: combined/);
  assert.doesNotMatch(text, /request snapshots/);
  assert.match(text, /never injected into the model prompt/);
});

test('stress doses are audited with magnitude only, bounded', () => {
  const d = createDiagnostics();
  d.noteStressDose('main', 0.5, 'self', 1000);
  d.noteStressDose('main', 0.9, 'host', 2000);
  d.noteStressDose('main', 5, 'self', 3000);
  d.noteStressDose('main', 0.3, 'bogus', 4000);
  const snap = d.forAgent('main');
  assert.equal(snap.stress.doses, 3, 'only valid sources counted; bogus source dropped');
  assert.equal(snap.stress.totalLevel, 2.4, 'level clamped to 1 before summing');
  assert.equal(snap.stress.recent.length, 3);
  assert.equal(snap.stress.recent[0].level, 1, 'newest first, clamped');
  assert.equal(snap.stress.recent[0].source, 'self');
  for (const record of snap.stress.recent) {
    assert.deepEqual(Object.keys(record).sort(), ['at', 'level', 'source'], 'no text field is ever retained');
  }
  // live object cannot be mutated through the snapshot
  snap.stress.recent.push({ at: 0, level: 0, source: 'self' });
  assert.equal(d.forAgent('main').stress.recent.length, 3);
});

test('/psyche diagnostics degrades gracefully without diagnostics deps', async () => {
  const config = resolveConfig({ whitelist: ['main'] });
  const store = new AgentStateStore(memoryBackend());
  const command = createPsycheCommand({ store, getConfig: () => config });
  const text = (await command.handler({ agentId: 'main', args: 'diagnostics' })).text;
  assert.match(text, /unavailable/i);
});
