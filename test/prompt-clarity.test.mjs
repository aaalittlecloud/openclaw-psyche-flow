import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { renderInjection } from '../src/injection.ts';
import { createTools } from '../src/tools.ts';
import { AgentStateStore } from '../src/state-store.ts';
import { TOOL_DESCRIPTIONS, BEHAVIOR, MODEL_BRIEF, ENERGY_LINES, LINE_RULES, REAPPRAISAL_LINES, INCLUSIVE_LINES } from '../src/messages.ts';
import { PERSONA_IDS } from '../src/persona.ts';
import { validateConfigPatch } from '../src/config-patch.ts';

const manifest = JSON.parse(readFileSync(
  fileURLToPath(new URL('../openclaw.plugin.json', import.meta.url)), 'utf8',
));

function memoryBackend(initial = new Map()) {
  return {
    data: initial,
    async lookup(key) { return initial.get(key); },
    async register(key, value) { initial.set(key, value); },
    async registerIfAbsent(key, value) {
      if (initial.has(key)) return false;
      initial.set(key, value);
      return true;
    },
  };
}

function fixture(over = {}) {
  const backend = memoryBackend();
  const config = resolveConfig({ timezone: 'UTC', ...over });
  const store = new AgentStateStore(backend);
  const tools = createTools(
    {
      store,
      getConfig: () => config,
      setConfig: () => {},
      setSchedule: () => {},
    },
    { agentId: 'main' },
  );
  return tools.find((t) => t.name === 'psyche_config_query');
}

/* 1. An all-zero Big Five is reported as the balanced reference, not a fault. */
test('config_query labels the balanced all-zero basic persona as valid', async () => {
  const tool = fixture({ whitelist: ['main'], personality: 'balanced' });
  const result = await tool.execute('call-1', {});
  const text = result.content[0].text;
  assert.match(text, /Big Five: O 0\.00/);
  assert.match(text, /balanced reference/i);
  assert.match(text, /not an initialization error/i);
});

/* 2. Whitelist output exposes the inheritance mechanism. */
test('config_query explains host sender inheritance', async () => {
  const tool = fixture({ whitelist: ['main', 'fatblue', 'shoyo_hinata'], trustHostSender: true });
  const result = await tool.execute('call-1', {});
  const text = result.content[0].text;
  assert.match(text, /Plugin whitelist: main, fatblue, shoyo_hinata/);
  assert.match(text, /trustHostSender=on/);
  assert.match(text, /do NOT appear in this list/i);
  assert.match(text, /Age: unset \(optional — no action needed\)/);
});

/* 2b. A persona is a vector, not role-play text in the injected block. */
test('injection never carries persona name or role-play text', () => {
  const cfg = resolveConfig({ whitelist: ['x'], timezone: 'UTC', personality: 'sherlock' });
  const state = defaultAgentState('x', cfg);
  const out = renderInjection(state, cfg, Date.now(), {
    core: {
      ...state.core,
      intensities: {},
      applied: 0,
      ignored: 0,
      coreAffect: { valence: 0, arousal: 0 },
      state: { ...state.core, friction: 0 },
    },
    displaySleepiness: 50,
    regulation: null,
    relation: null,
  });
  assert.equal(cfg.personaLabel, 'Sherlock Holmes', 'label exists in config only');
  assert.doesNotMatch(out, /Sherlock|Holmes/i, 'no persona label in injected text');
  assert.doesNotMatch(out, /\byou are\b/i, 'no role-play instruction');
});

/* 3. Empty schedule is a negative statement, not an activity entity. */
test('injection states no scheduled activity without naming an entity', () => {
  const cfg = resolveConfig({ whitelist: ['x'], timezone: 'UTC' });
  const state = defaultAgentState('x', cfg);
  const out = renderInjection(state, cfg, Date.now(), {
    core: {
      ...state.core,
      intensities: {},
      applied: 0,
      ignored: 0,
      coreAffect: { valence: 0, arousal: 0 },
      state: { ...state.core, friction: 0 },
    },
    displaySleepiness: 50,
    regulation: null,
    relation: null,
  });
  assert.match(out, /no scheduled activity at this time/);
  assert.doesNotMatch(out, /free time now/i);
  assert.doesNotMatch(out, /nothing scheduled for the rest of today/i, 'no second, redundant schedule line');
  assert.match(out, /no strong feeling active/, 'calm is not a misleading label');
});

/* 4. Tool descriptions make normal states and non-calling explicit. */
test('tool descriptions explain normal states and optional regulation', () => {
  assert.match(TOOL_DESCRIPTIONS.configQuery, /normal states — do not treat them as faults/i);
  assert.match(TOOL_DESCRIPTIONS.configSet, /leaving it unset is normal/i);
  assert.match(TOOL_DESCRIPTIONS.configSet, /balanced basic persona is the all-zero reference/i);
  assert.match(TOOL_DESCRIPTIONS.regulation, /not calling it is the correct default/i);
  assert.match(TOOL_DESCRIPTIONS.regulation, /do not call it to make the state change/i);
});

/* 5. Every tier states how to interpret mood/friction/energy, not just field names. */
test('behavior rules explain interpretation and priority at every tier', () => {
  for (const mode of ['lean', 'standard', 'max']) {
    const rule = BEHAVIOR[mode];
    assert.match(rule, /inner state/i, `${mode}: says the block is inner state`);
    assert.match(rule, /tone/i, `${mode}: mood/friction colour tone`);
    assert.match(rule, /never describe or quote|never name, quote/i, `${mode}: do not report them`);
    assert.match(rule, /Energy/i, `${mode}: energy is pace`);
    assert.match(rule, /(follow|govern) Mood|Mood govern/i, `${mode}: conflict resolved explicitly`);
    assert.doesNotMatch(rule, /"calm"/i, `${mode}: does not name a label absent from the mood line`);
  }
});

/* 5b. Energy lines are per-tier brevity cues, with no invented-rest rules. */
test('every tier has ten energy lines; low tiers ask for brevity without sleep rules', () => {
  for (const mode of ['lean', 'standard', 'max']) {
    assert.equal(ENERGY_LINES[mode].length, 10, `${mode}: ten tiers`);
  }
  // The low-energy lines (index 0..4) only ask for a short reply. No tier
  // tells the model it may not sleep, nap, stop, quote or explain.
  for (const mode of ['lean', 'standard', 'max']) {
    for (const line of ENERGY_LINES[mode]) {
      assert.doesNotMatch(line, /never claim|claim you will|doze off|stop replying|quote this line|never explain/i,
        `${mode}: no invented-rest or meta rules`);
    }
  }
  for (const mode of ['standard', 'max']) {
    for (const i of [0, 1]) {
      assert.match(ENERGY_LINES[mode][i], /short|minimal|brief/i,
        `${mode}[${i}]: asks for a short reply`);
    }
  }
  // max is emphatic about brevity but free of sleep/nap language.
  assert.match(ENERGY_LINES.max[0], /minimal|only what is necessary/i);
});

/* 5c. Every readout segment is differentiated across the three tiers. */
test('all model-facing segments escalate lean < standard < max', () => {
  for (const key of ['mood', 'friction', 'relation', 'modality']) {
    assert.equal(LINE_RULES.lean[key], '', `${key}: lean is a bare cue`);
    assert.ok(LINE_RULES.standard[key].length > 0, `${key}: standard has a short rule`);
    assert.ok(LINE_RULES.max[key].length >= LINE_RULES.standard[key].length,
      `${key}: max is at least as explicit as standard`);
    assert.match(LINE_RULES.max[key], /never/i, `${key}: max adds a hard constraint`);
  }
  // max reply-level constraint is explicit and the total rule stays terser than the old paragraph.
  assert.match(BEHAVIOR.max, /keep replies brief/i);
  assert.match(BEHAVIOR.max, /never the topic/i);
});

test('reappraisal and inclusive wording escalate across the three tiers', () => {
  for (const lines of [REAPPRAISAL_LINES, INCLUSIVE_LINES]) {
    assert.ok(lines.lean.length > 0);
    assert.ok(lines.standard.length > lines.lean.length);
    assert.ok(lines.max.length > lines.standard.length);
  }
  assert.match(REAPPRAISAL_LINES.max, /do not dwell/i);
  assert.match(INCLUSIVE_LINES.max, /use inclusive/i);
});

/* 6. psyche_about is a read-only, model-facing explanation of the whole loop. */
test('psyche_about explains the loop and every value that looks wrong but is normal', async () => {
  const cfg = resolveConfig({ whitelist: ['main'], timezone: 'UTC' });
  const backend = memoryBackend();
  const store = new AgentStateStore(backend);
  const tools = createTools(
    { store, getConfig: () => cfg, setConfig: () => {}, setSchedule: () => {} },
    { agentId: 'main' },
  );
  const about = tools.find((t) => t.name === 'psyche_about');
  assert.ok(about, 'psyche_about is registered');
  assert.match(about.description, /read-only|changes nothing/i);

  const before = await store.get('main');
  const result = await about.execute('call-1', {});
  const after = await store.get('main');
  assert.equal(result.details.ok, true);
  assert.deepEqual(after, before, 'read-only: no state written');

  const text = result.content[0].text;
  assert.match(text, /How it works/i, 'causal chain present');
  assert.match(text, /psyche_feel/i, 'tool responsibilities present');
  assert.match(text, /all zeros/i, 'balanced basic persona explained');
  assert.match(text, /Age: unset/i, 'unset age explained');
  assert.match(text, /trustHostSender/i, 'whitelist inheritance explained');
  assert.match(text, /no scheduled activity/i, 'empty schedule explained');
  assert.match(text, /No strong feeling active/i, 'calm label explained');
  assert.match(text, /Hard boundaries/i, 'boundaries present');
});

/* 7. The brief itself is consistent with the current labels. */
test('MODEL_BRIEF names only labels the renderer prints', () => {
  assert.doesNotMatch(MODEL_BRIEF, /"calm"/i);
  assert.doesNotMatch(MODEL_BRIEF, /free time now/i);
  assert.match(MODEL_BRIEF, /nothing you say is read back as emotion/i, 'no text inference stated');
});

/* 8. The full closed id list reaches the model wherever it could set a persona. */
test('every valid persona id is visible to the model, from one source', async () => {
  for (const id of PERSONA_IDS) {
    assert.ok(TOOL_DESCRIPTIONS.configSet.includes(id), `configSet lists ${id}`);
    assert.ok(MODEL_BRIEF.includes(id), `psyche_about lists ${id}`);
  }
  assert.match(TOOL_DESCRIPTIONS.configSet, /exactly ONE lowercase English id/i);
  assert.match(MODEL_BRIEF, /exactly ONE lowercase English id/i);
  assert.match(TOOL_DESCRIPTIONS.configSet, /display labels are not ids/i);

  const tool = fixture({ whitelist: ['main'], timezone: 'UTC' });
  const result = await tool.execute('call-1', {});
  const text = result.content[0].text;
  for (const id of PERSONA_IDS) assert.match(text, new RegExp(`\\b${id}\\b`), `config_query lists ${id}`);
  assert.match(text, /use exactly ONE; display labels are not ids/i);

  const enumIds = manifest.configSchema.properties.personality.oneOf[0].enum;
  assert.deepEqual(enumIds, PERSONA_IDS, 'manifest enum matches the closed id list');
});

/* 9. Invalid persona ids are rejected with the list, so the model can self-correct. */
test('invalid persona ids fail with the full list and no state change', () => {
  const bad = validateConfigPatch({ personality: '福尔摩斯' });
  assert.match(bad.error ?? '', /personality/);
  for (const id of PERSONA_IDS) assert.match(bad.error ?? '', new RegExp(`\\b${id}\\b`));
  assert.match(bad.error ?? '', /lowercase English persona id/i);
});
