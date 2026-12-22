// A scripted 24 h day. Same clock and events for each profile.
import { initialState, coreConfigFor } from '../src/core/index.ts';
import { emptyBridgeRuntime, advance, activityPlan } from '../src/bridge/index.ts';
import { TRACE_FORMAT } from '../src/trace.ts';

export function demo(profile = 'balanced') {
  const start = Date.UTC(2026, 0, 1, 7);
  const config = coreConfigFor(profile);
  let core = { ...initialState(config, start), S: 14 };
  let runtime = emptyBridgeRuntime(start);
  const frames = [];
  const partnerId = 'P01';
  const social = (type, intensity = 1) => ({ kind: 'relationEvent', partnerId, type, intensity });
  for (let i = 0; i <= 48; i++) {
    const now = start + i * 1_800_000;
    const localHour = (7 + i / 2) % 24;
    const affect = (deltas, source = 'self') => ({ kind: 'affectDelta', at: now, deltas, source });
    const events = {
      0: [{ kind: 'relationDefine', partnerId, model: 'communal', anxiety: 0.45, avoidance: 0.15 }],
      2: [affect({ anticipation: 0.45, joy: 0.22 })],
      5: [social('disclosure')],
      7: [affect({ surprise: 0.6, joy: 0.45 }, 'cron'), affect({ anticipation: 0.03 }, 'host')],
      9: [{ kind: 'output', runId: '', text: 380, voice: 0, sticker: 1, media: 0 }],
      12: [social('conflict', 0.9)],
      13: [{ kind: 'stressDose', at: now, level: 0.72, source: 'self' }],
      14: [affect({ anger: 0.54, sadness: 0.36 })],
      15: [affect({ sadness: 0.3, anger: 0.26 })],
      17: [{ kind: 'regulation', strategy: 'reappraisal', strength: 0.65 }],
      19: [social('support')],
      20: [affect({ sadness: -0.42, fear: -0.25 })],
      22: [affect({ anticipation: 0.24 }, 'host')],
      23: [{ kind: 'output', runId: '', text: 280, voice: 144, sticker: 0, media: 0 }],
      25: [social('disclosure')],
      26: [social('affection')],
      27: [affect({ trust: 0.48, joy: 0.52 })],
      30: [affect({ joy: -0.12, anticipation: -0.12 })],
      47: [affect({ anticipation: 0.25 }, 'cron')],
    };
    const inputs = events[i] ?? [];
    const slot = i === 0 || i === 48 ? 'light' : i >= 32 ? 'sleep' : i >= 28 ? 'rest' : 'work';
    const input = {
      core,
      runtime,
      config,
      now,
      localHour,
      inputs,
      plan: activityPlan(slot, 1),
      cueOnset: slot === 'light',
      cueKey: slot === 'light' ? 'C01' : null,
      loadEnabled: true,
    };
    const first = inputs[0];
    const source =
      first?.kind === 'output'
        ? 'output'
        : !first || ['host', 'cron'].includes(first.source)
          ? 'prompt'
          : 'report';
    const expected = advance(input);
    frames.push({ source, input, expected });
    ({ core, runtime } = expected);
  }
  return { format: TRACE_FORMAT, frames };
}
