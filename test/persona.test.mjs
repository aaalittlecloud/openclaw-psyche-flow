import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePersona, isPersonaInput, personaName,
  BASIC_PERSONAS, BASIC_PERSONA_IDS, BASIC_PERSONA_EVIDENCE,
  CHARACTER_ARCHETYPES, CHARACTER_IDS, CHARACTER_DERIVATION,
  PERSONA_IDS, PERSONA_ID_GROUPS,
} from '../src/persona.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { validateConfigPatch } from '../src/config-patch.ts';
import { coreConfigFor } from '../src/core/index.ts';

const fmt = (p) => ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism']
  .map((k) => p[k]).join(',');

test('basic personas carry visible 🟢/🟡/🔴 evidence and zero unsupported dimensions', () => {
  const dims = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'];
  assert.deepEqual(Object.keys(BASIC_PERSONA_EVIDENCE).sort(), [...BASIC_PERSONA_IDS].sort());
  for (const id of BASIC_PERSONA_IDS) {
    const v = BASIC_PERSONAS[id];
    const e = BASIC_PERSONA_EVIDENCE[id];
    const largest = dims.reduce((best, d) => Math.abs(v[d]) > Math.abs(v[best]) ? d : best, dims[0]);
    assert.equal(largest, e.primary, `${id}: 🟢 primary is the largest dimension`);
    const allowed = [e.primary, ...e.secondary];
    for (const d of dims) {
      if (!allowed.includes(d)) assert.equal(v[d], 0, `${id}.${d} has no literature link → exactly 0`);
    }
    assert.ok(e.note.length > 10, `${id} has a visible rationale`);
  }
});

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

test('character vectors are frozen constants with a derivation record, disjoint from basic ids', () => {
  assert.deepEqual(Object.keys(CHARACTER_DERIVATION).sort(), [...CHARACTER_IDS].sort());
  for (const c of CHARACTER_ARCHETYPES) {
    const r = resolvePersona(c.id);
    assert.equal(r.kind, 'character', `${c.id} is character`);
    assert.equal(r.label, c.label);
    assert.equal(Object.hasOwn(c, 'aliases'), false, `${c.id} has no aliases`);
    assert.equal(fmt(r.vector), fmt(c.vector), `${c.id} returns the frozen vector`);
    const entries = Object.entries(CHARACTER_DERIVATION[c.id]);
    assert.ok(entries.length >= 3, `${c.id} has enough adjectives`);
    for (const [a, w] of entries) {
      assert.ok(BASIC_PERSONAS[a], `${c.id}.${a} is a known basic adjective`);
      assert.ok(Number.isFinite(w) && w >= 1 && w <= 3, `${c.id}.${a} weight in 1..3`);
    }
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

test('frozen vector still matches its offline derivation record', () => {
  const dims = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'];
  for (const c of CHARACTER_ARCHETYPES) {
    const entries = Object.entries(CHARACTER_DERIVATION[c.id]);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    for (const d of dims) {
      const weighted = entries.reduce((s, [a, w]) => s + w * BASIC_PERSONAS[a][d], 0) / total;
      assert.ok(Math.abs(c.vector[d] - weighted) < 1e-3, `${c.id}.${d} frozen value matches derivation`);
    }
  }
});

test('centrality weights actually change the result (not a disguised simple mean)', () => {
  const entries = Object.entries(CHARACTER_DERIVATION.sherlock);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const plainOpenness = entries.reduce((s, [a]) => s + BASIC_PERSONAS[a].openness, 0) / entries.length;
  const weightedOpenness = entries.reduce((s, [a, w]) => s + w * BASIC_PERSONAS[a].openness, 0) / total;
  assert.notEqual(+weightedOpenness.toFixed(4), +plainOpenness.toFixed(4), 'curious weight 3 shifts openness');
  assert.equal(resolvePersona('sherlock').vector.openness, +weightedOpenness.toFixed(4));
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
