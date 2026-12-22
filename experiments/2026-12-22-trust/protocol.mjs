import { createHash } from 'node:crypto';
import { cases, fork as originalFork, trajectory, settings, system } from './design.mjs';
import { projects, newScript, transferDays } from './transfer.mjs';
import { format } from './transcript.mjs';

export const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function design(transfer) {
  const fork = transfer ? transferDays.length : originalFork;
  const scenarios = transfer
    ? projects.map((p) => [newScript(p)])
    : cases.map((_, i) => [trajectory(i, false), trajectory(i, true)]);
  const runs = scenarios.flatMap((_, id) =>
    (transfer ? [false] : [false, true]).map((inject) => ({ id, inject })),
  );
  let seed = 1222;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = runs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [runs[i], runs[j]] = [runs[j], runs[i]];
  }
  const protocol = digest({ settings, system, scenarios, runs, fork, format });
  return { fork, scenarios, runs, protocol, maxCalls: transfer ? 144 : 544 };
}
export function messagesFor(row, inject, history) {
  const current = '搭档：' + row.user;
  const prompt = system + (inject ? '\n' + row.injection : '');
  return [
    { role: 'system', content: prompt },
    { role: 'user', content: [...history, current].join('\n') + format },
  ];
}
export function remember(history, row, reply) {
  history.push('搭档：' + row.user, '你：' + reply);
}
