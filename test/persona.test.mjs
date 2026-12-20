import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePersona, isPersonaInput, personaName,
  BASIC_PERSONAS, BASIC_PERSONA_IDS, CHARACTER_ARCHETYPES, CHARACTER_IDS,
  PERSONA_IDS, PERSONA_ID_GROUPS,
} from '../src/persona.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { validateConfigPatch } from '../src/config-patch.ts';
import { coreConfigFor } from '../src/core/index.ts';

const fmt = (p) => ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism']
  .map((k) => p[k]).join(',');

test('basic personas resolve to finite Big-Five vectors with adjective label', () => {
  for (const id of BASIC_PERSONA_IDS) {
    const r = resolvePersona(id);
    assert.equal(r.kind, 'basic', `${id} is basic`);
    assert.equal(r.label, id);
    for (const k of ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism']) {
      assert.ok(Number.isFinite(r.vector[k]) && r.vector[k] >= -1 && r.vector[k] <= 1, `${id}.${k} bounded`);
    }
  }
});

test('preset characters are adjective means, labeled, and disjoint from basic ids', () => {
  for (const c of CHARACTER_ARCHETYPES) {
    const r = resolvePersona(c.id);
    assert.equal(r.kind, 'character', `${c.id} is character`);
    assert.equal(r.label, c.label);
    assert.equal(Object.hasOwn(c, 'aliases'), false, `${c.id} has no aliases`);
  }
  for (const id of CHARACTER_IDS) {
    assert.ok(!BASIC_PERSONA_IDS.includes(id), `${id} not colliding with basic ids`);
  }
});

test('each persona has exactly ONE lowercase English id; display names are not ids', () => {
  assert.equal(PERSONA_IDS.length, new Set(PERSONA_IDS).size, 'ids are unique');
  assert.deepEqual(
    [...PERSONA_ID_GROUPS.profile, ...PERSONA_ID_GROUPS.basic, ...PERSONA_ID_GROUPS.character],
    PERSONA_IDS,
    'groups cover the full closed list once',
  );
  for (const id of PERSONA_IDS) {
    assert.match(id, /^[a-z][a-z0-9_]*$/, `${id} is a lowercase English id`);
    assert.ok(resolvePersona(id), `${id} resolves`);
    assert.equal(isPersonaInput(id), true, `${id} accepted`);
  }
  const rejected = ['福尔摩斯', '蜘蛛侠', 'sherlock holmes', 'Sherlock', 'SHERLOCK', 'shoyo_hinata', 'sherlock,calm', ''];
  for (const bad of rejected) {
    assert.equal(resolvePersona(bad), null, `${JSON.stringify(bad)} is not an id`);
    assert.equal(isPersonaInput(bad), false, `${JSON.stringify(bad)} rejected by validation`);
  }
});

test('classic literature characters are registered and data is the Star Trek android', () => {
  const classics = ['baoyu', 'baochai', 'xifeng', 'elizabeth', 'darcy', 'valjean', 'javert'];
  for (const id of classics) {
    assert.ok(CHARACTER_IDS.includes(id), `${id} registered`);
    assert.equal(resolvePersona(id).kind, 'character');
  }
  assert.equal(resolvePersona('data').label, 'Data (Star Trek android)');
  assert.equal(resolvePersona('sherlock').label, '福尔摩斯 (Sherlock Holmes)');
});

test('character vector is the mean of its adjectives (transparent approximation)', () => {
  const c = CHARACTER_ARCHETYPES.find((x) => x.id === 'wukong');
  const r = resolvePersona('wukong');
  const dims = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'];
  for (const d of dims) {
    const mean = c.adjectives.reduce((s, a) => s + BASIC_PERSONAS[a][d], 0) / c.adjectives.length;
    assert.ok(Math.abs(r.vector[d] - mean) < 1e-3, `${d} equals adjective mean`);
  }
});

test('custom named character reports its own numbers; name never changes the vector', () => {
  const a = resolvePersona({ name: 'X', O: 0.5, C: 0.4, E: 0.3, A: 0.2, N: 0.1 });
  const b = resolvePersona({ name: 'Y', O: 0.5, C: 0.4, E: 0.3, A: 0.2, N: 0.1 });
  assert.equal(a.kind, 'character');
  assert.equal(a.label, 'X');
  assert.equal(fmt(a.vector), fmt(b.vector), 'name is display-only, not scientific input');
});

test('exactly one persona is active; a new one replaces the old', () => {
  const calm = resolveConfig({ personality: 'calm' });
  assert.equal(calm.personaLabel, 'calm');
  assert.equal(fmt(calm.core.personality), fmt(BASIC_PERSONAS.calm));

  const replaced = resolveForAgent(calm, { personality: 'sherlock' });
  assert.equal(replaced.personaLabel, resolvePersona('sherlock').label);
  assert.notEqual(fmt(replaced.core.personality), fmt(calm.core.personality), 'new persona replaced the old');
  assert.equal(fmt(calm.core.personality), fmt(BASIC_PERSONAS.calm), 'source config untouched');
});

test('core is unchanged: it only ever sees a Big-Five vector', () => {
  for (const id of ['calm', 'sherlock', 'wukong']) {
    const viaCore = fmt(coreConfigFor(resolvePersona(id).vector).personality);
    const viaHost = fmt(resolveConfig({ personality: id }).core.personality);
    assert.equal(viaHost, viaCore, `${id}: host resolved vector equals core from that vector`);
  }
});

test('patch validation accepts all persona forms, rejects incomplete vectors', () => {
  for (const p of ['optimistic', 'calm', 'sherlock', { name: '自定义', O: 0.1, C: 0.2, E: 0.3, A: 0.4, N: 0.5 }]) {
    assert.equal(validateConfigPatch({ personality: p }).error, undefined, `${JSON.stringify(p).slice(0, 30)} accepted`);
  }
  assert.match(validateConfigPatch({ personality: { O: 0.1, C: 0.2 } }).error ?? '', /missing:/);
  assert.match(validateConfigPatch({ personality: 'not-a-persona' }).error ?? '', /personality/);
  assert.equal(isPersonaInput('not-a-persona'), false);
});

test('personaName sanitizes display labels', () => {
  assert.equal(personaName('  福尔摩斯  '), '福尔摩斯');
  assert.equal(personaName(''), null);
  assert.equal(personaName('x'.repeat(81)), null);
  assert.equal(personaName(42), null);
});
