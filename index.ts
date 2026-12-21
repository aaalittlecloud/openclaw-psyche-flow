import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { resolveConfig, type ResolvedConfig } from "./src/config.js";
import { AgentStateStore } from "./src/state-store.js";
import {
  TemplateStore, ScheduleStore, templateFromConfig, scheduleFromConfig, mergeTemplateConfig,
} from "./src/config-store.js";
import { authorizeInjection, type AgentContextLike } from "./src/whitelist.js";
import { applyTurn } from "./src/turn.js";
import { extractOutputs } from "./src/adapters/outputs.js";
import { renderInjection } from "./src/injection.js";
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
  description: "Living inner state for OpenClaw agents: Plutchik emotions, two-process sleepiness, friction, a schedule, cron events and partner-specific relational style, injected each turn and driven by eleven model tools.",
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
            // One host-side chain: event roll → input translation → facade step
            // → next state. Nothing here writes core or event bookkeeping on its own.
            const outcome = applyTurn(base, config, now, [], { roll: true });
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
      };
      api.registerTool(
        ((toolContext: AgentContextLike) => createTools(deps, toolContext)) as never,
        { optional: false },
      );
      api.registerCommand(createPsycheCommand({ store, getConfig: () => config }) as never);
      log.info("registration complete: bridge facade with relational gate, eleven tools and /psyche ready");
    } catch (error) {
      log.error(`registration failed; plugin stays dormant: ${errText(error)}`);
    }
  },
});
