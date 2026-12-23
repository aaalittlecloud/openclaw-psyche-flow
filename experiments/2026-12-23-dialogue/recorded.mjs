import { archivedPrompts } from '../archived-prompts.mjs';
import { key, thread } from './protocol.mjs';

const historical = archivedPrompts(import.meta.url);
export function recordedThread(c, m, arm) {
  return thread(c, arm, (_state, _cfg, _now, _out, t) => {
    const prompt = historical(key(c,m,arm,t));
    const cut = prompt.indexOf('\n\n<psyche-flow>');
    if (cut < 0) throw Error('Invalid archived snapshot');
    return { rules:prompt.slice(0,cut), snapshot:prompt.slice(cut+2) };
  });
}
