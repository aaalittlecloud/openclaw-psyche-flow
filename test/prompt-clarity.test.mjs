import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { renderInjection } from '../src/injection.ts';
import { createTools } from '../src/tools.ts';
import { AgentStateStore } from '../src/state-store.ts';
import { TOOL_DESCRIPTIONS, BEHAVIOR, DATA_GUARDS, ENERGY_LINES, LINE_RULES, REAPPRAISAL_LINES, INCLUSIVE_LINES } from '../src/messages.ts';
import { PERSONA_IDS } from '../src/persona.ts';
import { validateConfigPatch } from '../src/config-patch.ts';

const manifest = JSON.parse(readFileSync(
  fileURLToPath(new URL('../openclaw.plugin.json', import.meta.url)), 'utf8',
));
const SKILL_TEXT = readFileSync(
  fileURLToPath(new URL('../skills/psyche-flow/SKILL.md', import.meta.url)), 'utf8',
).replaceAll('\r\n', '\n');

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
  return tools.find((t) => t.name === 'psyche_config');
}

/* 1. An all-zero Big Five is reported as the balanced reference, not a fault. */
test('psyche_config query labels the balanced all-zero basic persona as valid', async () => {
  const tool = fixture({ whitelist: ['main'], personality: 'balanced' });
  const result = await tool.execute('call-1', { action: 'query' });
  const text = result.content[0].text;
  assert.match(text, /Big Five: O 0\.00/);
  assert.match(text, /balanced reference/i);
  assert.match(text, /not an initialization error/i);
});

/* 2. Whitelist output exposes the inheritance mechanism. */
test('psyche_config query explains host sender inheritance', async () => {
  const tool = fixture({ whitelist: ['main', 'fatblue', 'shoyo_hinata'], trustHostSender: true });
  const result = await tool.execute('call-1', { action: 'query' });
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
  const cfg = resolveConfig({ whitelist: ['x'], timezone: 'UTC', scheduleItems: [] });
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

/* 4. Tool descriptions are terse call contracts; mechanism detail lives in the skill. */
test('tool descriptions stay terse and defer mechanism detail to the skill', () => {
  assert.match(TOOL_DESCRIPTIONS.configSet, /look odd but are normal/i);
  assert.match(TOOL_DESCRIPTIONS.configSet, /leaving age unset is normal/i);
  assert.doesNotMatch(TOOL_DESCRIPTIONS.configSet, /sex/i, 'no sex prior in the tool surface');
  assert.match(TOOL_DESCRIPTIONS.configSet, /see the psyche-flow skill/i);
  assert.match(TOOL_DESCRIPTIONS.report, /kind=regulation:.*Skip unless actively regulating/i);
  for (const gone of ['psyche_feel', 'psyche_stress', 'psyche_relation', 'psyche_regulation']) {
    assert.doesNotMatch(JSON.stringify(TOOL_DESCRIPTIONS), new RegExp(gone), `no stale tool ${gone}`);
  }
  const total = Object.values(TOOL_DESCRIPTIONS).reduce((n, v) => n + v.length, 0);
  assert.ok(total < 2600, `descriptions stay compact (got ${total})`);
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
  assert.match(BEHAVIOR.max, /preserve necessary detail/i);
  assert.doesNotMatch(BEHAVIOR.max, /keep replies brief/i, 'pace belongs to current energy');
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

/* 5d. Reappraisal must not contradict the never-voice rule with "describe feelings". */
test('reappraisal wording never tells the model to describe or voice inner state', () => {
  for (const mode of ['lean', 'standard', 'max']) {
    assert.doesNotMatch(REAPPRAISAL_LINES[mode], /describe (feelings?|it)|say (it|you)/i,
      `${mode}: no instruction to speak the feeling`);
  }
  for (const mode of ['lean', 'standard', 'max']) {
    assert.match(DATA_GUARDS[mode], /private signals|tone signals only|never lines to say|never to speak/i,
      `${mode}: readouts are marked as non-spoken signals`);
  }
});

/* 5e. Disclosure ban escalates: lean bare, standard brief, max full contract. */
test('no-disclosure contract escalates across lean, standard and max', () => {
  assert.doesNotMatch(BEHAVIOR.lean, /never volunteer|first-person|asks how you're doing/i,
    'lean: no disclosure contract');
  assert.match(BEHAVIOR.standard, /never volunteer|never speak a readout/i,
    'standard: brief ban');
  assert.doesNotMatch(BEHAVIOR.standard, /first-person|asks how you're doing/i,
    'standard: no full contract');
  assert.match(BEHAVIOR.max, /never volunteer|never mention/i, 'max: full ban');
  assert.match(BEHAVIOR.max, /first-person|I feel sad/i, 'max: names the forbidden speech form');
  assert.match(BEHAVIOR.max, /asks how you're doing/i, 'max: keeps a natural reply when asked directly');
  assert.ok(BEHAVIOR.lean.length < BEHAVIOR.standard.length
    && BEHAVIOR.standard.length < BEHAVIOR.max.length, 'ban detail escalates lean < standard < max');
});

/* 6. The bundled skill is the read-only, model-facing explanation of the whole loop. */
test('bundled skill explains the loop and every value that looks wrong but is normal', () => {
  assert.match(SKILL_TEXT, /^---\nname: psyche-flow\n/m, 'valid skill name');
  const description = SKILL_TEXT.match(/^description: "(.*)"$/m)?.[1] ?? '';
  assert.ok(description.length > 0 && description.length <= 160, 'bounded description');
  assert.match(SKILL_TEXT, /user-invocable: false/, 'no user slash command');
  assert.match(SKILL_TEXT, /How it works/i, 'causal chain present');
  assert.match(SKILL_TEXT, /psyche_report/i, 'tool responsibilities present');
  for (const gone of ['psyche_feel', 'psyche_stress', 'psyche_relation', 'psyche_regulation']) {
    assert.doesNotMatch(SKILL_TEXT, new RegExp(gone), `no stale tool ${gone}`);
  }
  assert.match(SKILL_TEXT, /all zeros/i, 'balanced basic persona explained');
  assert.match(SKILL_TEXT, /Age: unset/i, 'unset age explained');
  assert.match(SKILL_TEXT, /trustHostSender/i, 'whitelist inheritance explained');
  assert.match(SKILL_TEXT, /no scheduled activity/i, 'empty schedule explained');
  assert.match(SKILL_TEXT, /No strong feeling active/i, 'calm label explained');
  assert.match(SKILL_TEXT, /Hard boundaries/i, 'boundaries present');
  assert.match(SKILL_TEXT, /Batch independent state updates in one reply/i,
    'parallel tool batching is documented');
  assert.match(SKILL_TEXT, /same reply|same per-agent lock/i, 'batching rationale present');
  assert.doesNotMatch(SKILL_TEXT, /psyche_about/i, 'no stale tool reference');
});

/* 7. The skill text is consistent with the current labels. */
test('bundled skill names only labels the renderer prints', () => {
  assert.doesNotMatch(SKILL_TEXT, /"calm"/i);
  assert.doesNotMatch(SKILL_TEXT, /free time now/i);
  assert.match(SKILL_TEXT, /nothing you say is read back as emotion/i, 'no text inference stated');
});

/* 8. The closed id list is resident in the skill, not duplicated in tool descriptions. */
test('every valid persona id is visible in the skill, query result and validation error', async () => {
  for (const id of PERSONA_IDS) assert.ok(SKILL_TEXT.includes(id), `bundled skill lists ${id}`);
  assert.match(SKILL_TEXT, /exactly ONE lowercase English id/i);
  assert.match(TOOL_DESCRIPTIONS.configSet, /see the psyche-flow skill/i);
  assert.doesNotMatch(TOOL_DESCRIPTIONS.configSet, /moderate, balanced, resilient/i,
    'the 565-char id list is not duplicated in the always-resident tool description');

  const tool = fixture({ whitelist: ['main'], timezone: 'UTC' });
  const result = await tool.execute('call-1', { action: 'query' });
  const text = result.content[0].text;
  for (const id of PERSONA_IDS) assert.match(text, new RegExp(`\\b${id}\\b`), `psyche_config query lists ${id}`);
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
