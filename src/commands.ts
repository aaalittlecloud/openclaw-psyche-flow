/**
 * /psyche [verbose|mood|mood reset|schedule|help]. Views settle time through the
 * same facade as hooks (pure snapshot, never persisted); intensities come from
 * CoreOutput, never re-derived from logits.
 */
import { authorizeTool, type AgentContextLike } from './whitelist.js';
import { INJECTION_LIMITS, resolveForAgent, type ResolvedConfig } from './config.js';
import { resetCore } from './state.js';
import { applyTurn, type TurnResult } from './turn.js';
import { EMOTION_IDS as EMOTION_ID_ARRAY } from './core/index.js';
import { formatItem, formatScheduleText, upcoming, type CurrentActivity } from './schedule.js';
import { energyLine, moodBaselines, moodPhrase, renderInjection, renderSplitInjection } from './injection.js';
import type { Diagnostics } from './diagnostics.js';
import { verifyTrace, type TraceFrame } from './trace.js';
import { exportTrace, type TraceStore } from './trace-store.js';
import type { AgentState } from './types.js';
import type { RelationalExpression } from './bridge/index.js';

export interface CommandStore {
  get(agentId: string): Promise<AgentState>;
  set(agentId: string, state: AgentState): Promise<void>;
  withAgentLock<T>(agentId: string, fn: () => Promise<T>): Promise<T>;
}
export interface CommandDeps {
  traces?: TraceStore;
  stateDir?: () => string;
  store: CommandStore;
  getConfig: () => ResolvedConfig;
  /** Optional read-only observability; absent in standalone use. */
  diagnostics?: Diagnostics;
}
export interface CommandContextLike extends AgentContextLike { args?: string; }
export interface CommandResult { text: string; }

const NOT_WHITELISTED =
  'You are not on the psyche-flow whitelist. Ask the admin to add you to the whitelist in openclaw.json, or remove the psyche-flow commands from your command allowlist.';

const HELP = [
  '/psyche — inspect your inner state',
  '  /psyche             concise status',
  '  /psyche verbose     detailed state (read-only)',
  '  /psyche mood        emotion intensities + sleepiness + friction',
  '  /psyche reset core  reset emotions, sleep pressure and friction (alias: /psyche mood reset)',
  '  /psyche schedule    today’s schedule',
  '  /psyche diagnostics read-only injection/host-signal counters',
  '  /psyche trace [export|clear]  recent transitions, local JSON export or clear memory',
  '  /psyche replay  verify the trace without changing live state',
].join('\n');

interface Snapshot {
  outcome: TurnResult;
  relationship: RelationalExpression | null;
  cfg: ResolvedConfig;
  load: number;
  phaseHours: number;
  support: number;
  repeatChannels: number;
  intensities: Record<string, number>;
  logits: Record<string, number>;
  slow: Record<string, number>;
  sleepiness: number;
  S: number;
  friction: number;
  act: CurrentActivity;
}

/** Pure read snapshot: facade advances time for the view only; nothing persisted. */
function snapshot(state: AgentState, config: ResolvedConfig, now: number): Snapshot {
  const outcome = applyTurn(state, config, now, []);
  const out = outcome.output.core;
  return {
    outcome, cfg: outcome.cfg, intensities: out.intensities, logits: out.state.logits, slow: out.state.slow,
    sleepiness: outcome.output.displaySleepiness, S: out.state.S, friction: out.state.friction,
    act: outcome.activity, load: outcome.state.bridge.load,
    phaseHours: outcome.state.bridge.phaseOffset,
    support: outcome.state.bridge.supportBuffer,
    repeatChannels: Object.keys(outcome.state.bridge.habituation).length,
    relationship: outcome.output.relation,
  };
}
const whitelistLabel = (c: ResolvedConfig): string =>
  c.allSessions ? 'all sessions' : c.whitelist.length > 0 ? c.whitelist.join(', ') : 'none';

function renderStatus(state: AgentState, config: ResolvedConfig, now: number): string {
  const s = snapshot(state, config, now);
  const mood = moodPhrase(s.intensities, moodBaselines(s.cfg), {
    mode: s.cfg.injectionMode, point: s.outcome.output.core.coreAffect,
  });
  const items = [...s.cfg.scheduleItems, ...state.scheduleItems];
  const [next] = upcoming(items, now, s.cfg.timezone, 1, false);
  const nextText = next
    ? ` · next: ${next.label === 'Today' ? '' : `${next.label} `}${formatItem(next.item)}`
    : '';
  return [
    'PsycheFlow status:',
    `  agent: ${state.agentId} · whitelist: ${whitelistLabel(config)} · timezone: ${s.cfg.timezone}`,
    `  mood: ${mood}`,
    `  sleepiness: ${s.sleepiness.toFixed(2)}/${s.cfg.core.sleep.ceiling} (S ${s.S.toFixed(1)} · includes circadian and cue effects) · ${energyLine(s.sleepiness, config.injectionMode, s.cfg.core.sleep)}`,
    `  friction: ${s.friction.toFixed(1)}/100`,
    `  activity: ${s.act.kind === 'item' ? formatItem(s.act.item) : 'no scheduled activity at this time'}`,
    `  schedule: ${config.scheduleItems.length} global + ${state.scheduleItems.length} agent · events: ${s.cfg.randomEventsEnabled ? 'on' : 'off'} (${s.cfg.randomEvents.length})${nextText}`,
    '  Details: /psyche verbose · /psyche diagnostics · /psyche help',
  ].join('\n');
}

/** Compare prompt sizes on one read-only turn. No event rolls or model calls. */
function previewLengths(view: TurnResult, now: number, path: Diagnostics['injectionPath']): string {
  const sizes = (['lean', 'standard', 'max'] as const).map(injectionMode => {
    const cfg = { ...view.cfg, injectionMode };
    const args = [view.state, cfg, now, view.output] as const;
    const split = path === 'split' ? renderSplitInjection(...args) : undefined;
    const text = split
      ? (split.snapshot ? split.rules + '\n\n' + split.snapshot : '')
      : renderInjection(...args);
    return `${injectionMode} ${[...text].length}`;
  });
  return `  Prompt preview (${path}, chars) · ${sizes.join(' · ')}`;
}

function renderVerbose(state: AgentState, config: ResolvedConfig, now: number, path: Diagnostics['injectionPath']): string {
  const s = snapshot(state, config, now);
  const iso = (t: number) => (Number.isFinite(t) ? new Date(t).toISOString() : '—');
  const emotionLines = EMOTION_ID_ARRAY.map((id) =>
    `  ${id.padEnd(12)} intensity ${String(Math.round((s.intensities[id] ?? 0) * 100)).padStart(3)}%   logit ${s.logits[id].toFixed(4)}   slow ${s.slow[id].toFixed(4)}`);
  const effects = state.activeEffects.filter((e) => Number.isFinite(e.endsAt) && e.endsAt > now);
  const effectLines = effects.length > 0
    ? effects.map((e) => `  - ${e.name}: ${e.text} (until ${iso(e.endsAt)})`) : ['  none'];
  const eventLines = s.cfg.randomEvents.length > 0
    ? s.cfg.randomEvents.map((e) => `  - ${e.id}: last hit ${iso(state.eventLastHit[e.id] ?? NaN)}`) : ['  none'];
  const overrideKeys = Object.keys(state.overrides).filter((k) => (state.overrides as Record<string, unknown>)[k] !== undefined);
  const scheduleText = formatScheduleText([...config.scheduleItems, ...state.scheduleItems], 'today', now, s.cfg.timezone)
    .replace(/^- In progress: /gm, '- ')
    .split('\n').map((line) => (line === '' ? '' : `  ${line}`)).join('\n');
  return [
    `PsycheFlow — detailed state (${iso(now)})`,
    `  agent: ${state.agentId} · whitelist: ${whitelistLabel(config)} · allSessions: ${config.allSessions}`,
    '',
    'Emotions (independent intensity · logit · slow phase):',
    ...emotionLines,
    '',
    'Sleepiness (two-process):',
    `  displayed: ${s.sleepiness.toFixed(2)}/${s.cfg.core.sleep.ceiling} · homeostatic S: ${s.S.toFixed(2)} · includes circadian and cue effects`,
    `Bridge: phase offset ${s.phaseHours.toFixed(3)} h · support buffer ${s.support.toFixed(3)} · stored repeat channels ${s.repeatChannels}`,
    `  stress load: ${s.load.toFixed(3)} / 1 (${s.cfg.loadEnabled ? 'enabled' : 'disabled'})`,
    '',
    `Friction: ${s.friction.toFixed(2)}/100`,
    ...(s.relationship ? [
      `Active relationship: closeness ${s.relationship.closeness.toFixed(3)} · learned trust ${s.relationship.trust.toFixed(3)} · strain ${s.relationship.strain.toFixed(3)}`,
    ] : []),
    '',
    'Activity:',
    `  now: ${s.act.kind === 'item' ? formatItem(s.act.item) : 'no scheduled activity at this time'}`,
    '',
    `Active effects (${effects.length}):`,
    ...effectLines,
    '',
    `Events: ${s.cfg.randomEventsEnabled ? 'on' : 'off'} (${s.cfg.randomEvents.length}):`,
    ...eventLines,
    '',
    `Config (resolved):`,
    `  timezone: ${s.cfg.timezone} · injection: ${config.injectionMode} (${INJECTION_LIMITS[config.injectionMode]} chars) · age: ${s.cfg.age === null ? 'unset' : s.cfg.age} · voice: ${s.cfg.voiceOutput ? 'on' : 'off'} · stickers: ${s.cfg.stickersOutput ? 'on' : 'off'}`,
    previewLengths(s.outcome, now, path),
    `  agent overrides: ${overrideKeys.length > 0 ? overrideKeys.join(', ') : 'none'}`,
    '',
    `Schedule: ${config.scheduleItems.length} global + ${state.scheduleItems.length} agent`,
    scheduleText,
  ].join('\n');
}

function renderMood(state: AgentState, config: ResolvedConfig, now: number): string {
  const s = snapshot(state, config, now);
  const lines = EMOTION_ID_ARRAY
    .map((id) => ({ id, intensity: s.intensities[id] ?? 0 }))
    .sort((a, b) => b.intensity - a.intensity)
    .map((e) => `  ${e.id.padEnd(12)} ${String(Math.round(e.intensity * 100)).padStart(3)}%`);
  return [
    'Mood (current):',
    ...lines,
    '',
    `Sleepiness: ${s.sleepiness.toFixed(2)} / ${s.cfg.core.sleep.ceiling}`,
    `Friction: ${s.friction.toFixed(2)} / 100`,
    ...(config.loadEnabled ? [`Stress load: ${s.load.toFixed(2)} / 1 (raises negative baselines slowly)`] : []),
  ].join('\n');
}

/** Read-only observability view; never part of the model prompt. */
function renderDiagnostics(agentId: string, config: ResolvedConfig, diagnostics?: Diagnostics): string {
  if (!diagnostics) return 'Diagnostics are unavailable in this context.';
  const d = diagnostics.forAgent(agentId);
  const iso = (t: number) => (Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : '—');
  const sig = d.signals;
  const kinds = Object.entries(sig.byKind)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k} ${n}`)
    .join(', ') || 'none';
  const recent = d.injections.slice(0, 5).map((s) =>
    `  ${iso(s.at)} · ${s.mode} · ${s.chars}/${s.limit} chars`);
  const recentSignals = sig.recent.slice(0, 5).map((r) =>
    `  ${iso(r.at)} · ${r.kind} · dose ${r.dose.toFixed(3)} · ${r.status}`);
  const st = d.stress;
  const recentStress = st.recent.slice(0, 5).map((r) =>
    `  ${iso(r.at)} · level ${r.level.toFixed(3)} · ${r.source}`);
  return [
    `PsycheFlow — diagnostics (${iso(Date.now())})`,
    `  agent: ${agentId} · host signals: ${config.hostSignalsEnabled ? 'on' : 'off'} · stress tracking: ${config.loadEnabled ? 'on' : 'off'}`,
    `  signals: buffered ${sig.buffered} · consumed ${sig.consumed} · deduped ${sig.deduped}`,
    `  by kind: ${kinds}`,
    '  recent signals (newest first):',
    ...(recentSignals.length > 0 ? recentSignals : ['  none']),
    `  stress: doses ${st.doses} · total level ${st.totalLevel.toFixed(3)}`,
    '  recent stress (newest first):',
    ...(recentStress.length > 0 ? recentStress : ['  none']),
    `  injection path: ${diagnostics.injectionPath}`,
    ...(diagnostics.injectionPath === 'split' ? [
      `  request snapshots: attached ${d.requests.attached} · already present ${d.requests.present} · unmatched ${d.requests.unmatched}`,
    ] : []),
    `  last prompt build: ${iso(d.lastInjectionAt)}`,
    '  recent prompt builds (newest first):',
    ...(recent.length > 0 ? recent : ['  none']),
    '  This view is read-only and is never injected into the model prompt.',
  ].join('\n');
}

function traceLine({ input, source, expected }: TraceFrame): string {
  const inputs = input.inputs.map((item) => {
    if (item.kind === 'affectDelta') return item.source + ' ' + Object.keys(item.deltas).join('/');
    if (item.kind === 'relationEvent') return item.type;
    return item.kind;
  });
  const changes = EMOTION_ID_ARRAY.map((id) => ({
    id, delta: expected.core.logits[id] - input.core.logits[id],
  })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const peak = changes[0];
  const affect = Math.abs(peak.delta) >= 0.001 ? ` · Δlogit ${peak.id} ${peak.delta.toFixed(3)}` : '';
  return `${new Date(input.now).toISOString()} ${source} · ${inputs.join(', ').slice(0, 96) || 'clock/schedule'}${affect}` +
    ` · S ${expected.core.S.toFixed(1)} · friction ${expected.core.friction.toFixed(1)}`;
}

async function traceCommand(deps: CommandDeps, agentId: string, command: string): Promise<string> {
  const store = deps.traces;
  if (!store || !deps.getConfig().traceEnabled) return 'Tracing is off. Enable traceEnabled in the plugin config and reload.';
  if (command === 'trace clear') {
    store.clear(agentId);
    return 'Cleared the in-memory trace. Local exports are unchanged.';
  }
  if (!['trace', 'trace export', 'replay'].includes(command)) return 'Use /psyche trace, trace export, trace clear or replay.';
  const archive = store.read(agentId);
  const n = archive.frames.length;
  if (!n) return 'No trace frames yet.';
  if (command === 'trace') return [
    `PsycheFlow · ${n} frames · most recent first`, ...archive.frames.slice(-8).reverse().map(traceLine),
  ].join('\n');
  if (command === 'replay') {
    try {
      verifyTrace(archive);
      return `Replay matched ${n}/${n} frames. Live state unchanged.`;
    } catch (error) {
      return `Replay failed. ${error instanceof Error ? error.message : 'Invalid frame'}`;
    }
  }
  if (!deps.stateDir) return 'Local export unavailable.';
  try {
    const file = await exportTrace(archive, deps.stateDir());
    return `Saved ${n} verified frames under the OpenClaw state directory in ${file}. Open a PsycheFlow viewer and import the file. Keep it private.`;
  } catch {
    return 'Could not export the trace. Check /psyche replay and state directory permissions.';
  }
}

export function createPsycheCommand(deps: CommandDeps) {
  return {
    name: 'psyche',
    description: 'Inspect status, mood, schedule, diagnostics and replay. Use /psyche help for commands.',
    acceptsArgs: true,
    requireAuth: true,
    async handler(ctx: CommandContextLike): Promise<CommandResult> {
      const cfg = deps.getConfig();
      const decision = authorizeTool({ agentId: ctx.agentId, sessionKey: ctx.sessionKey }, cfg);
      if (!decision.allowed || !decision.agentId) return { text: NOT_WHITELISTED };
      const agentId = decision.agentId;
      const parts = (ctx.args ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      const sub = parts[0] ?? '';
      if (sub === 'trace' || sub === 'replay') return { text: await traceCommand(deps, agentId, parts.join(' ')) };
      if (sub === 'diagnostics') return { text: renderDiagnostics(agentId, cfg, deps.diagnostics) };
      if (sub === 'help') return { text: HELP };
      const reset = parts.join(' ') === 'reset core' || parts.join(' ') === 'mood reset';
      if (!reset && (parts.length > 1 || !['', 'status', 'mood', 'schedule', 'verbose'].includes(sub))) {
        return { text: `Unknown argument: ${sub}\n\n${HELP}` };
      }

      let state: AgentState;
      try {
        if (reset) {
          await deps.store.withAgentLock(agentId, async () => {
            const st = await deps.store.get(agentId);
            await deps.store.set(agentId, resetCore(st, cfg, 'core'));
            deps.traces?.clear(agentId);
          });
          return { text: 'Dynamic core reset to template defaults with current agent overrides applied.' };
        }
        state = await deps.store.get(agentId);
      } catch {
        return { text: 'Agent state is temporarily unavailable. Please retry.' };
      }
      const now = Date.now();
      if (sub === 'mood') return { text: renderMood(state, cfg, now) };
      if (sub === 'schedule') {
        return { text: formatScheduleText(
          [...cfg.scheduleItems, ...state.scheduleItems], 'today', now,
          resolveForAgent(cfg, state.overrides).timezone,
        ) };
      }
      if (sub === 'verbose') return { text: renderVerbose(state, cfg, now, deps.diagnostics?.injectionPath ?? 'combined') };
      return { text: renderStatus(state, cfg, now) };
    },
  };
}
