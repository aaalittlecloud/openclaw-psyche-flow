# PsycheFlow

[Interactive demo](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html) · [Experiment results](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html#research)

English · [中文](README.zh-CN.md) · [Detailed reference](docs/REFERENCE.md)

An [OpenClaw](https://docs.openclaw.ai) plugin that gives an agent a **living inner state**, maintained by
the agent itself through model tools. A zero-dependency scientific core owns the mathematics; one thin
bridge is the only input path; rendering consumes a single frozen snapshot. There is no second set of
mathematics in the host layer.

> **Version 4.2.0 · state schema v4.** Eight independent Plutchik intensities on a Russell
> valence–arousal plane, biphasic decay, two-process sleep, mood drift and Big Five personality. Every
> change flows through one `advance()` facade and exactly one core `step()`.

---

## What it does

| Layer | State | Changes via |
| --- | --- | --- |
| Core (`src/core/**`) | emotion logits + slow phase, homeostatic `S`, friction, mood drift, four clocks | Pure `step(state, now, cfg, events)` — no host imports. |
| Bridge (`src/bridge/**`) | circadian phase, repeat counts, per-partner relations, support buffer | Translates each `PsycheInput` to one `CoreEvent[]`, runs one `step()`. |
| Host / render | `AgentState` v4 = core + bridge runtime + schedule/events/overrides | Renders from the frozen `BridgeOutput` only; never re-derives intensity. |

Three orthogonal systems: **emotions** (8 independent intensities, co-occurrence allowed), **sleepiness**
(homeostatic `S` + circadian alerting), **friction** (independent output-cost scalar). The agent maintains
its own state through tools; tool changes use plugin storage. The plugin leaves `openclaw.json` unchanged. The whitelist is admin-only
(`openclaw.json`).

## Boundaries and safety

| Question | Answer |
| --- | --- |
| Sends messages on its own? | **No** — it only injects a state block into the prompt. |
| Truncates output? | **No** — sleepiness, friction and regulation are soft guidance only. |
| Affects non-whitelisted agents? | Check `allSessions` and `trustHostSender`. Eligible host-validated external senders can be admitted without a listed agent. |
| Can the model escalate privileges? | **No** — the whitelist lives only in `openclaw.json`. |
| Can it write core state directly? | **No** — `psyche_report(kind=affect)` and cron events submit affect deltas; output counts return via `output`. |
| Builds its own memory? | **No** — fact/dialogue memory belongs to OpenClaw memory-core; this plugin only maps structural events and self-reports into inner-state deltas. |
| Reads message text to infer emotion? | **No** — stress level is reported explicitly by the model; there is no text field to read. |
| Double-counts duplicate `agent_end`? | **No** — run ids are claimed atomically and persisted across restarts. |

---

## Install

Requires OpenClaw ≥ 2026.11.5 and its Node range: ≥ 24.16.0 `<25` or ≥ 26.1.0.

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json   # loaded = success
```

From source, install the **packed artifact** (`--link .` fails at sidecar startup):

```bash
npm install && npm run build && npm pack
openclaw plugins install npm-pack:./openclaw-psyche-flow-4.2.0.tgz --force --accept-capabilities
openclaw plugins enable psyche-flow
```

Expect `status=loaded`, hooks `before_prompt_build` + `agent_end` (plus `after_tool_call` +
`message_sent` when `hostSignalsEnabled` is on), and five tools.

## First-time setup

```bash
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptInjection true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
```

`whitelist` starts empty. For a strict agent list, leave `allSessions` off and set `trustHostSender` to `false`. Enable the hook permissions above explicitly. All other fields are
optional — see the [detailed reference](docs/REFERENCE.md#1-configuration).

---

## Slash command

`/psyche` reads through the same facade as the hooks but never rolls events or persists a view.

| Invocation | Result |
| --- | --- |
| `/psyche` | Concise status: agent, whitelist, mood, sleepiness, friction, activity, schedule |
| `/psyche verbose` | Full detail: intensities, logits/slow phases, `S`, bridge runtime, config |
| `/psyche mood` | Eight intensities, sleepiness, friction |
| `/psyche reset core` (alias `/psyche mood reset`) | Reset the dynamic core using the current agent's profile. Keep relationships and configuration. |
| `/psyche diagnostics` | Read-only audit: injection sizes, host-signal totals, stress doses, recent kind/dose/outcome records |
| `/psyche schedule` · `/psyche help` | Today's schedule · command list |

Diagnostics and traces stay out of model prompts.

## Appraisal and evolving relationships

Use `psyche_report(kind=appraisal)` for a new event. Report goal impact, relevance, certainty and
control, optionally agency and unexpectedness. Add both `partnerId` and `event` to evaluate a
social event against prior experience and update that relationship in one call. **Report each
episode once.** Skip the separate affect and relationship reports for that episode.

```json
{"kind":"appraisal","strategy":"distraction","strength":0.7,"goalImpact":-0.6,"relevance":0.7,"certainty":0.45,"control":0.3,"agency":"unknown","partnerId":"P01","event":"conflict"}
```

Uncertain obstacles leave room for the agent's traits to shift perceived control.
Include `distraction` or `reappraisal` only when used during this negative event. Omit both
strategy and strength otherwise. Try both strategies in the 24-hour demo at 14:00.
In the 180-day demos, compare an apology, completed restitution and subsequent reliability.
Only the latest rupture is eligible for targeted relief.

The viewer replays recorded traces and recomputes them deterministically. See the
[model notes](docs/REFERENCE.md#7-appraisal-and-relationships) and the
[appraisal, regulation and repair study](docs/APPRAISAL.md).

### Longitudinal dialogue study

The [latest study](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html#research) used 640 valid DeepSeek Flash generations on 4.2.0. Refitted learning rates lost to a constant on held-out projects. Rescaling overestimated forecasts at breaches by 18.02 points on average in the extension. The plugin retains its original rates. See [methods and limitations](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/main/docs/EXPERIMENTS.md).

## Trace and replay

Open the [interactive charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html). Select a point on the curve or a key event. Compare the same day across the two 180-day scenarios or try different regulation strategies in the daily demo. Imported JSON stays in the browser. For offline access, run `npm run build:site` and open `dist/site/en.html`.

Sleep pressure and mood drift follow the elapsed sleep and wake intervals even across silent nights. Dated exceptions take priority over recurring slots. The live state is returned via `appendSystemContext` on each prompt build and kept out of user messages.

To record new transitions, set `plugins.entries.psyche-flow.config.traceEnabled` to `true` in
`openclaw.json` and reload the plugin. Recording defaults to off. After some activity, use
the following commands in an authorized session.

| Command | Result |
| --- | --- |
| `/psyche trace` | Show up to eight recent transitions for this agent. |
| `/psyche replay` | Recompute the retained window and report the first mismatch without writing live state. |
| `/psyche trace export` | Write a verified JSON file under `psyche-flow/` in the OpenClaw state directory. Select **Import trace** in the viewer to load it. |
| `/psyche trace clear` | Clear this agent's in-memory window. Existing files remain on disk. |

The window holds up to 64 transitions per agent. Traces omit conversation text and replace
partner and schedule identifiers with temporary aliases. Exports contain timestamps, personality
parameters and relational dynamics. Keep them private. See [replay semantics](docs/REFERENCE.md#6-replay).

## Model tools

| Tool | Purpose |
| --- | --- |
| `psyche_report` | One entry for self-reports: `kind=appraisal` (event dimensions and optional strategy), `affect` (≤3 emotion deltas), `stress` (opt-in level 0..1), `regulation` (reappraisal/suppression), `relation` (define/event/select/query/remove). Call only for what actually happened. |
| `psyche_schedule` | `action=query/add/update/remove` — weekly or one-off schedule with an observable activity `kind`. |
| `psyche_event` | `action=query/add/update/remove` — cron events that fire at most once per matching minute. |
| `psyche_config` | `action=query/set` — inspect or change safe settings; `scope=global` writes new-agent defaults. |
| `psyche_state_reset` | Reset all dynamic state or one subsystem (`emotions`, `sleepiness`, `friction`, `schedule`, `events`, `config`, `relations`). |

The global schedule defaults to daily sleep 23:00–06:00 and three meals (07:30, 12:00, 18:00); edit it with `psyche_schedule`, or set `scheduleItems: []` in the plugin config to disable.

The mechanism guide — loop, tool roles, normal-looking values, hard boundaries, full persona id list — is
a bundled skill (`skills/psyche-flow/SKILL.md`), loaded on demand rather than resident in every tool
description. The whitelist, tracing and hook permissions are administrator settings.

---

## The injected prompt

All model-facing text lives in `src/messages.ts`; `src/injection.ts` renders the frozen snapshot. Every
tier has three levels: **lean** (bare cue), **standard** (short rule), **max** (full guidance).

```text
<psyche-flow>
<tier-specific trust guard>
<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <activity>
Today: <events>    Next: <schedule>     (omitted when empty)
</data>
Mood: <emotions furthest from their own baseline, ≤3, bands faint/moderate/marked/strong> <tier rule>
Friction: <band> <tier rule>          (only ≥15)
<energy line> <tier rule>
<tier-specific behavior rule + temperament style hint>
</psyche-flow>
```

- Only the inner `<data>` wrapper is disowned; mood/friction/energy are the agent's own state.
- `<data>` free text is HTML-escaped, so a close tag in a note cannot escape the region.
- Mood is selected by deviation from each emotion's own baseline, not absolute intensity, so a
  low-baseline negative emotion that moved is not hidden by a high-baseline positive one at rest.
  When nothing deviates, the line says all feelings are near baseline.
- The temperament hint is a Big-Five-derived style cue only; the active persona is for reference and is
  not rendered as a role. Over the tier ceiling, data shrinks first, then whole lines drop; the skeleton
  fails closed.

## Verification

```bash
npm run verify                        # build + all unit tests
node scripts/register-smoke.mjs       # registered hooks and tools
openclaw plugins inspect psyche-flow --runtime --json
```

The suite checks **internal consistency** only — pure transitions, bounded values, monotonic sleep
pressure, determinism, sanitizers, tool and manifest contracts. It does **not** establish external
validity. Every coefficient is an engineering calibration; cited literature anchors forms and
directions, not parameter values for an AI. Treat the plugin as a **state simulator**, not a validated
personality model or clinical instrument.

| Symptom | Fix |
| --- | --- |
| No injection, no tools | Add the agent id to `whitelist` or set `allSessions: true` |
| `Plugin entry is outside its captured source package` | Install the packed artifact, not `--link` |
| Hooks not active | Grant `allowPromptInjection` and `allowConversationAccess` |
| Settings panel empty | Check `inspect` for `configSchema`; reinstall if absent |
| `psyche_config` rejects patch | Model patches use safe config keys; mood changes use `psyche_report(kind=affect)` |

## Acknowledgments

Special thanks to **GPT-6.3 Astra** and **DeepSeek V4 Pro** for their help throughout the development of PsycheFlow.

---

MIT — see [LICENSE](LICENSE). Author [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow).
