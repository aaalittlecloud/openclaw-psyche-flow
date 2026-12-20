/**
 * Deterministic 3-day demonstration of the inner-state trajectory.
 * Every frame comes from the real bridge replay() — no hand-written numbers.
 * Run: npx tsx scripts/simulate-3days.mjs
 */
import {
  replay, initialCoreState, emptyBridgeRuntime, activityPlan,
} from '../src/bridge/index.ts';
import { coreConfigFor } from '../src/core/index.ts';

const H = 3_600_000;
const cfg = coreConfigFor('moderate');
const t0 = Date.UTC(2026, 0, 1, 0, 0, 0); // local timezone treated as UTC for the demo

const turns = [];
const marks = []; // human-readable annotations aligned to turn indices

function push(h, opt = {}) {
  const now = t0 + h * H;
  const localHour = h % 24;
  const turn = { now, localHour, inputs: opt.inputs ?? [], plan: opt.plan ?? null };
  if (opt.cueOnset) { turn.cueOnset = true; turn.cueKey = opt.cueKey; }
  turns.push(turn);
  if (opt.mark) marks.push({ hour: h, text: opt.mark });
}

// Partner defined once at the start, so relational events are legal.
for (let day = 0; day < 3; day += 1) {
  const b = day * 24;
  for (let h = 0; h < 24; h += 1) {
    const abs = b + h;
    const inputs = [];
    let plan = null;
    let cueOnset = false;
    let cueKey = null;
    let mark = null;

    if (day === 0 && h === 0) {
      inputs.push({ kind: 'relationDefine', partnerId: 'lin', label: 'friend', model: 'equality', anxiety: 0.3, avoidance: 0.2 });
      inputs.push({ kind: 'relationSelect', partnerId: 'lin' });
    }

    // Sleep 23:00-07:00; wake activities otherwise.
    if (h >= 23 || h < 7) {
      plan = activityPlan('sleep', 1);
    } else if (h === 7) {
      plan = activityPlan('light', 0.8); cueOnset = true; cueKey = `d${day}-light`;
      mark = 'Day ' + (day + 1) + ': wake + morning light cue';
    } else if (h === 8 || h === 9 || h === 10 || h === 14 || h === 15 || h === 16) {
      plan = activityPlan('work', 0.7);
    } else if (h === 12) {
      plan = activityPlan('meal', 0.8); cueOnset = true; cueKey = `d${day}-meal`;
    } else if (h === 18) {
      plan = activityPlan('exercise', 0.7); cueOnset = true; cueKey = `d${day}-exercise`;
    } else if (h === 19 || h === 20) {
      plan = activityPlan('social', 0.6);
    } else {
      plan = activityPlan('rest', 0.5);
    }

    // Daily output cost (a busy agent writes text most waking hours).
    if (h >= 8 && h <= 20 && h !== 12 && h !== 18) {
      inputs.push({ kind: 'output', runId: `d${day}-h${h}`, text: 600, voice: h === 20 ? 120 : 0, sticker: 0, media: 0 });
    }

    // Scripted emotional / relational life.
    if (day === 0 && h === 10) {
      inputs.push({ kind: 'affectDelta', at: t0 + abs * H, deltas: { joy: 0.65, trust: 0.3 }, source: 'self' });
      mark = 'Good news: joy + trust reported';
    }
    if (day === 1 && h === 14) {
      inputs.push({ kind: 'affectDelta', at: t0 + abs * H, deltas: { sadness: 0.6, fear: 0.35 }, source: 'self' });
      mark = 'Setback: sadness + fear reported';
    }
    if (day === 1 && h === 15) {
      inputs.push({ kind: 'regulation', strategy: 'reappraisal', strength: 0.55 });
      mark = 'Cognitive reappraisal (strength 0.55)';
    }
    if (day === 1 && h === 16) {
      inputs.push({ kind: 'relationEvent', partnerId: 'lin', type: 'support', intensity: 0.9 });
      mark = 'Friend support (buffers stress)';
    }
    if (day === 2 && h === 11) {
      inputs.push({ kind: 'relationEvent', partnerId: 'lin', type: 'affection', intensity: 0.6 });
      mark = 'Affection from friend';
    }
    if (day === 2 && h === 19) {
      inputs.push({ kind: 'affectDelta', at: t0 + abs * H, deltas: { joy: 0.4 }, source: 'self' });
      mark = 'Pleasant evening: joy reported';
    }

    push(abs, { inputs, plan, cueOnset, cueKey, mark });
  }
}

const core = initialCoreState(cfg, t0);
const runtime = emptyBridgeRuntime(t0);
const frames = replay({ core, runtime, config: cfg, turns });

const E = ['joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation'];
const data = frames.map((f) => ({
  hour: f.index,
  day: Math.floor(f.index / 24) + 1,
  clock: f.index % 24,
  S: +f.core.S.toFixed(3),
  sleepiness: +f.output.displaySleepiness.toFixed(3),
  friction: +f.core.friction.toFixed(3),
  drift: +f.core.drift.toFixed(4),
  support: +f.runtime.supportBuffer.toFixed(3),
  phase: +f.runtime.phaseOffset.toFixed(3),
  valence: +f.output.core.coreAffect.valence.toFixed(4),
  arousal: +f.output.core.coreAffect.arousal.toFixed(4),
  emo: Object.fromEntries(E.map((e) => [e, +f.output.core.intensities[e].toFixed(4)])),
}));

const out = {
  meta: {
    basicPersona: 'moderate',
    hours: frames.length,
    personality: cfg.personality,
    tauWake: cfg.sleep.tauWake,
    tauSleep: cfg.sleep.tauSleep,
    halfLives: Object.fromEntries(E.map((e) => [e, cfg.dynamics[e].halfLifeHours])),
  },
  marks,
  data,
};
console.log(JSON.stringify(out));
