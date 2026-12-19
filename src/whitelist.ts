/**
 * openclaw-psyche-flow — identity resolution and whitelist gating (fail-closed).
 *
 * Only whitelisted agents (or allSessions=true) get the injection and tools; a missing
 * agentId or a non-external-user provenance (inputProvenance.kind ≠ external_user) is rejected.
 */
import type { ResolvedConfig } from './config.js';

/** Minimal context compatible with PluginHookAgentContext. */
export interface AgentContextLike {
  agentId?: string;
  sessionKey?: string;
  inputProvenance?: { kind?: string };
  /** Host-resolved channel sender id; inherited from the host's allowlist. */
  senderId?: string | null;
  /** Channel-owned sender details (newer host shape). */
  channelContext?: { sender?: { id?: string } };
}

export interface InjectionDecision {
  allowed: boolean;
  agentId?: string;
}

/**
 * Strict agentId resolution (fail-closed): explicit agentId → sessionKey; undefined if neither (no
 * default fallback). Only the host's own `agent:` prefix is trusted — any other prefix (e.g. a
 * channel-provided key like `discord:main`) is rejected rather than mis-parsed as an agentId. For
 * `agent:<id>` the whole remainder is the id; for a session-scoped key like `agent:main:thread:42`
 * the id is the first segment (`main`).
 */
function resolveAgentIdStrict(ctx: AgentContextLike): string | undefined {
  if (ctx.agentId && ctx.agentId.trim() !== '') return ctx.agentId.trim();
  const sk = ctx.sessionKey;
  if (typeof sk === 'string' && sk.startsWith('agent:')) {
    const id = sk.slice('agent:'.length).split(':')[0].trim();
    if (id !== '') return id;
  }
  return undefined;
}

/**
 * Host-validated sender identity. The host already applies its own allowlist to
 * senders before a turn reaches this hook; when the turn is external-user and a
 * senderId is present, inheriting it avoids duplicating the same allowlist in
 * the plugin config (the "three senders registered twice" problem).
 */
function hostSender(ctx: AgentContextLike): string | null {
  const direct = typeof ctx.senderId === 'string' ? ctx.senderId.trim() : '';
  if (direct) return direct;
  const nested = ctx.channelContext?.sender?.id;
  return typeof nested === 'string' && nested.trim() !== '' ? nested.trim() : null;
}

/**
 * Whether an identity is admitted. When `trustHostSender` is on, a host-validated
 * external-user sender is admitted WITHOUT being listed in the plugin whitelist —
 * the host already applied its own allowlist. The plugin whitelist remains a
 * superset restriction only when the flag is off.
 */
function admitted(identity: string, config: ResolvedConfig, hostValidated: boolean): boolean {
  if (config.allSessions || config.whitelist.includes(identity)) return true;
  return hostValidated && config.trustHostSender;
}

/**
 * Injection/persistence gate (used by before_prompt_build / agent_end):
 * 1) non-external-user provenance is rejected by default (subagent/tool/internal turns are not injected);
 * 2) gate: allSessions=true, or the agentId / host-validated senderId ∈ whitelist;
 * 3) a storage identity (agentId) must still resolve — the sender is only an admission identity.
 */
export function authorizeInjection(ctx: AgentContextLike, config: ResolvedConfig): InjectionDecision {
  const provenance = ctx.inputProvenance?.kind;
  if (provenance !== undefined && provenance !== 'external_user') {
    return { allowed: false };
  }
  const agentId = resolveAgentIdStrict(ctx);
  if (!agentId) return { allowed: false };
  const sender = hostSender(ctx);
  const hostValidated = provenance === 'external_user' && sender !== null;
  const ok = admitted(agentId, config, hostValidated);
  if (!ok) return { allowed: false };
  return { allowed: true, agentId };
}

/**
 * Tool gate (fail-closed): a real agentId must be resolvable from trusted context (no default
 * fallback), and either it or the host-validated sender must be admitted.
 */
export function authorizeTool(ctx: AgentContextLike, config: ResolvedConfig): InjectionDecision {
  const agentId = resolveAgentIdStrict(ctx);
  if (!agentId) return { allowed: false };
  const sender = hostSender(ctx);
  // Tool calls carry no provenance gate; only trust a sender the host marked external.
  const hostValidated = ctx.inputProvenance?.kind === 'external_user' && sender !== null;
  const ok = admitted(agentId, config, hostValidated);
  if (!ok) return { allowed: false };
  return { allowed: true, agentId };
}
