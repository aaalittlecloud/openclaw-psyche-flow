import { FLOW_OPEN_TAG } from './injection.js';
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

const MAX_RUNS = 256;
const RUN_TTL_MS = 30 * 60_000;

/** Private to one plugin instance. Retries and tool calls share a frozen
 * render. The map is bounded even when agent_end never arrives. */
export class RunSnapshots {
  private readonly entries = new Map<string, Snapshot & { expires: number }>();

  set(ctx: RunContext, value: Snapshot): boolean {
    const key = runKey(ctx);
    if (!key || !value.snapshot) return false;
    const now = Date.now();
    // Replacing a run moves it to the end, in expiry order.
    for (const [id, entry] of this.entries) {
      if (entry.expires > now) break;
      this.entries.delete(id);
    }
    this.entries.delete(key);
    if (this.entries.size >= MAX_RUNS) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { ...value, expires: now + RUN_TTL_MS });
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

type Field = { text: string; replace: (text: string) => Row };
type Update = { status: 'attached'; payload: Row } | { status: 'present' | 'unmatched' };
export type SnapshotStatus = Update['status'];

/** Defer copying until we know which system field to update. */
function* textFields(value: unknown, replace: (next: string | unknown[]) => Row): Generator<Field> {
  if (typeof value === 'string') {
    yield { text: value, replace };
  } else if (Array.isArray(value)) {
    for (const [i, part] of value.entries()) {
      if (!record(part) || typeof part.text !== 'string') continue;
      if (part.type !== undefined && part.type !== 'text' && part.type !== 'input_text') continue;
      yield { text: part.text, replace: text => replace(value.with(i, { ...part, text })) };
    }
  }
}

function* systemFields(payload: Row): Generator<Field> {
  for (const field of ['instructions', 'system']) {
    yield* textFields(payload[field], next => ({ ...payload, [field]: next }));
  }
  for (const field of ['messages', 'input']) {
    const rows = payload[field];
    if (!Array.isArray(rows)) continue;
    for (const [i, row] of rows.entries()) {
      if (!record(row) || (row.role !== 'system' && row.role !== 'developer')) continue;
      yield* textFields(row.content, content => ({ ...payload, [field]: rows.with(i, { ...row, content }) }));
    }
  }
  const instruction = payload.systemInstruction;
  if (record(instruction)) {
    yield* textFields(instruction.parts, parts => ({ ...payload, systemInstruction: { ...instruction, parts } }));
  }
}

/** On retries, the snapshot and its rules can be in different system fields. */
export function attachSnapshot(payload: unknown, { rules, snapshot }: Snapshot): Update {
  const marker = rules || snapshot;
  const addition = [rules, snapshot].filter(Boolean).join('\n\n');
  if (!record(payload) || !marker || !addition) return { status: 'unmatched' };
  let target: Field | undefined;
  for (const field of systemFields(payload)) {
    if (field.text.includes(FLOW_OPEN_TAG)) return { status: 'present' };
    if (!target && field.text.includes(marker)) target = field;
  }
  if (!target) return { status: 'unmatched' };
  const text = target.text.replace(marker, () => addition);
  return { status: 'attached', payload: target.replace(text) };
}
