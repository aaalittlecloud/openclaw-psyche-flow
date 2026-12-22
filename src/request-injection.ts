import { resolveAgentIdStrict, type AgentContextLike } from './whitelist.js';

interface RunContext extends AgentContextLike {
  runId?: string;
  sessionId?: string;
}

type Snapshot = Readonly<{ rules: string; snapshot: string }>;
type Row = Record<string, unknown>;
const record = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

function runKey(ctx: RunContext): string | undefined {
  const agent = resolveAgentIdStrict(ctx);
  if (!agent || !ctx.runId?.trim()) return;
  return JSON.stringify([agent, ctx.sessionKey ?? '', ctx.sessionId ?? '', ctx.runId]);
}

/** Private to one plugin instance. Retries and tool calls share a frozen
 * render. The map is bounded even when agent_end never arrives. */
export class RunSnapshots {
  private readonly entries = new Map<string, Snapshot & { expires: number }>();

  set(ctx: RunContext, value: Snapshot): boolean {
    const key = runKey(ctx);
    if (!key || !value.snapshot) return false;
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(id);
    }
    this.entries.delete(key);
    if (this.entries.size >= 256) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { ...value, expires: now + 30 * 60_000 });
    return true;
  }

  get(ctx: RunContext): Snapshot | undefined {
    const key = runKey(ctx);
    if (!key) return;
    const entry = this.entries.get(key);
    if (entry && Date.now() < entry.expires) return entry;
    this.entries.delete(key);
  }

  drop(ctx: RunContext): void {
    const key = runKey(ctx);
    if (key) this.entries.delete(key);
  }

  clear(): void { this.entries.clear(); }
}

/** Copy only the system field that contains our rules. Never edit history,
 * tool definitions, or matching text in user/assistant content. */
export function attachSnapshot(payload: unknown, state: Snapshot): Row | undefined {
  if (!record(payload)) return;
  const { rules, snapshot } = state;
  if (!rules || !snapshot) return;
  const insert = (s: string) => s.includes(rules) && !s.includes('<psyche-flow>')
    ? s.replace(rules, () => rules + '\n\n' + snapshot) : s;

  function textField(value: unknown): unknown {
    if (typeof value === 'string') return insert(value);
    if (!Array.isArray(value)) return value;
    for (const [i, part] of value.entries()) {
      if (!record(part) || typeof part.text !== 'string' || !part.text.includes(rules)) continue;
      const text = insert(part.text);
      return text === part.text ? value : value.with(i, { ...part, text });
    }
    return value;
  }

  for (const field of ['instructions', 'system'] as const) {
    const next = textField(payload[field]);
    if (next !== payload[field]) return { ...payload, [field]: next };
  }
  for (const field of ['messages', 'input'] as const) {
    const rows = payload[field];
    if (!Array.isArray(rows)) continue;
    for (const [i, row] of rows.entries()) {
      if (!record(row) || (row.role !== 'system' && row.role !== 'developer')) continue;
      const content = textField(row.content);
      if (content !== row.content) return { ...payload, [field]: rows.with(i, { ...row, content }) };
    }
  }
  const instruction = payload.systemInstruction;
  if (record(instruction)) {
    const parts = textField(instruction.parts);
    if (parts !== instruction.parts) return { ...payload, systemInstruction: { ...instruction, parts } };
  }
}
