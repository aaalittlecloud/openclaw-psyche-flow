import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { resolveConfig, type ResolvedConfig } from "./src/config.js";
import { AgentStateStore } from "./src/state-store.js";
import {
  TemplateStore, ScheduleStore, templateFromConfig, scheduleFromConfig, mergeTemplateConfig,
} from "./src/config-store.js";
import { authorizeInjection, authorizeTool, type AgentContextLike } from "./src/whitelist.js";
import { applyTurn } from "./src/turn.js";
import { extractOutputs } from "./src/adapters/outputs.js";
import {
  hostSignalInputs, isSignalFresh, markSignal, signalDose,
  type HostSignalFact,
} from "./src/host-signals.js";
import { renderInjection } from "./src/injection.js";
import { createDiagnostics } from "./src/diagnostics.js";
import { INJECTION_LIMITS } from "./src/config.js";
import { createTools } from "./src/tools.js";
import { createPsycheCommand } from "./src/commands.js";
import { createLog } from "./src/log.js";
import type { AgentState } from "./src/types.js";

const errText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const SHUTDOWN_FLUSH_MS = 8000;
const PROMPT_FLUSH_MS = 250;

export default definePluginEntry({
  id: "psyche-flow",
  name: "PsycheFlow",
  description: "Living inner state for OpenClaw agents: Plutchik emotions, two-process sleepiness, friction, a schedule, cron events and partner-specific relational style, injected each turn and driven by eight model tools.",
  register(api) {
    const log = createLog(api.logger);
    try {
      if (api.registrationMode === "cli-metadata") {
        log.debug("registration skipped in cli-metadata mode");
        return;
      }

      const pluginRaw = api.pluginConfig ?? {};
      let config: ResolvedConfig = resolveConfig(pluginRaw);

      const backend = api.runtime.state.openKeyedStoreV2<AgentState>({
        namespace: "psyche-flow", maxEntries: 64,
      });
      const store = new AgentStateStore(backend, () => config, undefined, log);
      api.lifecycle?.onDispose?.(async () => {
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
      const diagnostics = createDiagnostics();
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
        if (!config.hostSignalsEnabled) return;
        const decision = authorizeTool(ctx as AgentContextLike, config);
        if (!decision.allowed || !decision.agentId) return;
        const failed = typeof event.error === 'string' && event.error.trim() !== '';
        const id = typeof ctx.toolCallId === 'string' && ctx.toolCallId !== ''
          ? `tool:${ctx.toolCallId}` : '';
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

      // before_prompt_build: roll events -> translate to PsycheInput[] -> ONE facade step -> pure render.
      api.on("before_prompt_build", async (_event, ctx) => {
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
          const now = Date.now();
          const view = await store.withAgentLock(key, async () => {
            const base = await store.get(key);
            // Consume the opt-in host-outcome queue: dedupe → translate → inputs.
            // These join the SAME batch as cron events, so there is still only
            // one facade step and no parallel mutation path.
            const queued = pendingSignals.get(key) ?? [];
            pendingSignals.delete(key);
            const seen = seenSignals.get(key) ?? {};
            const fresh = queued.filter((f) => isSignalFresh(seen, f.id, now));
            diagnostics.noteConsumed(key, fresh.length, queued.length - fresh.length);
            // Audit trail: kind + mapped dose + outcome only, no ids or text.
            for (const f of fresh) {
              diagnostics.noteSignalOutcome(key, f.kind, signalDose(f), 'consumed', now);
            }
            for (const f of queued) {
              if (!fresh.includes(f)) diagnostics.noteSignalOutcome(key, f.kind, signalDose(f), 'deduped', now);
            }
            let nextSeen = seen;
            for (const f of fresh) if (f.id) nextSeen = markSignal(nextSeen, f.id, now);
            if (fresh.length > 0) seenSignals.set(key, nextSeen);
            const hostInputs = hostSignalInputs(fresh, now);

            // One host-side chain: event roll → input translation → facade step
            // → next state. Nothing here writes core or event bookkeeping on its own.
            const outcome = applyTurn(base, config, now, hostInputs, { roll: true });
            await store.set(key, outcome.state);
            // Event consumption is not recomputable from clocks; give the
            // write a short bounded chance to settle before returning.
            await store.flush(key, PROMPT_FLUSH_MS);
            return outcome;
          });

          const dynamic = renderInjection(
            view.state, view.cfg, now, view.output,
          );
          if (dynamic === "") {
            log.error(`before_prompt_build: guard exceeds the ${config.injectionMode} budget for agent ${key}`);
          } else {
            diagnostics.noteInjection(key, [...dynamic].length, config.injectionMode, INJECTION_LIMITS[config.injectionMode], now);
            log.debug(`before_prompt_build: appended ${[...dynamic].length} chars for agent ${key}`);
          }
          return { appendContext: dynamic };
        } catch (error) {
          log.warn(`before_prompt_build failed: ${errText(error)}`);
          return;
        }
      });

      // agent_end: durable, restart-safe idempotent output accrual through the facade.
      api.on("agent_end", async (event, ctx) => {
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
        const outputs = extractOutputs(event.messages);
        if (outputs.textLength + outputs.voiceChars + outputs.stickerCount + outputs.mediaCount <= 0) return;

        try {
          const now = Date.now();
          const recorded = await store.commitWithRun(key, runId, (base) => applyTurn(base, config, now, [{
            kind: 'output', runId: String(runId ?? ''),
            text: outputs.textLength, voice: outputs.voiceChars,
            sticker: outputs.stickerCount, media: outputs.mediaCount,
          }]).state);
          if (recorded) log.debug(`agent_end: fatigue and friction accrued for agent ${key}`);
          else log.debug(`agent_end: duplicate run ${String(runId)} skipped`);
        } catch (error) {
          log.warn(`agent_end failed: ${errText(error)}`);
        }
      });

      const deps = {
        store,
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
      api.registerCommand(createPsycheCommand({ store, getConfig: () => config, diagnostics }) as never);
      log.info("registration complete: bridge facade with relational gate, eight tools and /psyche ready");
    } catch (error) {
      log.error(`registration failed; plugin stays dormant: ${errText(error)}`);
    }
  },
});
