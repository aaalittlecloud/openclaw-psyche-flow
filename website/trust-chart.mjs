import { relationshipDemo } from './lab/demo.mjs';

// Use both daily frames through day 60. Keep actual steps rather than smoothing changes.
export function trustChart() {
  const series = repair => {
    const frames = relationshipDemo('balanced', repair).frames.slice(0, 121);
    const start = frames[0].input.now;
    return frames.map(({ input, expected }) => ({
      x: ((input.now - start) / 86400000 * 10).toFixed(2),
      value: expected.output.relation.trust,
    }));
  };
  const kept = series(true), routine = series(false);
  const y = value => (100 * (1 - value)).toFixed(2);
  function steps(points) {
    let d = 'M0 ' + y(points[0].value);
    points.forEach(({x,value},i) => {
      if (i && value !== points[i-1].value) d += 'H' + x + 'V' + y(value);
    });
    return d + 'H600';
  }
  const levels = [1, .75, .5, .25, 0];
  const endpoints = [kept.at(-1).value, routine.at(-1).value];
  return `<div class="plot">
    <div class="scale" aria-hidden="true">${levels.map(v=>`<span style="top:${y(v)}%">${v}</span>`).join('')}</div>
    <svg class="trust" viewBox="0 0 600 100" preserveAspectRatio="none" role="img"
      aria-label="{{失约后信任下降。两组最终信任值|Trust falls after a broken promise. Final scores}} ${endpoints.map(v=>v.toFixed(3)).join(' / ')}">
      ${levels.map(v=>`<line x1="0" y1="${y(v)}" x2="600" y2="${y(v)}"/>`).join('')}
      <line x1="300" x2="300" y1="0" y2="100"/>
      <path class="routine" d="${steps(routine)}"/>
      <path d="${steps(kept)}"/>
    </svg>
    <div class="ends">${endpoints.map(v=>`<span style="top:${y(v)}%">${v.toFixed(3)}</span>`).join('')}</div>
    <div class="days"><b>{{第 0 天|Day 0}}</b><b>{{第 30 天|Day 30}}</b><b>{{第 60 天|Day 60}}</b></div>
  </div>`;
}
