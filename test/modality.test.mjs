import test from 'node:test';
import assert from 'node:assert/strict';
import { modalityHint, MODALITY_EVIDENCE } from '../src/modality.ts';

const base = {
  valence: 0, voiceEnabled: false, stickersEnabled: false, age: null, relation: null,
};

test('disabled capabilities produce no hint at all', () => {
  assert.equal(modalityHint({ ...base, valence: 0.9, age: 20 }), '');
  assert.equal(modalityHint({ ...base, valence: -0.9, age: 70 }), '');
});

test('negative valence favours direct words, not a cheerful sticker', () => {
  const t = modalityHint({ ...base, stickersEnabled: true, valence: -0.6 });
  assert.match(t, /plain words/i);
  assert.match(t, /serious feeling/i);
  assert.doesNotMatch(t, /amplif/i, 'negative valence must not amplify with emoji');
});

test('positive valence gives a bounded light-emoji choice', () => {
  const t = modalityHint({ ...base, stickersEnabled: true, valence: 0.6 });
  assert.match(t, /prefer one light emoji or sticker/i);
  assert.match(t, /host exposes that send action/i);
});

test('relational distance flips symbol guidance', () => {
  const close = modalityHint({
    ...base, stickersEnabled: true, valence: 0,
    relation: { closeness: 0.8 },
  });
  const distant = modalityHint({
    ...base, stickersEnabled: true, valence: 0,
    relation: { closeness: 0.2 },
  });
  assert.match(close, /fit naturally/i);
  assert.match(distant, /minimal/i);
  assert.notEqual(close, distant, 'close and distant must differ');
});

test('age is a soft qualitative prior, not a quota', () => {
  const young = modalityHint({ ...base, stickersEnabled: true, age: 22 });
  const older = modalityHint({ ...base, stickersEnabled: true, age: 72 });
  assert.match(young, /playful/i);
  assert.match(older, /clear words/i);
  const unknown = modalityHint({ ...base, stickersEnabled: true, age: null });
  assert.doesNotMatch(unknown, /fast, informal|clear words|playful/i, 'unknown age adds no age-specific prior');
});

test('voice names tone-sensitive situations without becoming a quota', () => {
  const t = modalityHint({ ...base, voiceEnabled: true });
  assert.match(t, /tone, reassurance, humor, or nuance/i);
  assert.match(t, /host exposes voice sending/i);
  assert.doesNotMatch(t, /\d/, 'no digits may appear in a qualitative hint');
});

test('no hint contains any number, percentage, or per-message rate', () => {
  const all = modalityHint({
    valence: -0.9, voiceEnabled: true, stickersEnabled: true, age: 45,
    relation: { closeness: 0.9 },
  });
  assert.doesNotMatch(all, /\d/, 'qualitative hint must contain no numeral');
  assert.doesNotMatch(all, /%/);
  assert.doesNotMatch(all, /every|per |out of/i, 'no quota phrasing');
});

test('evidence grades are declared and honest', () => {
  assert.match(MODALITY_EVIDENCE.valence, /directional/i);
  assert.match(MODALITY_EVIDENCE.distance, /correlational/i);
  assert.match(MODALITY_EVIDENCE.age, /qualitative|directional/i);
  assert.ok(Object.values(MODALITY_EVIDENCE).every((v) => typeof v === 'string' && v.length > 0));
});
