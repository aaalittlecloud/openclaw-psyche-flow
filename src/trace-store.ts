/** Optional, process-local recorder. No message, tool arguments or event text. */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EMOTION_IDS } from './core/index.js';
import { modelForLabel, type BridgeRuntimeState, type PsycheInput } from './bridge/index.js';
import type { TurnResult } from './turn.js';
import {
  MAX_FRAMES,
  MAX_TRACE_BYTES,
  TRACE_FORMAT,
  verifyTrace,
  discontinuity,
  type TraceArchive,
  type TraceFrame,
  type TraceSource,
} from './trace.js';

const MAX_AGENTS = 16;
type Transition = NonNullable<TurnResult['transition']>;

function redact({ input, result }: Transition, source: TraceSource, key: Buffer): TraceFrame {
  // Per-agent, ephemeral aliases let the viewer follow a partner or cue
  // through the window without retaining a table of original identifiers.
  const alias = (id: string, prefix = 'p') =>
    prefix + createHmac('sha256', key).update(id).digest('hex').slice(0, 16);
  function runtime(r: BridgeRuntimeState): BridgeRuntimeState {
    const relations: BridgeRuntimeState['relations'] = {};
    for (const rel of Object.values(r.relations)) {
      const partnerId = alias(rel.partnerId);
      relations[partnerId] = { ...rel, partnerId, label: '' };
    }
    const cueAt = Object.fromEntries(Object.entries(r.cueAt).map(([k, v]) => [alias(k, 'c'), v]));
    const habituation: BridgeRuntimeState['habituation'] = {};
    for (const id of EMOTION_IDS) {
      for (const prefix of ['', 'host:', 'cron:', 'relation:']) {
        const record = r.habituation[prefix + id];
        if (record) habituation[prefix + id] = record;
      }
    }
    return {
      ...r,
      relations,
      habituation,
      cueAt,
      activePartnerId: r.activePartnerId ? alias(r.activePartnerId) : null,
    };
  }
  const inputs: PsycheInput[] = [];
  const known = new Set(Object.keys(input.runtime.relations));
  for (const item of input.inputs) {
    if (item.kind === 'output') {
      inputs.push({ ...item, runId: '' });
    } else if ('partnerId' in item) {
      const partnerId = alias(item.partnerId);
      // Auto-creation infers a model from the original id. Make that
      // inference explicit before removing the id and all free-form labels.
      if (item.kind === 'relationEvent' && !known.has(item.partnerId)) {
        inputs.push({ kind: 'relationDefine', partnerId, model: modelForLabel(item.partnerId) });
        known.add(item.partnerId);
      }
      if (item.kind === 'relationDefine') {
        const model = item.model ?? (known.has(item.partnerId) ? undefined : modelForLabel(item.label));
        inputs.push({ ...item, partnerId, label: '', model });
        known.add(item.partnerId);
      } else {
        if (item.kind === 'relationRemove') known.delete(item.partnerId);
        inputs.push({ ...item, partnerId });
      }
    } else inputs.push(item);
  }
  const rel = result.output.relation;
  return {
    source,
    input: {
      ...input,
      inputs,
      runtime: runtime(input.runtime),
      cueKey: input.cueKey ? alias(input.cueKey, 'c') : null,
    },
    expected: {
      ...result,
      runtime: runtime(result.runtime),
      output: {
        ...result.output,
        relation: rel ? { ...rel, partnerId: alias(rel.partnerId), label: '' } : null,
      },
    },
  };
}

interface Window {
  key: Buffer;
  frames: string[];
  bytes: number;
}

export class TraceStore {
  private readonly agents = new Map<string, Window>();
  constructor(private readonly warn: (message: string) => void = () => {}) {}

  /** Called under the agent lock, after the snapshot was accepted by the cache. */
  record(agentId: string, source: TraceSource, turn: TurnResult): void {
    if (!turn.transition) return;
    try {
      const window: Window = this.agents.get(agentId) ?? { key: randomBytes(32), frames: [], bytes: 0 };
      const frame = redact(turn.transition, source, window.key);
      const last = window.frames.at(-1);
      if (last && discontinuity(JSON.parse(last).expected, frame.input)) frame.checkpoint = true;
      const json = JSON.stringify(frame);
      const bytes = Buffer.byteLength(json) + 1;
      if (bytes > MAX_TRACE_BYTES - 128) throw new Error('oversized frame');
      window.frames.push(json);
      window.bytes += bytes;
      while (window.frames.length > MAX_FRAMES || window.bytes > MAX_TRACE_BYTES - 128) {
        window.bytes -= Buffer.byteLength(window.frames.shift()!) + 1;
      }
      this.agents.delete(agentId);
      this.agents.set(agentId, window);
      if (this.agents.size > MAX_AGENTS) this.agents.delete(this.agents.keys().next().value!);
    } catch {
      this.warn('Trace frame skipped. Agent state was unaffected.');
    }
  }

  read(agentId: string): TraceArchive {
    const frames = this.agents.get(agentId)?.frames ?? [];
    return { format: TRACE_FORMAT, frames: frames.map((json) => JSON.parse(json)) };
  }

  clear(agentId: string): void {
    this.agents.delete(agentId);
  }
}

/** Explicit local export only. The command cannot supply a filename or path. */
export async function exportTrace(archive: TraceArchive, stateDir: string): Promise<string> {
  verifyTrace(archive);
  const dir = join(stateDir, 'psyche-flow');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = 'trace-' + randomUUID() + '.json';
  await writeFile(join(dir, file), JSON.stringify(archive), { flag: 'wx', mode: 0o600 });
  return 'psyche-flow/' + file;
}
