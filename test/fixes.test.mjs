import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig } from '../src/config.ts';
import { coreConfigFor, personalityOf } from '../src/core/index.ts';
import { gateRelations, INITIAL_CLOSENESS } from '../src/bridge/relation.ts';
import { authorizeInjection, authorizeTool } from '../src/whitelist.ts';
import { renderInjection } from '../src/injection.ts';
import { defaultAgentState } from '../src/state.ts';

/* 1. Big Five default is a nonzero, initialized-looking basic persona. */
test('default personality is nonzero moderate; balanced remains explicit zero', () => {
  const cfg = resolveConfig({});
  const p = cfg.core.personality;
  for (const k of ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism']) {
    assert.notEqual(p[k], 0, `${k} must not be zero by default`);
    assert.ok(p[k] >= -1 && p[k] <= 1);
  }
  assert.equal(personalityOf('balanced').openness, 0, 'balanced is the neutral zero');
  assert.equal(coreConfigFor('moderate').personality.extraversion, 0.15);
});

/* 3. Voice fatigue and friction have distinct, higher host-side weights. */
test('voice output metering has independent fatigue/friction coefficients', () => {
  const cfg = resolveConfig({});
  assert.equal(cfg.core.sleep.fatigueRates, undefined, 'core holds no metering rates');
  assert.equal(cfg.core.friction.rates, undefined);
  assert.ok(cfg.outputRates.sleep.voicePerChar > cfg.outputRates.sleep.textPerChar, 'voice fatigue higher');
  assert.ok(cfg.outputRates.friction.voicePerChar > cfg.outputRates.friction.textPerChar, 'voice friction higher');
  // Rate config resolves into host outputRates, never into the core.
  const merged = resolveConfig({ sleep: { fatigueRates: { voicePerChar: 0.5 } } });
  assert.equal(merged.outputRates.sleep.voicePerChar, 0.5, 'voice weight independently configurable');
  assert.equal(merged.outputRates.sleep.textPerChar, cfg.outputRates.sleep.textPerChar, 'text weight preserved');
});

/* 2. Relation events on an undeclared partner are effective immediately. */
test('first relation event creates a partner with nonzero baseline closeness', () => {
  const out = gateRelations(
    [{ op: 'event', partnerId: 'alice', eventType: 'support', intensity: 1 }],
    {}, null, 1000,
  );
  const p = out.relations.alice;
  assert.ok(p, 'partner auto-created');
  assert.ok(p.closeness >= INITIAL_CLOSENESS, 'closeness is nonzero');
  assert.ok(out.negativeKeep < 1, 'support actually buffers this turn');
  assert.equal(out.activePartnerId, 'alice');
});

/* 5. Displayed time is the real current minute, not a rounded bucket. */
test('injection shows the actual time without a rounding lag', () => {
  const cfg = resolveConfig({ whitelist: ['main'], timezone: 'UTC' });
  const st = defaultAgentState('main', cfg);
  // 15:08:30 UTC
  const now = Date.UTC(2026, 11, 19, 15, 8, 30);
  const text = renderInjection(st, cfg, now, {
    core: {
      ...st.core, intensities: {}, applied: 0, ignored: 0,
      coreAffect: { valence: 0, arousal: 0 },
      state: { ...st.core, friction: 0 },
    },
    displaySleepiness: 20,
    regulation: null,
    relation: null,
  });
  assert.match(text, /15:08/, 'displayed time is 15:08, not 15:05');
  assert.doesNotMatch(text, /15:05/);
});

/* 6. Whitelist inherits a host-validated external_user sender. */
test('host-validated sender is admitted without duplicate plugin whitelist entry', () => {
  const cfg = resolveConfig({ whitelist: ['main'], trustHostSender: true });
  const ctx = {
    agentId: 'assistant',
    senderId: 'shoyo_hinata',
    inputProvenance: { kind: 'external_user' },
  };
  assert.equal(authorizeInjection(ctx, cfg).allowed, true);
  assert.equal(authorizeTool(ctx, cfg).allowed, true);
  // Missing sender / internal provenance stays fail-closed.
  assert.equal(authorizeInjection({ agentId: 'assistant' }, cfg).allowed, false);
  assert.equal(authorizeInjection({ ...ctx, inputProvenance: { kind: 'internal' } }, cfg).allowed, false);
  // Explicit opt-out restores the strict whitelist.
  const strict = resolveConfig({ whitelist: ['main'], trustHostSender: false });
  assert.equal(authorizeInjection(ctx, strict).allowed, false);
});
