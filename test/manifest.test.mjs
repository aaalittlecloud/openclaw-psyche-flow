import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, matchesGlob, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'openclaw.plugin.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

test('manifest declares the model tools and the bundled skill', () => {
  assert.deepEqual(manifest.skills, ['skills/psyche-flow']);
  assert.deepEqual(manifest.contracts.tools, [
    'psyche_schedule',
    'psyche_event',
    'psyche_config',
    'psyche_state_reset',
    'psyche_report',
    'psyche_help',
  ]);
});

test('config schema declares every host-level switch the code reads', () => {
  const props = manifest.configSchema.properties;
  // A field the code reads but the closed schema omits is unsettable from
  // openclaw.json — the feature silently cannot be enabled. Keep this list in
  // sync with resolveConfig() in src/config.ts.
  for (const key of [
    'allSessions', 'trustHostSender', 'hostSignalsEnabled', 'loadEnabled', 'whitelist',
    'timezone', 'injectionMode', 'age', 'voiceOutput', 'stickersOutput', 'sleepChatGuard',
    'initialSleepiness', 'randomEventsEnabled', 'randomEvents', 'scheduleItems',
  ]) {
    assert.ok(props[key], `missing host field ${key}`);
  }
  assert.ok(!('sex' in props), 'sex prior is not a config field');
  assert.equal(props.hostSignalsEnabled.type, 'boolean');
  assert.equal(props.hostSignalsEnabled.default, false);
  assert.equal(props.loadEnabled.type, 'boolean');
  assert.equal(props.loadEnabled.default, false);
  assert.equal(props.sleepChatGuard.default, false);
  assert.equal(props.traceEnabled.type, 'boolean');
  assert.equal(props.traceEnabled.default, false);
  assert.equal(manifest.configSchema.additionalProperties, false);
});

test('config schema uses the current model fields only', () => {
  const props = manifest.configSchema.properties;
  for (const key of ['personality', 'dynamics', 'affect', 'sleep', 'friction']) {
    assert.ok(props[key], `missing ${key}`);
  }
  // Named personas: basic personas + character personas, then a custom named vector.
  const profile = props.personality.oneOf[0];
  for (const id of ['moderate', 'balanced', 'resilient', 'reactive', 'steady', 'sensitive']) {
    assert.ok(profile.enum.includes(id), `profile ${id} present`);
  }
  for (const id of ['optimistic', 'calm', 'bold', 'curious']) {
    assert.ok(profile.enum.includes(id), `basic persona ${id} present`);
  }
  for (const id of ['sherlock', 'hermione', 'wukong', 'spider_man']) {
    assert.ok(profile.enum.includes(id), `character persona ${id} present`);
  }
  assert.equal(profile.default, 'moderate');
  assert.equal(props.personality.oneOf[1].$ref, '#/definitions/namedBigFive');
  assert.ok(manifest.configSchema.definitions.namedBigFive.properties.name, 'custom persona accepts a display name');
  for (const gone of ['persona', 'affectCfg', 'sleepinessCfg', 'irritationCfg', 'emotions', 'disgustCfg']) {
    assert.equal(props[gone], undefined, `${gone} must be removed`);
  }
  for (const field of ['tauWake', 'tauSleep', 'circadianAmplitude', 'alertPeakHour', 'fatigueRates']) {
    assert.ok(props.sleep.properties[field], `sleep.${field} missing`);
  }
  assert.ok(props.friction.properties.halfLifeHours);
  assert.ok(props.affect.properties.driftPerHour);
  assert.ok(props.affect.properties.driftGain);
});

test('emotion keys are the Plutchik eight in both dynamics and emotionDelta', () => {
  const ids = ['joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation'];
  assert.deepEqual(Object.keys(manifest.configSchema.properties.dynamics.properties), ids);
  const emotionDelta = manifest.configSchema.properties.randomEvents.items.properties.emotionDelta;
  assert.deepEqual(Object.keys(emotionDelta.properties), ids);
  assert.equal(emotionDelta.maxProperties, 3);
});

test('cron schema describes the standard field order', () => {
  const cron = manifest.configSchema.properties.randomEvents.items.properties.cron.description;
  assert.match(cron, /minute hour day-of-month month day-of-week/);
});

test('manifest emotion keys are the eight current ids', () => {
  const text = readFileSync(resolve(root, 'openclaw.plugin.json'), 'utf8');
  for (const gone of ['contempt', 'emotionGrowth', 'target:']) {
    assert.equal(text.includes(gone), false, `unexpected term ${gone}`);
  }
  // "calm" is a valid basic-persona adjective but not an emotion key.
  const dyn = manifest.configSchema.properties.dynamics;
  assert.ok(!dyn || !dyn.properties || dyn.properties.calm === undefined, 'calm is not an emotion in dynamics');
});

test('only runtime JavaScript ships from dist, even after a build in an older checkout', () => {
  const includes = (path) => pkg.files.some((pattern) =>
    !pattern.startsWith('!') && (path.startsWith(pattern + '/') || matchesGlob(path, pattern)));
  for (const file of ['dist/index.js', 'dist/src/tools.js', 'dist/src/bridge/reports.js']) {
    assert.ok(includes(file), file);
  }
  for (const file of ['dist/psyche-flow.html', 'dist/site/index.html', 'dist/site/en.html', 'dist/site/zh.html', 'dist/site/lab.html', 'dist/site/lab-zh.html']) {
    assert.ok(!includes(file), file);
  }
});

test('package version and manifest identity are aligned', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.id, 'psyche-flow');
  assert.ok(pkg.files.includes('openclaw.plugin.json'));
  assert.ok(pkg.files.includes('README.md'));
  assert.ok(pkg.files.includes('README.zh-CN.md'));
  assert.ok(pkg.files.includes('skills'), 'bundled skill must ship');
  assert.ok(pkg.files.includes('docs'), 'detailed reference must ship');
});
