import { readFileSync } from 'node:fs';

// Exact pre-change model inputs, deduplicated by blank-line-separated paragraph.
// Never substitute a current render for missing historical observations.
export function archivedPrompts(moduleUrl) {
  const { paragraphs, entries } = JSON.parse(readFileSync(new URL('prompts.json', moduleUrl), 'utf8'));
  return key => {
    const ids = entries[key];
    if (!Array.isArray(ids) || ids.some(i => !Number.isInteger(i) || typeof paragraphs[i] !== 'string'))
      throw Error('Missing archived prompt ' + key);
    return ids.map(i => paragraphs[i]).join('\n\n');
  };
}
