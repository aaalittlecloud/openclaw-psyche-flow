# PsycheFlow

[Interactive demo](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html) · [Experiment results](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html#research) · [中文](README.zh-CN.md) · [Detailed reference](docs/REFERENCE.md)

An [OpenClaw](https://docs.openclaw.ai) plugin giving an agent a **living inner state**, maintained by the agent through model tools. A zero-dependency core owns the mathematics; a thin bridge is the only input path; rendering consumes one frozen snapshot.

> **Version 4.2.0 · state schema v4.** Eight independent Plutchik intensities on a Russell valence–arousal plane, biphasic decay, two-process sleep, mood drift, Big Five personality, appraisal-driven emotions and evolving partner-specific relationships.

## Architecture

| Layer | State | Changes via |
| --- | --- | --- |
| Core (`src/core/**`) | emotion logits + slow phase, sleep pressure `S`, friction, mood drift, four clocks | Pure `step(state, now, cfg, events)` — no host imports. |
| Bridge (`src/bridge/**`) | circadian phase, repeat discounts, per-partner relations, support buffer | Translates `PsycheInput` to `CoreEvent[]`, split into elapsed rate intervals, runs one `step()`. |
| Host / render | `AgentState` v4 = core + bridge runtime + schedule/events/overrides | Renders from the frozen `BridgeOutput` only. |

Three orthogonal systems: **emotions** (8 independent intensities), **sleepiness** (`S` + circadian alerting), **friction** (independent output-cost scalar). The global schedule defaults to daily sleep 23:00–06:00 and three meals (07:30, 12:00, 18:00); sleep and mood drift follow elapsed intervals even across silent nights. The plugin returns the current state via `appendSystemContext` on each prompt build.

**Long sessions.** In a local embedded test with OpenClaw 2026.12.17 and a mock OpenAI-compatible endpoint, the host kept the initial system prompt and sent subsequent changes as system prompt updates. With a changing state, three consecutive requests contained 1, 2 and 3 state blocks respectively. Updates tell the model to use the newer sections, but earlier blocks still occupy context.

## Boundaries

| Question | Answer |
| --- | --- |
| Sends messages or truncates output? | **No** — state is soft guidance injected into the prompt. |
| Affects non-whitelisted agents? | Check `allSessions` and `trustHostSender`; host-validated external senders can be admitted without a listed agent. |
| Can the model escalate privileges? | **No** — whitelist, tracing and hook grants are admin-only in `openclaw.json`. |
| Can it write core state directly? | **No** — self-reports and cron events submit affect deltas; output counts return via `output`. |
| Builds its own memory or reads message text? | **No** — fact/dialogue memory belongs to OpenClaw memory-core; stress level is reported explicitly, no text field is read. |
| Double-counts duplicate `agent_end`? | **No** — run ids are claimed atomically and persisted across restarts. |

## Install and setup

Requires Node `>=24.16.0 <25 || >=26.1.0` (OpenClaw 2026.12.17).

When upgrading directly from 2026.11.5, rename `allowPromptInjection` to `allowPromptModification` under `plugins.entries.psyche-flow.hooks`, keeping the original boolean. Leave `allowConversationAccess` unchanged. The `plugins inspect` response still uses `policy.allowPromptInjection` for compatibility. See the [migration guide](https://docs.openclaw.ai/gateway/doctor/config-migrations).

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
openclaw plugins inspect psyche-flow --runtime --json   # loaded = success
```

`whitelist` starts empty. For a strict agent list, leave `allSessions` off and set `trustHostSender` to `false`. From source, install the packed artifact (`--link .` fails at sidecar startup): `npm install && npm run build && npm pack`, then `openclaw plugins install npm-pack:./openclaw-psyche-flow-4.2.0.tgz --force --accept-capabilities`. Expect `status=loaded`, hooks `before_prompt_build` + `agent_end` (plus `after_tool_call` + `message_sent` when `hostSignalsEnabled` is on), and five tools. Other fields are optional — see the [detailed reference](docs/REFERENCE.md#1-configuration).

## Tools and commands

| Tool | Purpose |
| --- | --- |
| `psyche_report` | `kind=appraisal` (event dimensions + optional strategy), `affect` (≤3 emotion deltas), `stress` (opt-in level 0..1), `regulation` (reappraisal/suppression), `relation` (define/event/select/query/remove). Call only for what actually happened. |
| `psyche_schedule` | `action=query/add/update/remove` — weekly or one-off routine with an observable activity `kind`; dated exceptions take priority. |
| `psyche_event` | `action=query/add/update/remove` — cron events that fire at most once per matching minute. |
| `psyche_config` | `action=query/set` — inspect or change safe settings; `scope=global` writes new-agent defaults. |
| `psyche_state_reset` | Reset all state or one subsystem (`emotions`, `sleepiness`, `friction`, `schedule`, `events`, `config`, `relations`). |

| Slash command | Result |
| --- | --- |
| `/psyche` · `/psyche verbose` · `/psyche mood` | Concise status · full detail · intensities and sleepiness |
| `/psyche reset core` (alias `/psyche mood reset`) | Reset the dynamic core using this agent's effective profile |
| `/psyche diagnostics` · `/psyche schedule` · `/psyche help` | Read-only audit · today's schedule · command list |

The mechanism guide — loop, tool roles, normal-looking values, full persona id list — is a bundled skill (`skills/psyche-flow/SKILL.md`), loaded on demand. Diagnostics and traces stay out of model prompts.

## Appraisal, relationships and study

Use `psyche_report(kind=appraisal)` once per new event. Report goal impact, relevance, certainty and control, optionally agency and unexpectedness; add `partnerId` and `event` for a social event to evaluate against prior experience and update that relationship in one call.

```json
{"kind":"appraisal","strategy":"distraction","strength":0.7,"goalImpact":-0.6,"relevance":0.7,"certainty":0.45,"control":0.3,"agency":"unknown","partnerId":"P01","event":"conflict"}
```

Uncertain obstacles let traits shift perceived control; `strategy` applies only when distraction or reappraisal was actually used during the event. Apology and completed restitution relieve only the latest rupture; follow-through gradually changes reliability judgment. See [model notes](docs/REFERENCE.md#7-appraisal-and-relationships) and the [appraisal, regulation and repair study](docs/APPRAISAL.md).

The [experiment charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html#research) use 640 valid DeepSeek Flash generations on 4.2.0: refitted learning rates lost to a constant on held-out projects, and forecast rescaling overestimated breaches by 18.02 points on average. Plugin defaults remain unchanged. [Methods and limitations](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/main/docs/EXPERIMENTS.md).

## Trace and replay

Open the [interactive charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html) to compare 180-day scenarios, try regulation strategies in the 24-hour demo, or import a trace locally. For offline use, run `npm run build:site` and open `dist/site/en.html`.

Recording is off by default. Set `plugins.entries.psyche-flow.config.traceEnabled` to `true` in `openclaw.json` and reload, then use:

| Command | Result |
| --- | --- |
| `/psyche trace` · `/psyche replay` | Show up to 8 recent transitions · deterministically recompute the retained window |
| `/psyche trace export` · `/psyche trace clear` | Export a verified JSON file · clear this agent's in-memory window |

The window holds up to 64 transitions per agent, omits conversation text, and aliases partner and schedule ids. Exports contain timestamps, personality parameters and relational dynamics — keep them private. See [replay semantics](docs/REFERENCE.md#6-replay).

## Injected prompt

All model-facing text lives in `src/messages.ts`; `src/injection.ts` renders the frozen snapshot in three tiers: **lean** (bare cue), **standard** (short rule), **max** (full guidance).

```text
<psyche-flow>
<tier-specific trust guard>
<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <activity>
Today: <events>    Next: <schedule>     (omitted when empty)
</data>
Mood: <emotions furthest from baseline, ≤3, faint/moderate/marked/strong>
Friction: <band>               (only ≥15)
<energy line> <tier rule>
<tier-specific behavior rule + temperament style hint>
</psyche-flow>
```

Only the inner `<data>` wrapper is disowned; mood, friction and energy are the agent's own state. Mood selects by deviation from each emotion's own baseline, and over-tier budgets shrink data before dropping whole lines.

## Verification

```bash
npm run verify                        # build + all unit tests
node scripts/register-smoke.mjs       # registered hooks and tools
```

Tests check **internal consistency** only — pure transitions, bounded values, determinism, sanitizers, tool and manifest contracts — not external validity. Coefficients are engineering calibrations; cited literature anchors forms and directions, not parameter values for an AI. Treat the plugin as a **state simulator**, not a validated personality model or clinical instrument.

| Symptom | Fix |
| --- | --- |
| No injection, no tools | Add the agent id to `whitelist` or set `allSessions: true` |
| `Plugin entry is outside its captured source package` | Install the packed artifact, not `--link` |
| Hooks not active | Grant `allowPromptModification` and `allowConversationAccess` |
| `psyche_config` rejects patch | Model patches use safe config keys; mood changes use `psyche_report(kind=affect)` |

## Acknowledgments

Special thanks to **GPT-6.3 Astra** and **DeepSeek V4 Pro** for their help throughout the development of PsycheFlow.

---

MIT — see [LICENSE](LICENSE). Author [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow).
