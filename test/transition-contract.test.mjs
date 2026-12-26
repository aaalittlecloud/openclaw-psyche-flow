import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialState, coreConfigFor } from '../src/core/index.ts';
import {
  advance,
  activityPlan,
  adapt,
  emptyBridgeRuntime,
  sanitizeBridgeRuntime,
} from '../src/bridge/index.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { templateFromConfig } from '../src/config-store.ts';
import { turnContext } from '../src/turn.ts';
import { defaultAgentState, resetCore } from '../src/state.ts';
import { messagesFor } from '../website/lab/i18n.mjs';
import { verifyTrace, TRACE_FORMAT } from '../src/trace.ts';

const H = 3600000;
const now = Date.UTC(2026, 4, 14, 8);
const config = coreConfigFor('balanced');
const base = {
  now,
  localHour: 8,
  config,
  inputs: [],
  runtime: emptyBridgeRuntime(now),
  core: { ...initialState(config, now), S: 50 },
};

test('scheduled cues respect intensity for phase and display without dosing sleep pressure', () => {
  for (const kind of ['light', 'exercise', 'meal', 'social']) {
    const run = (intensity) =>
      advance({ ...base, plan: activityPlan(kind, intensity), cueKey: kind, cueOnset: true });
    const off = run(0),
      half = run(0.5),
      full = run(1);
    assert.equal(off.runtime.phaseOffset, 0);
    assert.deepEqual(off.runtime.cueAt, {});
    assert.equal(half.runtime.phaseOffset, full.runtime.phaseOffset / 2);
    assert.equal(half.runtime.cueAt[kind], now);
    assert.equal(half.core.S, 50);
    const masking = ({ output }) => output.core.sleepiness - output.displaySleepiness;
    assert.ok(Math.abs(masking(half) - masking(full) / 2) < 1e-10);
  }
});

test('real schedule supplies the cue strength, and old recorded plans still imply full strength', () => {
  const item = {
    id: 'morning', title: 'Light', date: '2026-05-14', start: '08:00', end: '09:00', kind: 'light',
  };
  const cfg = resolveConfig({ timezone: 'UTC' });
  const agent = defaultAgentState('main', cfg);
  const ctx = (intensity) => turnContext({ ...agent, scheduleItems: [{ ...item, intensity }] }, cfg, now);
  assert.equal(ctx(0).cueOnset, false);
  const { plan, cueOnset, cueKey } = ctx(0.25);
  assert.equal(cueOnset, true);
  const current = { ...base, plan, cueOnset, cueKey };
  const expected = advance(current);
  assert.equal(expected.runtime.phaseOffset, -0.125);
  const legacy = structuredClone(current);
  delete legacy.plan.cueIntensity;
  const oldResult = advance({ ...current, plan: activityPlan('light', 1) });
  const [old] = verifyTrace({
    format: TRACE_FORMAT,
    frames: [{ source: 'prompt', input: legacy, expected: oldResult }],
  });
  assert.equal(old.runtime.phaseOffset, -0.5);
});

test('backdated previews cannot double-decay phase, load or support', () => {
  const start = { ...base.runtime, phaseOffset: 1.2, load: 0.4, supportBuffer: 0.8 };
  const tick = (runtime, hour) => adapt([], runtime, { now: now + hour * H, localHour: 8 }).runtime;
  assert.deepEqual(tick(tick(start, -3), 6), tick(start, 6));
  assert.deepEqual(sanitizeBridgeRuntime({}, now), emptyBridgeRuntime(now));
  assert.throws(() => advance({ ...base, now: NaN }), /clock/);
});

test('sleep relief and pressure dynamics agree on the final explicit mode', () => {
  const mode = (mode) => ({ kind: 'sleepState', mode, at: now });
  const run = (...modes) =>
    advance({ ...base, inputs: [...modes.map(mode), { kind: 'dose', sleep: -20, at: now }] });
  assert.equal(run('asleep', 'awake').core.S, run('awake').core.S);
  assert.ok(run('awake').core.S < 50);
  assert.equal(run('awake', 'asleep').core.S, 50);
});

test('template round-trip keeps identity and host rates outside the core', () => {
  const cfg = resolveConfig({
    personality: 'steady',
    sleep: { fatigueRates: { voicePerChar: 0.08 } },
    friction: { rates: { textPerChar: 0.03 } },
  });
  const local = resolveForAgent(cfg, { personality: { name: 'Custom', O: 0, C: 0.3, E: 0.4, A: 0.2, N: 0 } });
  assert.equal(local.personaId, null);
  const restored = resolveConfig(JSON.parse(JSON.stringify(templateFromConfig(local))));
  assert.equal(restored.personaLabel, 'Custom');
  assert.deepEqual(restored.core, local.core);
  assert.deepEqual(restored.outputRates, cfg.outputRates);
  assert.ok(!('rates' in restored.core.friction));
});

test('partial resets use the retained agent profile and its sleep limits', () => {
  const global = resolveConfig({ personality: 'steady', initialSleepiness: 95 });
  const state = defaultAgentState('main', global, now);
  state.overrides = { personality: 'reactive', sleep: { ceiling: 80 } };
  const expected = defaultAgentState('main', resolveForAgent(global, state.overrides), now);
  const after = resetCore(state, global, 'emotions', now);
  assert.deepEqual(after.core.logits, expected.core.logits);
  assert.equal(after.core.S, 95);
  assert.equal(resetCore(state, global, 'sleepiness', now).core.S, 80);
  assert.deepEqual(resetCore(state, global, 'core', now).core, expected.core);
});

test('both Pages locales embed their own labels without a stale version badge', () => {
  const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  for (const lang of ['en', 'zh-CN']) {
    const labels = messagesFor(lang);
    assert.notEqual(labels.trust, labels.learnedTrust);
    for (const [, key] of read('website/lab/app.mjs').matchAll(/\bui\.(\w+)/g)) assert.ok(labels[key], key);
    const html = read('dist/site/' + (lang === 'en' ? 'lab' : 'lab-zh') + '.html');
    assert.ok(!html.includes('{{') && !html.includes('raw.jsonl'));
    assert.ok(html.includes('id="research"') && html.includes("connect-src 'none'"));
    assert.doesNotMatch(html, /(?:<small>\d+\.\d+\.\d+<\/small>|v\d+\.\d+\.\d+)/);
    assert.match(html, /id="plot" role="slider"/);
    const script = html
      .split('<script>')
      .at(-1)
      .replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    assert.ok(script.includes(labels.breach) && script.includes(labels.learnedTrust));
    assert.ok(!script.includes(messagesFor(lang === 'en' ? 'zh-CN' : 'en').breach));
  }
});

test('product pages are standalone and link to the matching lab locale', () => {
  for (const [name,lab,lang,other] of [['index','lab','en','zh'],['zh','lab-zh','zh-CN','index']]) {
    const read = id => readFileSync(new URL('../dist/site/' + id + '.html',import.meta.url),'utf8');
    const home = read(name);
    assert.ok(home.includes('<html lang="' + lang + '">'));
    assert.ok(home.includes('id="language" href="' + other + '.html"'));
    assert.ok(read(lab).includes('<html lang="' + lang + '">'));
    assert.ok(read(lab).includes('id="language" href="' + (lang === 'en' ? 'lab-zh' : 'lab') + '.html"'));
    assert.match(home, /<canvas id="orb"/);
    assert.match(home, /class="moments"/);
    assert.doesNotMatch(home.match(/<nav[\s\S]*?<\/nav>/)[0], /href="#experience"/);
    assert.match(home, /class="trust"/);
    assert.match(home, /class="routine" d="M0 /);
    assert.equal(home.match(/class="voice"/g).length, 6);
    assert.equal(home.match(/class="voice-note">\s*<svg class="voice"[^>]*>[\s\S]*?<\/svg>\s*<p>/g).length, 6);
    assert.equal(home.split('class="glass thread after"')[0].match(/<h4>/g).length, 3);
    for (const [,id] of home.matchAll(/<option value="(\w+)"/g))
      assert.ok(home.includes('class="log" tabindex="0" id="' + id + '"'));
    for (const [,file] of home.matchAll(/src="(chat\/[^"]+)"/g))
      assert.ok(readFileSync(new URL('../dist/site/' + file, import.meta.url)).length > 0);
    assert.doesNotMatch(home, /id="sliders"|playerTemplate|id="plot"/);
    assert.match(read(lab), /id="sliders"/);
    assert.match(home, /href="#capabilities"/);
    assert.match(home, /id="copy"/);
    assert.ok(home.includes('href="' + lab + '.html"'));
    assert.ok(read(lab).includes('href="' + name + '.html"'));
    for (const page of [home,read(lab)]) {
      assert.match(page, /prefers-color-scheme: dark/);
      assert.match(page, /prefers-reduced-motion/);
      assert.match(page, /id="theme"/);
      assert.match(page, /rel="icon" type="image\/svg\+xml" href="cloud.svg"/);
      assert.match(page, /connect-src 'none'/);
      assert.doesNotMatch(page, /<script src=|\{\{|observations\.jsonl|journal\.jsonl|human\.json/);
    }
  }
});

test('published simulation is reproducible and contains a clear endpoint contrast', () => {
  const data = JSON.parse(readFileSync(new URL('../website/lab/simulation-results.json', import.meta.url), 'utf8'));
  assert.equal(data.schema, 1);
  assert.deepEqual(data.profiles, ['balanced']);
  const study = data.conditions.balanced;
  assert.equal(study.repaired.length, 181);
  assert.equal(study.routine.length, 181);
  assert.ok(study.endpointDelta.trust > 0.2);
  assert.ok(Number.isFinite(study.endpointDelta.closeness));
  assert.ok(Number.isFinite(study.endpointDelta.strain));
  JSON.stringify(data, (_, value) => {
    assert.ok(value === null || typeof value === 'string' || Number.isFinite(value) || (value && typeof value === 'object'));
    return value;
  });
});
