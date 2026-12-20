import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSONAS, PERSONA_IDS, resolvePersona, isPersonaInput, personaName,
} from '../src/persona.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { validateConfigPatch } from '../src/config-patch.ts';
import { coreConfigFor } from '../src/core/index.ts';

const DIMS = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'];
const fmt = (p) => DIMS.map((k) => p[k]).join(',');

test('every persona is a direct hardcoded entry in the one table', () => {
  assert.equal(PERSONA_IDS.length, Object.keys(PERSONAS).length);
  assert.equal(PERSONA_IDS.length, new Set(PERSONA_IDS).size, 'ids are unique');
  assert.equal(PERSONA_IDS.length, 63, 'closed list: 18 basic + 45 character');
  for (const id of PERSONA_IDS) {
    assert.match(id, /^[a-z][a-z0-9_]*$/, `${id} is a lowercase English id`);
    const entry = PERSONAS[id];
    for (const k of DIMS) {
      const v = entry.vector[k];
      assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= -1 && v <= 1, `${id}.${k} bounded`);
    }
    if (entry.label !== undefined) assert.ok(entry.label.length > 0, `${id} has a non-empty display label`);
  }
});

test('a string id resolves through one lookup with no category dispatch', () => {
  for (const id of PERSONA_IDS) {
    const r = resolvePersona(id);
    assert.equal(fmt(r.vector), fmt(PERSONAS[id].vector), `${id} returns its hardcoded vector`);
    assert.equal(r.label, PERSONAS[id].label ?? id, `${id} label`);
  }
  assert.equal(resolvePersona('sherlock').label, 'Sherlock Holmes');
  assert.equal(resolvePersona('data').label, 'Data (Star Trek android)');
  assert.equal(resolvePersona('moderate').label, 'moderate');
});

test('labels are English-first; Chinese appears only in parentheses for Chinese-origin characters', () => {
  const CJK = /[\u4e00-\u9fff]/;
  const chineseOrigin = new Set([
    'wukong', 'daiyu', 'baoyu', 'baochai', 'xifeng',
    'caocao', 'liubei', 'zhugeliang', 'guanyu', 'wusong', 'luzhishen',
    'tangseng', 'bajie', 'guojing', 'yangguo', 'aq', 'xiangzi', 'fanyi', 'juehui',
  ]);
  for (const id of PERSONA_IDS) {
    const label = PERSONAS[id].label ?? id;
    // The part before any parenthesis must be pure English (ASCII).
    const head = label.split(' (')[0];
    assert.match(head, /^[\x20-\x7e]+$/, `${id}: label head is English`);
    assert.equal(CJK.test(head), false, `${id}: no CJK in the label head`);
    // CJK is allowed only inside parentheses, and only for Chinese-origin characters.
    const hasCjk = CJK.test(label);
    assert.equal(hasCjk, chineseOrigin.has(id), `${id}: CJK only for Chinese-origin characters`);
    if (hasCjk) assert.match(label, /\([^)]*[\u4e00-\u9fff][^)]*\)$/, `${id}: CJK sits in parentheses`);
  }
});

test('unknown ids, Chinese names and multi-word spellings are rejected', () => {
  const rejected = ['福尔摩斯', '蜘蛛侠', 'sherlock holmes', 'Sherlock', 'SHERLOCK', 'shoyo_hinata', 'sherlock,calm', ''];
  for (const bad of rejected) {
    assert.equal(resolvePersona(bad), null, `${JSON.stringify(bad)} is not an id`);
    assert.equal(isPersonaInput(bad), false, `${JSON.stringify(bad)} rejected by validation`);
  }
});

test('custom vector reports its own numbers; name never changes the vector', () => {
  const a = resolvePersona({ name: 'X', O: 0.5, C: 0.4, E: 0.3, A: 0.2, N: 0.1 });
  const b = resolvePersona({ name: 'Y', O: 0.5, C: 0.4, E: 0.3, A: 0.2, N: 0.1 });
  assert.equal(a.label, 'X');
  assert.equal(fmt(a.vector), fmt(b.vector), 'name is display-only, not scientific input');
  assert.equal(resolvePersona({ O: 0.5, C: 0.4, E: 0.3, A: 0.2, N: 0.1 }).label, null);
});

test('exactly one persona is active; a new one replaces the old', () => {
  const calm = resolveConfig({ personality: 'calm' });
  assert.equal(calm.personaLabel, 'calm');
  assert.equal(fmt(calm.core.personality), fmt(PERSONAS.calm.vector));

  const replaced = resolveForAgent(calm, { personality: 'sherlock' });
  assert.equal(replaced.personaLabel, PERSONAS.sherlock.label);
  assert.notEqual(fmt(replaced.core.personality), fmt(calm.core.personality), 'new persona replaced the old');
  assert.equal(fmt(calm.core.personality), fmt(PERSONAS.calm.vector), 'source config untouched');
});

test('core is unchanged: it only ever sees a Big-Five vector', () => {
  for (const id of ['calm', 'sherlock', 'wukong']) {
    const viaCore = fmt(coreConfigFor(resolvePersona(id).vector).personality);
    const viaHost = fmt(resolveConfig({ personality: id }).core.personality);
    assert.equal(viaHost, viaCore, `${id}: host resolved vector equals core from that vector`);
  }
});

test('patch validation accepts every hardcoded id and rejects incomplete vectors', () => {
  for (const id of PERSONA_IDS) {
    assert.equal(validateConfigPatch({ personality: id }).error, undefined, `${id} accepted`);
  }
  const custom = { name: '自定义', O: 0.1, C: 0.2, E: 0.3, A: 0.4, N: 0.5 };
  assert.equal(validateConfigPatch({ personality: custom }).error, undefined);
  assert.match(validateConfigPatch({ personality: { O: 0.1, C: 0.2 } }).error ?? '', /missing:/);
  const bad = validateConfigPatch({ personality: 'not-a-persona' }).error ?? '';
  assert.match(bad, /personality/);
  for (const id of PERSONA_IDS) assert.match(bad, new RegExp(`\\b${id}\\b`));
});

test('personaName sanitizes display labels', () => {
  assert.equal(personaName('  福尔摩斯  '), '福尔摩斯');
  assert.equal(personaName(''), null);
  assert.equal(personaName('x'.repeat(81)), null);
  assert.equal(personaName(42), null);
});
