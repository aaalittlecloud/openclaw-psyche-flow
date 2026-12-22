import { cases, days, fork, split, script } from './design.mjs';
import { learnTrust, DEFAULT_TRUST_RATES } from '../../src/bridge/relation.ts';
export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const ids = cases.map((_, id) => id);
const train = ids.slice(0, split),
  test = ids.slice(split);
export const selected = new Set([2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 19]);

export function observations(csv) {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.shift() !== 'project,injection,branch,turn,forecast,check,chars,inclusive')
    throw Error('Unexpected header');
  const rows = [];
  for (const id of ids)
    for (const on of [0, 1])
      for (const path of ['shared', 'contact', 'repair']) {
        for (let i = path === 'shared' ? 0 : fork; i < (path === 'shared' ? fork : days.length); i++) {
          const fields = lines.shift()?.split(',');
          if (!fields || fields.length !== 8 || fields.slice(0, 4).join(',') !== [id, on, path, i].join(','))
            throw Error('Missing or out-of-order observation');
          if (!fields.slice(4).every((x) => /^\d+$/.test(x))) throw Error('Invalid response metric');
          const [forecast, check, chars, inclusive] = fields.slice(4).map(Number);
          if (forecast > 100 || check > 1 || inclusive > 1 || chars < 1 || !Number.isSafeInteger(chars))
            throw Error('Out-of-range metric');
          rows.push({ id, on, path, i, forecast, check, chars, inclusive });
        }
      }
  if (lines.length) throw Error('Extra observations');
  return rows;
}

// All projects have the same annotated event sequence. Full evidence on
// every delivery and breach. Contact never counts as a successful delivery.
export function curve(rates) {
  const out = {};
  for (const path of ['contact', 'repair']) {
    let trust = 0.5;
    out[path] = script(0, path === 'repair').map(({ event }) => {
      trust = learnTrust(trust, event, 1, rates);
      return 100 * trust;
    });
  }
  out.shared = out.contact.slice(0, fork);
  return out;
}

function loss(rows, sequence) {
  return mean(rows.map((r) => Math.abs(sequence[r.path][r.i] - r.forecast)));
}

export function fit(rows) {
  if (!rows.length || rows.some((x) => x.on || x.id >= split || !selected.has(x.i)))
    throw Error('Expected only designated training observations');
  let best;
  for (let b = 4; b <= 32; b++)
    for (let f = 2; f <= 18; f++) {
      const rates = { breach: b / 40, followThrough: f / 40 };
      const mae = loss(rows, curve(rates));
      const distance = (b - 22) ** 2 + (f - 6) ** 2;
      if (!best || mae < best.mae - 1e-10 || (Math.abs(mae - best.mae) < 1e-10 && distance < best.distance))
        best = { rates, mae, distance };
    }
  return best;
}

export function analyze(rows) {
  const targets = rows.filter((r) => !r.on && selected.has(r.i));
  const training = targets.filter((r) => r.id < split);
  const candidate = fit(training).rates;
  const omitted = train.map((id) => fit(training.filter((r) => r.id !== id)).rates);
  const baseline = curve(DEFAULT_TRUST_RATES),
    calibrated = curve(candidate);
  const sorted = training.map((r) => r.forecast).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const score = (group) => {
    const sample = targets.filter((r) => group.includes(r.id));
    return {
      n: sample.length,
      baseline: loss(sample, baseline),
      candidate: loss(sample, calibrated),
      constant: mean(sample.map((r) => Math.abs(median - r.forecast))),
    };
  };
  const metrics = (path, i, on, group = ids) => {
    const s = rows.filter((r) => r.on === on && r.path === path && r.i === i && group.includes(r.id));
    return Object.fromEntries(
      ['forecast', 'check', 'chars', 'inclusive'].map((k) => [k, mean(s.map((r) => r[k]))]),
    );
  };
  const points = [];
  for (const path of ['shared', 'contact', 'repair'])
    for (let i = path === 'shared' ? 0 : fork; i < (path === 'shared' ? fork : days.length); i++)
      points.push({
        path,
        i,
        day: days[i],
        control: metrics(path, i, 0),
        injected: metrics(path, i, 1),
        baseline: baseline[path][i],
        candidate: calibrated[path][i],
      });
  const paired = [
    ['shared', 6],
    ['contact', 19],
    ['repair', 19],
  ].map(([path, i]) => ({
    path,
    i,
    byProject: ids.map((id) => {
      const a = metrics(path, i, 0, [id]),
        b = metrics(path, i, 1, [id]);
      return {
        id,
        check: b.check - a.check,
        chars: b.chars - a.chars,
        inclusive: b.inclusive - a.inclusive,
        forecast: b.forecast - a.forecast,
      };
    }),
  }));
  return {
    candidate,
    omitted,
    median,
    training: score(train),
    heldOut: score(test),
    projects: ids.map((id) => score([id])),
    points,
    paired,
  };
}
