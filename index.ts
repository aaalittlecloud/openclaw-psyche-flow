import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { resolveConfig, type ResolvedConfig } from "./src/config.js";
import { AgentStateStore } from "./src/state-store.js";
import {
  TemplateStore, ScheduleStore, templateFromConfig, scheduleFromConfig, mergeTemplateConfig,
} from "./src/config-store.js";
import { authorizeInjection, authorizeTool, resolveAgentIdStrict, type AgentContextLike } from "./src/whitelist.js";
import { applyTurn, type TurnResult } from "./src/turn.js";
import { TraceStore } from "./src/trace-store.js";
import { extractTurnOutputs } from "./src/adapters/outputs.js";
import {
  hostSignalInputs, partitionSignals, signalDose,
  type HostSignalFact,
} from "./src/host-signals.js";
import { renderInjection, renderSplitInjection } from "./src/injection.js";
import { attachSnapshot, RunSnapshots } from "./src/request-injection.js";
import { createDiagnostics } from "./src/diagnostics.js";
import { INJECTION_LIMITS } from "./src/config.js";
import { createTools, TOOL_NAMES } from "./src/tools.js";
import { createPsycheCommand } from "./src/commands.js";
import { createLog } from "./src/log.js";
import type { AgentState } from "./src/types.js";

const errText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const SHUTDOWN_FLUSH_MS = 8000;
const PROMPT_FLUSH_MS = 250;
const OWN_TOOLS = new Set<string>(Object.values(TOOL_NAMES));

export default definePluginEntry({
  id: "psyche-flow",
  name: "PsycheFlow",
  description: "Living inner state for OpenClaw agents: appraisal-driven Plutchik emotions, two-process sleepiness, friction, a schedule, cron events and evolving partner-specific relationships with repair, injected each turn and driven by six model tools.",
  register(api) {
    const log = createLog(api.logger);
    try {
      if (api.registrationMode === "cli-metadata") {
        log.debug("registration skipped in cli-metadata mode");
        return;
      }

      const pluginRaw = api.pluginConfig ?? {};
      // Only host policy can enable this path. Never trust a tool or plugin setting.
      const grants = api.config?.plugins?.entries?.['psyche-flow']?.hooks;
      const requestMode = grants?.allowModelRequest === true &&
        grants.allowPromptModification !== false && grants.allowConversationAccess !== false;
      log.info(requestMode ? 'request-scoped snapshots enabled' :
        'legacy prompt injection active. On OpenClaw 2026.12.17, enable hooks.allowModelRequest to avoid retained snapshots.');
      const snapshots = new RunSnapshots();
      let config: ResolvedConfig = resolveConfig(pluginRaw);

      const backend = api.runtime.state.openKeyedStoreV2<AgentState>({
        namespace: "psyche-flow", maxEntries: 64,
      });
      const store = new AgentStateStore(backend, () => config, undefined, log);
      api.lifecycle?.onDispose?.(async () => {
        snapshots.clear();
        await store.flushAll(SHUTDOWN_FLUSH_MS);
        await templateStore.flush(SHUTDOWN_FLUSH_MS);
        await scheduleStore.flush(SHUTDOWN_FLUSH_MS);
      });

      const templateBackend = api.runtime.state.openKeyedStoreV2<Record<string, unknown>>({
        namespace: "psyche-flow-template", maxEntries: 8,
      });
      const templateStore = new TemplateStore(templateBackend, "config:template", log);
      const scheduleBackend = api.runtime.state.openKeyedStoreV2<Record<string, unknown>>({
        namespace: "psyche-flow-schedule", maxEntries: 8,
      });
      const scheduleStore = new ScheduleStore(scheduleBackend, "config:schedule", log);

      // Opt-in host-outcome signals. Structural facts only (never message text)
      // are buffered in memory by the producer hooks and consumed by the single
      // prompt-build step. A restart dropping a few weak signals is acceptable;
      // keeping this out of persisted state avoids a second idempotency ledger.
      const pendingSignals = new Map<string, HostSignalFact[]>();
      const seenSignals = new Map<string, Record<string, number>>();
      const diagnostics = createDiagnostics(requestMode ? 'split' : 'combined');
      const traces = config.traceEnabled ? new TraceStore(log.warn) : undefined;
      const enqueueSignal = (agentId: string, fact: HostSignalFact): void => {
        const queue = pendingSignals.get(agentId) ?? [];
        queue.push(fact);
        if (queue.length > 64) queue.shift();
        pendingSignals.set(agentId, queue);
      };

      // Single-source config: persisted template fills fields the admin did not set in openclaw.json.
      let templateReady: Promise<void> | null = null;
      const ensureTemplateReady = (): Promise<void> => {
        if (!templateReady) {
          templateReady = (async () => {
            const persisted = await templateStore.load();
            const persistedSchedule = await scheduleStore.load();
            config = resolveConfig(mergeTemplateConfig(pluginRaw, persisted, persistedSchedule));
            log.info("global config resolved from a single source");
          })();
        }
        return templateReady;
      };

      // Opt-in producer hooks: buffer STRUCTURAL outcome facts only. No message
      // text, tool params or results are read. These never write state directly.
      api.on("after_tool_call", async (event, ctx) => {
        // Reporting a feeling or inspecting settings is not an external outcome.
        if (!config.hostSignalsEnabled || OWN_TOOLS.has(event.toolName)) return;
        const decision = authorizeTool(ctx as AgentContextLike, config);
        if (!decision.allowed || !decision.agentId) return;
        const failed = typeof event.error === 'string' && event.error.trim() !== '';
        const callId = ctx.toolCallId || event.toolCallId;
        const id = typeof callId === 'string' && callId !== '' ? `tool:${callId}` : '';
        enqueueSignal(decision.agentId, {
          kind: failed ? 'toolFailure' : 'toolSuccess', id, at: Date.now(),
        });
        diagnostics.noteBuffered(decision.agentId, failed ? 'toolFailure' : 'toolSuccess');
        log.debug(`after_tool_call: buffered ${failed ? 'failure' : 'success'} signal for ${decision.agentId}`);
      });

      api.on("message_sent", async (event, ctx) => {
        if (!config.hostSignalsEnabled) return;
        const decision = authorizeTool(ctx as AgentContextLike, config);
        if (!decision.allowed || !decision.agentId) return;
        const failed = event.success === false;
        const id = typeof event.messageId === 'string' && event.messageId !== ''
          ? `msg:${event.messageId}` : '';
        enqueueSignal(decision.agentId, {
          kind: failed ? 'deliveryFailure' : 'deliverySuccess', id, at: Date.now(),
        });
        diagnostics.noteBuffered(decision.agentId, failed ? 'deliveryFailure' : 'deliverySuccess');
        log.debug(`message_sent: buffered ${failed ? 'failure' : 'success'} signal for ${decision.agentId}`);
      });

      if (requestMode) {
        api.on('before_model_request', (event, ctx) => {
          if (event.runtime !== 'embedded' || event.requestKind !== 'turn') return;
          if (ctx.inputProvenance && ctx.inputProvenance.kind !== 'external_user') return;
          const current = snapshots.get(ctx);
          if (!current) return;
          const result = attachSnapshot(event.payload, current);
          const agent = resolveAgentIdStrict(ctx);
          if (agent) diagnostics.noteRequest(agent, result.status);
          if (result.status === 'attached') return { payload: result.payload };
        });
      }

      // before_prompt_build: roll events -> translate to PsycheInput[] -> ONE facade step -> pure render.
      api.on("before_prompt_build", async (_event, ctx) => {
        snapshots.drop(ctx);
        await ensureTemplateReady();
        const decision = authorizeInjection({
          agentId: ctx.agentId, sessionKey: ctx.sessionKey,
          inputProvenance: ctx.inputProvenance as AgentContextLike["inputProvenance"],
          senderId: ctx.senderId, channelContext: ctx.channelContext,
        }, config);
        if (!decision.allowed || !decision.agentId) {
          log.debug(`before_prompt_build: skipped (${decision.reason})`);
          return;
        }
        const key = decision.agentId;
        log.debug(`before_prompt_build: admitted via ${decision.reason}`);

        try {
          const { view, now } = await store.withAgentLock(key, async () => {
            const base = await store.get(key);
            const now = Date.now();
            // Consume the opt-in host-outcome queue: dedupe → translate → inputs.
            // These join the SAME batch as cron events, so there is still only
            // one facade step and no parallel mutation path.
            const queued = pendingSignals.get(key) ?? [];
            const seen = seenSignals.get(key) ?? {};
            const { fresh, deduped, nextSeen } = partitionSignals(seen, queued, now);
            const hostInputs = hostSignalInputs(fresh, now);
            const outcome = applyTurn(base, config, now, hostInputs, { roll: true });
            pendingSignals.delete(key);
            await store.set(key, outcome.state);
            traces?.record(key, 'prompt', outcome);
            if (queued.length > 0) seenSignals.set(key, nextSeen);
            diagnostics.noteConsumed(key, fresh.length, deduped.length);
            // Audit trail: kind + mapped dose + outcome only, no ids or text.
            for (const f of fresh) {
              diagnostics.noteSignalOutcome(key, f.kind, signalDose(f), 'consumed', now);
            }
            for (const f of deduped) {
              diagnostics.noteSignalOutcome(key, f.kind, signalDose(f), 'deduped', now);
            }
            // Event consumption is not recomputable from clocks; give the
            // write a short bounded chance to settle before returning.
            await store.flush(key, PROMPT_FLUSH_MS);
            return { view: outcome, now };
          });

          const args = [view.state, view.cfg, now, view.output] as const;
          const split = requestMode ? renderSplitInjection(...args) : undefined;
          if (split && !snapshots.set(ctx, split)) {
            log.warn('skipped snapshot: missing run identity or insufficient prompt budget');
            return;
          }
          const appendSystemContext = split
            ? (split.rules || split.snapshot)
            : renderInjection(...args);
          const chars = [...appendSystemContext].length + (split ? 2 + [...split.snapshot].length : 0);
          const mode = view.cfg.injectionMode;
          if (chars) diagnostics.noteInjection(key, chars, mode, INJECTION_LIMITS[mode], now);
          else log.error(`before_prompt_build: guard exceeds the ${mode} budget`);
          return { appendSystemContext };
        } catch (error) {
          log.warn(`before_prompt_build failed: ${errText(error)}`);
          return;
        }
      });

      // agent_end: durable, restart-safe idempotent output accrual through the facade.
      api.on("agent_end", async (event, ctx) => {
        snapshots.drop({ ...ctx, runId: event.runId ?? ctx.runId });
        await ensureTemplateReady();
        const decision = authorizeInjection({
          agentId: ctx.agentId, sessionKey: ctx.sessionKey,
          inputProvenance: ctx.inputProvenance as AgentContextLike["inputProvenance"],
          senderId: ctx.senderId, channelContext: ctx.channelContext,
        }, config);
        if (!decision.allowed || !decision.agentId) {
          log.debug(`agent_end: skipped (${decision.reason})`);
          return;
        }
        const key = decision.agentId;
        log.debug(`agent_end: admitted via ${decision.reason}`);

        const runId = event.runId ?? ctx.runId;
        const outputs = extractTurnOutputs(event.messages);
        if (outputs.textLength + outputs.voiceChars + outputs.stickerCount + outputs.mediaCount <= 0) return;

        try {
          let turn: TurnResult;
          const recorded = await store.commitWithRun(key, runId, (base) => {
            turn = applyTurn(base, config, Date.now(), [{
              kind: 'output', runId: String(runId ?? ''),
              text: outputs.textLength, voice: outputs.voiceChars,
              sticker: outputs.stickerCount, media: outputs.mediaCount,
            }]);
            return turn.state;
          }, () => traces?.record(key, 'output', turn));
          if (recorded) log.debug(`agent_end: fatigue and friction accrued for agent ${key}`);
          else log.debug(`agent_end: duplicate run ${String(runId)} skipped`);
        } catch (error) {
          log.warn(`agent_end failed: ${errText(error)}`);
        }
      });

      const deps = {
        store,
        traces,
        getConfig: () => config,
        setConfig: (next: ResolvedConfig) => {
          config = next;
          void templateStore.save(templateFromConfig(next));
        },
        setSchedule: (items: ResolvedConfig["scheduleItems"]) => {
          config = { ...config, scheduleItems: items };
          void scheduleStore.save(scheduleFromConfig(config));
        },
        diagnostics,
      };
      api.registerTool(
        ((toolContext: AgentContextLike) => createTools(deps, toolContext)) as never,
        { optional: false },
      );
      api.registerCommand(createPsycheCommand({
        ...deps, stateDir: () => api.runtime.state.resolveStateDir(),
      }) as never);
      log.info("registration complete: bridge facade with relational gate, six tools and /psyche ready");
    } catch (error) {
      log.error(`registration failed; plugin stays dormant: ${errText(error)}`);
    }
  },
});
