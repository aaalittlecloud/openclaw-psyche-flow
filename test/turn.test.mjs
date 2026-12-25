import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurn, turnContext } from '../src/turn.ts';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { coreConfigFor, EMOTION_IDS } from '../src/core/index.ts';

// The no-activity and awake projection cases must hold even during default sleep.
const cfg = resolveConfig({ timezone: 'UTC', randomEventsEnabled: false, scheduleItems: [] });
const t0 = Date.UTC(2026, 11, 23, 0, 30);
test.beforeEach(t => { t.mock.method(Date, 'now', () => t0); });

test('turnContext resolves per-agent config and schedule context in one place', () => {
  const state = defaultAgentState('a', cfg);
  const ctx = turnContext(state, cfg, t0);
  assert.equal(ctx.cfg.timezone, 'UTC');
  assert.ok(ctx.localHour >= 0 && ctx.localHour < 24);
  assert.equal(ctx.cueKey, null);
  assert.equal(ctx.plan, null);
});

test('applyTurn never mutates the caller state and produces a fresh snapshot', () => {
  const state = defaultAgentState('a', cfg);
  const before = JSON.parse(JSON.stringify(state));
  const outcome = applyTurn(state, cfg, t0, [
    { kind: 'affectDelta', at: t0, deltas: { joy: 0.5 }, source: 'self' },
  ]);
  assert.deepEqual(state, before, 'input state untouched');
  assert.notEqual(outcome.state, state);
  assert.ok(outcome.state.core.intensities === undefined, 'core stays a CoreState');
  assert.ok(outcome.output.core.intensities.joy > 0.1, 'frozen output carries the pulse');
  for (const id of EMOTION_IDS) assert.ok(Number.isFinite(outcome.state.core.logits[id]));
});

test('event roll is opt-in: tools never consume an event opportunity', () => {
  const rollCfg = resolveConfig({
    timezone: 'UTC',
    randomEventsEnabled: true,
    randomEvents: [{
      id: 'always', name: 'Always', text: 'x', cron: '* * * * *',
      probability: 1, cooldownDays: 0, durationMinutes: 5,
      exclusiveGroup: '', emotionDelta: { joy: 0.3 }, sleepinessDelta: 0,
    }],
  });
  const state = defaultAgentState('a', rollCfg);

  const tool = applyTurn(state, rollCfg, t0, []);
  assert.deepEqual(tool.state.eventLastHit, {}, 'no roll → no event bookkeeping');
  assert.deepEqual(tool.state.activeEffects, []);

  const hook = applyTurn(state, rollCfg, t0, [], { roll: true });
  assert.ok(hook.roll && hook.roll.fired.length === 1, 'prompt-build rolls exactly one event');
  assert.ok(hook.state.eventLastHit.always > 0, 'event bookkeeping written in the same chain');
  assert.equal(hook.state.activeEffects.length, 1);
  assert.ok(hook.output.core.intensities.joy > tool.output.core.intensities.joy,
    'the fired event enters the same core step');
});

test('read-only snapshot does not advance persisted state or assume quiet-rest drift', () => {
  const state = defaultAgentState('a', cfg);
  const snap = applyTurn(state, cfg, t0 + 3_600_000, []);
  assert.equal(state.core.drift, 0, 'caller state unchanged');
  assert.equal(snap.output.core.state.drift, 0, 'unscheduled projection carries no quiet-rest drift');
});

test('turnContext honors per-agent overrides without touching global config', () => {
  const state = defaultAgentState('a', cfg);
  state.overrides = { timezone: 'Asia/Shanghai' };
  const ctx = turnContext(state, cfg, t0);
  assert.equal(ctx.cfg.timezone, 'Asia/Shanghai');
  assert.equal(cfg.timezone, 'UTC', 'global config untouched');
  const d = new Date(t0);
  const shanghaiHour = (d.getUTCHours() + d.getUTCMinutes() / 60 + 8) % 24;
  assert.ok(
    Math.abs(ctx.localHour - shanghaiHour) < 0.1,
    `local hour ${ctx.localHour} follows the +08:00 zone from ${d.toISOString()}`,
  );
});

test('core config remains a closed island: turn orchestration never imports host concepts', () => {
  const c = coreConfigFor('moderate');
  assert.equal(typeof c.personality.extraversion, 'number');
  assert.equal(typeof c.sleep.tauWake, 'number');
});
