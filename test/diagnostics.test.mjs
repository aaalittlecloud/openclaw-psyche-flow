import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnostics, MAX_INJECTION_SAMPLES } from '../src/diagnostics.ts';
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
  d.noteInjection('main', 812, 'standard', 2400, 1700000000000);
  const config = resolveConfig({ whitelist: ['main'], hostSignalsEnabled: true });
  const store = new AgentStateStore(memoryBackend());
  const command = createPsycheCommand({ store, getConfig: () => config, diagnostics: d });
  const text = (await command.handler({ agentId: 'main', args: 'diagnostics' })).text;
  assert.match(text, /host signals: on/);
  assert.match(text, /buffered 1 · consumed 1 · deduped 0/);
  assert.match(text, /toolFailure 1/);
  assert.match(text, /standard · 812\/2400 chars/);
  assert.match(text, /never injected into the model prompt/);
});

test('/psyche diagnostics degrades gracefully without diagnostics deps', async () => {
  const config = resolveConfig({ whitelist: ['main'] });
  const store = new AgentStateStore(memoryBackend());
  const command = createPsycheCommand({ store, getConfig: () => config });
  const text = (await command.handler({ agentId: 'main', args: 'diagnostics' })).text;
  assert.match(text, /unavailable/i);
});
