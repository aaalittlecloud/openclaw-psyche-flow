import test from 'node:test';
import assert from 'node:assert/strict';
import { outputDosesOf, resolveOutputRates, DEFAULT_OUTPUT_RATES } from '../src/output-rates.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { coreConfigFor } from '../src/core/index.ts';
import { step, initialState } from '../src/core/index.ts';

test('core has no host metering vocabulary at all', () => {
  const cfg = coreConfigFor('moderate');
  assert.equal(cfg.sleep.fatigueRates, undefined);
  assert.equal(cfg.friction.rates, undefined);
  assert.equal(cfg.outputRates, undefined);
});

test('outputDosesOf converts host counts into two abstract doses', () => {
  const d = outputDosesOf(
    { textLength: 100, voiceChars: 20, stickerCount: 2, mediaCount: 1 },
    DEFAULT_OUTPUT_RATES,
  );
  assert.ok(Math.abs(d.sleep - (100 * 0.02 + 20 * 0.035 + 2 * 0.01 + 1 * 0.5)) < 1e-9);
  assert.ok(Math.abs(d.friction - (100 * 0.05 + 20 * 0.08 + 2 * 0.02 + 1 * 1)) < 1e-9);
});

test('output rate config resolves into host outputRates', () => {
  const cfg = resolveConfig({
    sleep: { fatigueRates: { voicePerChar: 0.5 } },
    friction: { rates: { textPerChar: 0.1 } },
  });
  assert.equal(cfg.outputRates.sleep.voicePerChar, 0.5);
  assert.equal(cfg.outputRates.friction.textPerChar, 0.1);
  assert.equal(cfg.outputRates.sleep.textPerChar, DEFAULT_OUTPUT_RATES.sleep.textPerChar);
  // The core is untouched by these host fields.
  assert.equal(cfg.core.sleep.tauWake, coreConfigFor('moderate').sleep.tauWake);
});

test('per-agent overrides keep sibling rates', () => {
  const cfg = resolveConfig({});
  const agent = resolveForAgent(cfg, { sleep: { fatigueRates: { voicePerChar: 0.2 } } });
  assert.equal(agent.outputRates.sleep.voicePerChar, 0.2);
  assert.equal(agent.outputRates.sleep.textPerChar, cfg.outputRates.sleep.textPerChar);
  assert.equal(cfg.outputRates.sleep.voicePerChar, DEFAULT_OUTPUT_RATES.sleep.voicePerChar, 'global unchanged');
});

test('core accepts an abstract outputDose without knowing its origin', () => {
  const cfg = coreConfigFor('balanced');
  const s0 = initialState(cfg, 0);
  const out = step(s0, 0, cfg, [{ kind: 'outputDose', sleep: 2, friction: 3 }]);
  assert.ok(out.state.S > s0.S, 'homeostatic dose applied');
  assert.ok(out.state.friction > 0, 'friction dose applied');
  assert.equal(out.applied, 0, 'dose is not an affect impulse');
});
