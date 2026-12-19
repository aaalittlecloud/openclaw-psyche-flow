import test from 'node:test';
import assert from 'node:assert/strict';
import {
  replay, advance, emptyBridgeRuntime, initialCoreState, activityPlan,
} from '../src/bridge/index.ts';
import { coreConfigFor } from '../src/core/index.ts';

const cfg = coreConfigFor('moderate');
const H = 3_600_000;
const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);

const turns = [
  { now: t0, localHour: 12, inputs: [{ kind: 'affectDelta', at: t0, deltas: { joy: 0.6 }, source: 'self' }] },
  { now: t0 + 2 * H, localHour: 14 },
  { now: t0 + 4 * H, localHour: 16, inputs: [{ kind: 'regulation', strategy: 'reappraisal', strength: 0.5 }] },
  { now: t0 + 8 * H, localHour: 20, plan: activityPlan('sleep', 1) },
  { now: t0 + 14 * H, localHour: 2, plan: activityPlan('sleep', 1) },
];

test('replay is deterministic and never mutates its seed state', () => {
  const core = initialCoreState(cfg, t0);
  const runtime = emptyBridgeRuntime();
  const seedCore = JSON.parse(JSON.stringify(core));
  const seedRuntime = JSON.parse(JSON.stringify(runtime));
  const turnsCopy = JSON.parse(JSON.stringify(turns));

  const a = replay({ core, runtime, config: cfg, turns });
  const b = replay({ core, runtime, config: cfg, turns });
  assert.deepEqual(a, b, 'same inputs produce the same trajectory');
  assert.deepEqual(core, seedCore, 'seed core untouched');
  assert.deepEqual(runtime, seedRuntime, 'seed runtime untouched');
  assert.deepEqual(turns, turnsCopy, 'turn inputs untouched');
  assert.equal(a.length, turns.length);
  assert.ok(Object.isFrozen(a[0]), 'frames are frozen');
});

test('replay matches stepping advance() turn by turn', () => {
  const core = initialCoreState(cfg, t0);
  const runtime = emptyBridgeRuntime();
  const frames = replay({ core, runtime, config: cfg, turns });
  let c = core;
  let r = runtime;
  for (let i = 0; i < turns.length; i += 1) {
    const t = turns[i];
    const next = advance({
      core: c, runtime: r, config: cfg,
      inputs: t.inputs ?? [], now: t.now, localHour: t.localHour,
      plan: t.plan ?? null, cueOnset: t.cueOnset === true, cueKey: t.cueKey ?? null,
    });
    c = next.core;
    r = next.runtime;
    assert.deepEqual(frames[i].core, c, `core frame ${i}`);
    assert.deepEqual(frames[i].runtime, r, `runtime frame ${i}`);
    assert.deepEqual(frames[i].output, next.output, `output frame ${i}`);
  }
});

test('replay exposes monotone laws: S falls asleep, joy relaxes after its pulse', () => {
  const frames = replay({
    core: initialCoreState(cfg, t0), runtime: emptyBridgeRuntime(), config: cfg, turns,
  });
  assert.ok(frames[1].core.S > frames[0].core.S, 'S rises while awake');
  assert.ok(frames[3].core.S < frames[2].core.S, 'S falls during the sleep slot');
  assert.ok(frames[4].core.S < frames[3].core.S, 'continued sleep keeps S falling');
  assert.ok(frames[1].output.core.intensities.joy < frames[0].output.core.intensities.joy,
    'an unpulsed joy decays toward baseline');
  for (const f of frames) {
    assert.ok(f.core.S >= cfg.sleep.floor && f.core.S <= cfg.sleep.ceiling, 'S stays bounded');
    assert.ok(f.core.drift >= -1 && f.core.drift <= 0, 'drift stays bounded');
    assert.ok(f.core.friction >= 0 && f.core.friction <= 100, 'friction stays bounded');
  }
});

test('replay of an empty sequence returns no frames', () => {
  assert.deepEqual(replay({
    core: initialCoreState(cfg, t0), runtime: emptyBridgeRuntime(), config: cfg, turns: [],
  }), []);
});
