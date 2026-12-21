# PsycheFlow

English · [中文](README.zh-CN.md)

An [OpenClaw](https://docs.openclaw.ai) plugin that gives an agent a **living inner state**, maintained by
the agent itself through model tools. A zero-dependency scientific core owns the mathematics; one thin
bridge is the only input path; rendering consumes a single frozen snapshot. There is no second set of
mathematics in the host layer.

> **Version 3.2.6 · state schema v4.** Eight independent Plutchik intensities on a Russell
> valence–arousal plane, biphasic decay and a smooth wheel-coupling kernel. Borbély/Daan two-process
> sleep. Mood drift declines linearly in waking rest (Jangraw 2023) and recovers exponentially in sleep.
> Big Five personality. Every change flows through one `advance()` facade and exactly one core `step()`.

---

## 1. What it does

| Layer | State | Changes via |
| --- | --- | --- |
| Core (`src/core/**`) | `CoreState`: emotion logits + slow phase, homeostatic pressure `S`, friction, mood drift, four monotonic clocks | Pure `step(state, now, cfg, events)` — no host imports, no knowledge of hooks, tools, cron or OpenClaw. |
| Bridge (`src/bridge/**`) | `BridgeRuntimeState`: circadian phase, repeat counts, per-partner relations, support buffer | Translates every `PsycheInput` to one `CoreEvent[]`, applies four gates, runs one `step()`. Relations live here; the core has no notion of a person. |
| Host / render | `AgentState` v4 = core + bridge runtime + schedule/events/overrides | Renders from the frozen `BridgeOutput` only; never re-derives intensity from logits or calls `step()`. |

Three orthogonal systems:

| System | State | Anchor |
| --- | --- | --- |
| Emotions | joy, trust, fear, surprise, sadness, disgust, anger, anticipation — independent intensities, no softmax, no sum-to-1 | Plutchik wheel + Russell circumplex (Barrett & Russell 1998); positive and negative affect co-occur (Watson & Tellegen 1985). |
| Sleepiness | Homeostatic `S` plus circadian alerting `C`; shown as `clamp(S − C + masking, floor, ceiling)` | Daan, Beersma & Borbély 1984: τw 18.2 h, τs 4.2 h. Alerting peaks 17:00 → sleepiness peaks ≈05:00. |
| Friction | Independent 0..100 scalar | Engineering accumulator for output cost; never writes into the emotion distribution. |

The agent maintains its own state through tools; the plugin never edits your config. The whitelist is
admin-only (`openclaw.json`). Whitelisted agents may write the global schedule and new-agent defaults.

---

## 2. Boundaries and safety

| Question | Answer |
| --- | --- |
| Sends messages on its own? | **No** — it only injects a state block into the prompt. |
| Truncates output? | **No** — sleepiness, friction and regulation are soft guidance only. |
| Affects non-whitelisted agents? | **No** — fail-closed: neither injection nor tools. |
| Can the model escalate privileges? | **No** — the whitelist lives only in `openclaw.json`. |
| Can it write core state directly? | **No** — `psyche_feel` and cron events submit affect deltas; output counts return via `output`. |
| Writes files or changes config? | **No** — state lives in the host's keyed store. |
| Builds its own memory? | **No** — fact/dialogue memory belongs to OpenClaw memory-core; this plugin only maps structural events and self-reports into inner-state deltas. |
| Double-counts duplicate `agent_end`? | **No** — run ids are claimed atomically and persisted across restarts. |

---

## 3. Install

Requires OpenClaw ≥ 2026.11.5 and the Node.js range it declares: ≥ 24.16.0 `<25` or ≥ 26.1.0.
This plugin follows the host's own `engines`; use a host-supported Node version.

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json   # loaded = success
```

From source — install the **packed artifact** (`--link .` and `plugins.load.paths` fail at sidecar
startup with `Plugin entry is outside its captured source package`):

```bash
npm install && npm run build && npm pack
openclaw plugins install npm-pack:./openclaw-psyche-flow-3.2.6.tgz --force --accept-capabilities
openclaw plugins enable psyche-flow
```

Expect `status=loaded`, hooks `before_prompt_build` + `agent_end` (plus `after_tool_call` + `message_sent`
when `hostSignalsEnabled` is on), and ten tools.
Uninstall: `openclaw plugins uninstall psyche-flow --force`.

---

## 4. First-time setup

```bash
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
```

Or edit `openclaw.json`:

```json5
{ "plugins": { "entries": { "psyche-flow": {
  "enabled": true,
  "hooks": { "allowPromptModification": true, "allowConversationAccess": true },
  "config": { "whitelist": ["main"] }
} } } }
```

`whitelist` is empty by default (fail-closed); both hooks are denied by default. All other fields are
optional (section 7).

---

## 5. Slash command

`/psyche` reads through the same facade as the hooks but never rolls events or persists a view.

| Invocation | Result |
| --- | --- |
| `/psyche` | Concise status: agent, whitelist, mood, two-process sleepiness, friction, activity, schedule, events |
| `/psyche verbose` | Full detail: all intensities, logits/slow phases, `S`, bridge runtime, config, today's schedule |
| `/psyche mood` | Eight intensities, sleepiness, friction |
| `/psyche mood reset` | Reset the dynamic core to template defaults |
| `/psyche diagnostics` | Read-only audit: injection sizes, host-signal totals and recent kind/dose/outcome records |
| `/psyche schedule` · `/psyche help` | Today's schedule · command list |

Uses the same whitelist gate as tools. Diagnostics are user-facing only — never injected into the model prompt and never persisted.

---

## 6. Model tools

| Tool | Purpose |
| --- | --- |
| `psyche_feel` | Report a genuine mood change: `deltas` of ≤3 emotions in −1..1. Wheel coupling eases opposites and lifts neighbours. No `calm`/sleepiness/friction key. |
| `psyche_schedule_set` / `_query` | Maintain/query weekly or one-off schedule. Add: `title/start/end/kind` + one of `weekday/date`, optional `intensity` (0..1). `kind` is an observable activity (`sleep`/`rest`/`work`/`exercise`/`meal`/`social`/`light`/`screen`), not an invented rate: `sleep` selects sleep mode; while awake all activities accumulate `S` (work/exercise shorten τw, rest lengthens it) — **awake pressure only rises**. Meal/social/exercise/light cue the clock at their start. `scope=global` writes the shared schedule. |
| `psyche_event_set` / `_query` | Cron events. `emotionDelta` ≤3 Plutchik ids → affect delta; `sleepinessDelta` is a signed dose (positive adds, negative relieves). Cron: `minute hour day-of-month month day-of-week` (dow 1-7, mutually exclusive with day-of-month). |
| `psyche_config_set` / `_query` | Change/inspect safe settings; `scope=global` writes new-agent defaults. Unknown keys, non-finite numbers and direct state writes rejected. `config_query` labels valid-but-odd values: all-zero Big Five = `balanced`, `age` unset = optional, host-allowlisted senders need no plugin entry. |
| `psyche_state_reset` | Reset all dynamic state or one subsystem (emotions, sleepiness, friction, schedule, events, config). |
| `psyche_relation` | Declare/query/forget a partner and report events (`support`/`presence`/`conflict`/`rejection`/`disclosure`/`affection`). Per-partner state changes expression style and yields only legal core pulses. No text inference. |
| `psyche_regulation` | Optional — report only when genuinely used. `reappraisal` gates this turn's impulses (or, alone, eases formed stress); `suppression` changes expression only. Not calling it is the default. |

The mechanism guide is a bundled skill (`skills/psyche-flow/SKILL.md`), not a tool. OpenClaw loads it
when the plugin is enabled and the model reads it on demand, so the tool list stays at ten.

The one thing tools can never change is the whitelist.

---

## 7. Configuration

### 7.1 Host fields

| Field | Default | Meaning |
| --- | --- | --- |
| `whitelist` | `[]` | Agent ids that get the state (max 10) |
| `trustHostSender` | `true` | Trust a host-validated `external_user` senderId, so host-allowlisted senders need no duplicate plugin entry. |
| `allSessions` | `false` | `true` = all agents, ignore whitelist |
| `timezone` | system | IANA timezone for schedule, cron, PRC and time labels |
| `injectionMode` | `standard` | Prompt tier: `lean` (1200 chars) / `standard` (2400) / `max` (6000). Global only. |
| `initialSleepiness` | `0` | Starting `S` for new agents; restored by `state_reset` |
| `age` | unset | Optional whole years 1..120; a weak group-level affect prior (positivity effect), not an individual measurement |
| `sex` | unset | Optional `male`/`female`; a weak group-level affect prior, included for reference. Unset = no effect |
| `voiceOutput` / `stickersOutput` | `false` | Capability switches (MAY use); no frequency or emotional prediction |
| `hostSignalsEnabled` | `false` | Opt-in: translate host tool/delivery outcomes (error/success flags, no text) into gentle affect signals. Global only. |
| `randomEventsEnabled` | `true` | Master switch for cron events |

### 7.2 Scientific core fields

| Field | Default | Meaning |
| --- | --- | --- |
| `personality` | `moderate` | Basic persona id or a 5-dimension −1..1 object (full names or `O/C/E/A/N`). Re-derives baselines, affect dynamics and friction. |
| `dynamics.<emotion>.baseline` / `.halfLifeHours` | see below | Resting intensity in (0,1) / slow half-life (scales both phases) |
| `affect.coupling` | `0.6` | Off-diagonal scale of the wheel kernel `cos(θᵢ−θⱼ)` |
| `affect.fastWeight` | `0.72` | Fraction of a pulse to the fast phase |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | Half-life multipliers; fast < 1 < slow |
| `affect.gain` / `dampK` | `1.2` / `2.5` | Logit shift per damped pulse / `tanh` damping |
| `affect.driftPerHour` | ≈`1.134` | Linear mood-decline slope per waking quiet hour (Jangraw 2023); gated down by the current activity |
| `affect.driftFloor` | `−0.35` | Lower bound of the fitted line; the minutes-scale lab slope is not extrapolated to an all-day floor |
| `affect.sleepRecoveryHalfLifeHours` | `2.5` | Half-life of sleep mood recovery (direction anchored, magnitude 🔴) |
| `affect.moodRecovery` / `driftGain` | `0.18` / `1.2` | Valence drive's pull on drift / read-out gain (separate from `gain`) |
| `sleep.ceiling` / `floor` | `100` / `0` | Homeostatic asymptotes |
| `sleep.tauWake` / `tauSleep` | `18.2` / `4.2` | Daan/Beersma/Borbély constants (hours) |
| `sleep.circadianAmplitude` / `alertPeakHour` | `8` / `17` | Alerting amplitude / local hour of alerting peak (sleepiness peaks 12 h later) |
| `friction.halfLifeHours` / `saturationScale` | `4.5` / `100` | Friction decay half-life / saturation scale |

Default baselines: joy .14 · trust .16 · fear .10 · surprise .12 · sadness .10 · disgust .09 · anger .09 · anticipation .13.
Default half-lives (h): surprise .20 · fear .50 · disgust .60 · anger 1.20 · joy 1.50 · anticipation 3.00 · trust 6.00 · sadness 8.00 — the **ordering** follows Scherer & Wallbott 1994 / Verduyn 2009.

**Host-side output metering** (not in `CoreConfig`): `sleep.fatigueRates.*` and `friction.rates.*` resolve into
`ResolvedConfig.outputRates`; `src/output-rates.ts` converts output counts to abstract `sleep`/`friction`
doses, so the core sees only `outputDose`.

### 7.3 Personality

`personality` is a parameter preset, not extra state or a personality "type". One persona at a time;
a new value replaces the active one and only its resolved Big-Five vector reaches the core. Switching
does not touch current logits, slow phases, `S` or friction — existing state relaxes toward the new
baseline. Every string persona has exactly **one lowercase English id**; Chinese names, multi-word
spellings and display labels are not ids. The full closed list is exposed to the model through
the bundled `psyche-flow` skill, `psyche_config_query` and validation errors.

- **Basic persona (18)** — directly defined vectors: six whole-vector presets below plus twelve
  adjective markers (`optimistic`, `calm`, `bold`, `gentle`, `curious`, `diligent`, `sociable`,
  `withdrawn`, `emotional`, `fiery`, `composed`, `adventurous`). Each adjective has one 🟢 lexical
  Big-Five factor (Goldberg 1990; Digman 1990), ≤2 🟡 weaker links, and 🔴 engineering magnitudes;
  unsupported dimensions are exactly 0.
- **Character persona (45)** — vectors frozen in code, computed offline from weighted adjective means
  (Σw·v / Σw) then gain-scaled (×2.5, clamped to ±1) so each character's defining traits stand out, or
  a custom `{ "name": "…", "O":…, "C":…, "E":…, "A":…, "N":… }`. Presets span
  Western and Chinese literary classics: `sherlock`, `hermione`, `hamlet`, `wukong`, `daiyu`,
  `spiderman`, `data` (the *Star Trek* android), `zelda`; 红楼梦 `baoyu`/`baochai`/`xifeng`;
  傲慢与偏见 `elizabeth`/`darcy`; 悲惨世界 `valjean`/`javert`; 三国演义 `caocao`/`liubei`/`zhugeliang`/
  `guanyu`; 水浒传 `wusong`/`luzhishen`; 西游记 `tangseng`/`bajie`; 金庸 `guojing`/`yangguo`;
  阿Q/祥子/繁漪/觉慧 `aq`/`xiangzi`/`fanyi`/`juehui`; 简爱/呼啸山庄 `jane`/`rochester`/`heathcliff`/
  `catherine`; 莎士比亚 `macbeth`/`othello`/`romeo`/`juliet`; 堂吉诃德 `donquixote`/`sancho`;
  罪与罚/安娜·卡列尼娜 `raskolnikov`/`anna`; 飘/了不起的盖茨比 `scarlett`/`gatsby`;
  1984/巴黎圣母院 `winston`/`quasimodo`.

**Character personas are for reference only.** Setting a personality loads a Big-Five vector that
re-derives the model parameters; it does not generate "you are X" role-play text or a character
description on its own. The active label is visible only in the read-only `psyche_config_query`
result; the injected block carries state readouts plus a Big-Five-derived temperament style hint
(mood, energy, friction, relation). To role-play a character, give the agent a separate system
prompt — this plugin only shapes inner-state dynamics. Personas are user-set presets, so keep them
in mind when interpreting the state readouts; they are a reference, not a verified profile.

| Whole-vector preset | O | C | E | A | N | Character |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `moderate` (default) | .20 | .30 | .15 | .25 | −.15 | Nonzero mild baseline |
| `balanced` | 0 | 0 | 0 | 0 | 0 | Neutral reference (explicit) |
| `resilient` | .3 | .7 | .5 | .4 | −.8 | Positive, slow to destabilize |
| `reactive` | .2 | −.4 | .3 | −.3 | .9 | High negative reactivity |
| `steady` | −.2 | .8 | .1 | .6 | −.4 | Consistent, low noise |
| `sensitive` | .8 | −.2 | −.3 | .7 | .6 | Open, affect-sensitive |

All 63 vectors live in one hardcoded `PERSONAS` table in `src/persona.ts`; the 🟢/🟡/🔴 evidence grades
are written in comments, not encoded as runtime categories. `name` is a display label with no weight —
the plugin never infers a real person's Big Five from a name. Character weights and the full adjective
evidence table are documented in `src/persona.ts`.

Directional mapping: Extraversion raises pleasant baselines, Neuroticism raises unpleasant baselines and
slows recovery, Agreeableness mildly biases trust/anger. Sleep constants are species-typical and are
**not** reparameterized by personality.

---

## 8. Architecture and model

### 8.1 Evidence discipline

Every mechanism uses a form grounded in a named construct. We never confuse:

1. **Structural anchoring** — the mathematical *form* (exponential survival law, spontaneous-recovery
   curve, competing-risks draw, use-dependent homeostatic rate, bandwidth cap). This is the scientific claim.
2. **Coefficient calibration** — every number inside that form is an engineering choice, sometimes a
   cross-scale analogy (lab minutes reused on a conversational clock). 🔴/🟡 mark these; only 🟢 marks a
   literature-supported direction or constant.

| Construct | Location | Anchor | Calibrated part |
| --- | --- | --- | --- |
| Affect geometry + bipolar decay | `src/core/**` | Plutchik/Russell; Verduyn 2009 | half-lives, coupling, gains |
| Two-process sleep | `src/core/**` | Daan/Beersma/Borbély 1984 | amplitude, clock |
| Linear mood drift | `src/core/**` | Jangraw 2023 | floor, activity gate, slope extrapolation to hours |
| Phase homeostasis | `src/bridge/adapter.ts` | none (bounded-stability rule) | 72 h half-life |
| Cron catch-up | `src/events.ts` | none (delivery rule) | 60 min grace |
| EMA self-report | `src/bridge/**` | Stone & Shiffman 1994 | discrete deltas, lossless path |
| Repeat de-duplication | `src/bridge/**` | none (I/O hygiene, not habituation) | ρ, 2 h window |
| Reappraisal (gate + late recovery) | `src/core/**`, `adapter.ts` | Gross 1998/2002; Ochsner 2002 | attenuation, recovery fraction |
| PRC + masking | `src/bridge/**` | Khalsa 2003; Aschoff 1960; Mrosovsky & Hattar 2003 | amplitude, cue weights |
| Discrete-time hazard | `src/events.ts` | Jenkins 2005; Cox 1972 | `probability`←h mapping |
| Habituation recovery / competing risks | `src/events.ts` | Thompson & Spencer 1966; Luce 1959 | τ, group hazard split |
| Activity-dependent homeostasis | `src/bridge/activity.ts` | Daan 1984; Tononi & Cirelli 2003; Vyazovskiy 2011 | tauWake multiplier; no second dose |
| Report bandwidth cap | `src/bridge/**` | none (pure I/O limit) | cap = 3 |
| Relations / attachment | `src/bridge/relation.ts` | Fiske 1992; Brennan et al. 1998; Bartholomew & Horowitz 1991 | label→model, 0..1 normalization |
| Disclosure / support / threat | `src/bridge/relation.ts` | Altman & Taylor 1973; Collins & Miller 1994; Cohen & Wills 1985; Eisenberger 2003 | increments, buffer ceiling |
| Expression / modality | `src/messages.ts`, `src/modality.ts` | Gross & John 2003; Butler 2003; Fitzsimons & Kay 2004; Coyle & Carmichael 2019; An 2018 | qualitative hints only; no coefficients |
| Age / sex priors | `src/core/config.ts` | Carstensen 1993/2003; Reed et al. 2014; Gross et al. 1997; Costa 1987; Tamres 2002; Ando 2014 | tiny bounded nudges on negative baselines / gain / recovery; 🟢 direction, 🔴 size |

Optional `age`/`sex` are **group-level affect priors**, provided for reference. Directions follow the
positivity-effect literature (older adults report fewer intense negative emotions; reappraisal rises
with age), but the direct age effect on affect is small (<1% of variance) and sex differences are
small, mediated and culture-dependent. So the implementation caps each shift at 10–20%, leaves sleep
constants and affect geometry untouched, and defaults to **unset = no effect**. They are group-level
reference values, not a claim about any individual, and are not written into the prompt as identity
or role text.

Character personas may carry a canonical `sex` as a DEFAULT (e.g. `daiyu` → female). Precedence is
**explicit agent config > explicit global config > persona default > null**. Setting `sex: null`
explicitly means "no prior", overriding the persona default; `config_query` marks values coming
from a persona with `(from persona)`. Persona-derived priors are never persisted as explicit config,
so switching persona does not leave the old prior stuck.

The three "top-3" caps are model input-bandwidth limits — **not** working-memory capacity and **not** a
claim that humans feel at most three emotions at once. Random events decide *whether/when* an input
occurs; once produced it follows the same bridge/core path. **All relational sources study humans** —
borrowing structure and direction is a design prior, not a claim that an AI has an attachment system;
linguistic style matching is deliberately absent (Niederhoffer & Pennebaker 2002).

### 8.2 One transition per turn

```
host turn → applyTurn() [config + context + optional event roll]
          → PsycheInput[] → adapt() → one core.step() → frozen BridgeOutput → renderer
```

`src/turn.ts` is the only host orchestrator. `advance()` is the only host-callable transition: four
gates, a same-turn reappraisal as antecedent gate (or a late one as recovery), circadian peak shift,
tauWake modulation and activity-gated drift slope on a config **copy**, slow phase homeostasis,
suppression of double-counted sleep relief, one `step()`,
display-only masking, frozen snapshot. Both hooks, all tools and `/psyche` go through `applyTurn()`;
no caller writes core state or event bookkeeping. `replay()` (`src/bridge/replay.ts`) runs the same
`advance()` over a turn sequence and returns frozen frames — pure and deterministic, so invariants
(monotonic S, bounded drift/friction, relaxation to baseline, determinism) are machine-checkable. This
is **internal consistency**, not validation against a real person's experience.

**Optional host-outcome signals** (`hostSignalsEnabled`, off by default): when enabled, the two producer
hooks `after_tool_call` and `message_sent` read only the host's structural outcome flags — a tool
call's `error` and a delivery's `success` — and buffer them in memory. The next prompt-build step
dedupes them (by toolCallId/messageId, bounded ledger), caps the dose, and feeds them as ordinary
`affectDelta` inputs into the SAME `applyTurn()` batch as cron events. Failures map to mild negative
affect, successes to a faint anticipatory nudge; magnitudes are small engineering values, not
measured effects. No message text, tool parameters or results are ever read, and the model cannot
enable this switch. This closes the loop from real interaction outcomes to state without a second
mathematics; a restart may drop a few buffered signals, which is acceptable for a weak signal.

`/psyche diagnostics` shows a bounded, in-memory audit trail of these facts — kind, mapped dose,
timestamp and consumed/deduped outcome, never ids, text or persona. It is read-only, never injected
into the model prompt and never persisted. The plugin stores no dialogue or fact memory: OpenClaw's
memory-core owns that; this layer only records how structural events moved the inner state.

### 8.3 Input contract (`PsycheInput`)

| Kind | Payload | Role |
| --- | --- | --- |
| `affectDelta` | discrete deltas + `source` | Lossless path for `psyche_feel` and cron. |
| `zeitgeber` | `light`/`exercise`/`meal`/`social`, intensity | Entraining cues only; phase and masking are separate channels. |
| `sleepState` | `asleep`/`awake` | Selects Process-S mode. |
| `dose` | signed `sleep` | One-shot homeostatic input; negative relief suppressed in a sleep slot. |
| `output` | `runId`, text/voice/sticker/media counts | Only state-closing feedback from outputs; no semantic content. |
| `regulation` | `reappraisal`/`suppression`, `strength` | Gate this turn's impulses or relax formed stress / expression only. |
| `relationDefine`/`Event`/`Select`/`Remove` | `partnerId`, model, orientation, event | Per-partner state; yields only legal pulses. |

There is deliberately **no text→emotion inference** — a product boundary, not an empirical claim.
Mood changes are reported explicitly or supplied by cron events.

`adapt()` applies four gates: **normalization** (clean deltas, ≤3 keys, explicit self-report only);
**repeat de-duplication** (same emotion within 2 h discounted by ρ^(n−1), ρ=.6; varied turns exempt —
I/O hygiene, not habituation); **time dual channel** (zeitgebers move circadian phase via a PRC whose
crossover is the *endogenous* temperature nadir, ≈05:00, which moves with accumulated phase; weights
light 1 / exercise .6 / meal .3 / social .2, offset bounded ±4 h; light/exercise/meal add display-only
masking up to 8 points; `S` is never written here; cues fire at slot **onset** only; accumulated
phase slowly relaxes toward zero so a fixed daily cue cannot drift to the ±4 h cap; awake activity
modulates tauWake and gates the quiet-rest drift slope on a copy so S has one drift law);
**relations** (per-partner Fiske model + ECR
dimensions; `support` tops up a decaying availability state that buffers negative pulses now and later,
never a mood lift; avoidance is expression-only).

### 8.4 Model equations

Emotions — fast/slow deviation from a static baseline, independent damped pulses, wheel coupling:

```
fᵢ = lᵢ − logit(bᵢ) − sᵢ ;  λ_fast = ln2/(hᵢ·fastRatio), λ_slow = ln2/(hᵢ·slowRatio)
fᵢ ← relax(fᵢ,0,λ_fast,Δt) ;  sᵢ ← relax(sᵢ,0,λ_slow,Δt)
g(u) = tanh(k·u)/tanh(k) ;  Wᵢᵢ=1, Wᵢⱼ=coupling·cos(θᵢ−θⱼ) ;  Δlⱼ=gain·g(uᵢ)·Wᵢⱼ
```

Mood drift is a bounded read-out projection (never a changing logit baseline), state-dependent:

```
awake:  drift ← clamp(drift − driftPerHour·stimulation·Δt, driftFloor, 0)
asleep: drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)
both:   drift ← clamp(drift + moodRecovery·Σ g(uᵢ)·valenceᵢ, driftFloor, 0)
        intensityᵢ = sigmoid(lᵢ + driftGain·drift·valenceᵢ)
```

`stimulation` is 1 only for observable `rest`; engaged activities scale it below 1, and the host
applies it on a config copy. `driftFloor` (default −0.35 🔴) keeps a minutes-scale lab slope from
extrapolating to an all-day −1 floor; only the bound is engineering, the linear form is the cited one.

Cron events use a 60-minute catch-up window: an agent first invoked at 07:30 still rolls its 07:00
event, once. The dedupe key is the cron target minute, not the hook clock.

`coreAffect` is the intensity-weighted circumplex centroid centered on the **baseline-weighted** anchor
mean, so a resting agent reads exactly `(0, 0)` — valence/arousal mean deviation from this persona's
neutral point. No extra V-shape term.

Sleepiness / friction:

```
S ← relax(S, target, 1/τ, Δt) ;  sleepiness = clamp(S − amplitude·cos(2π(hour−peak)/24), floor, ceiling)
friction ← relax(friction,0,ln2/halfLife,Δt) ;  friction ← saturate(friction,dose,100,scale)
```

Positive `output`/`dose` pressure enters via `saturate`; masking is display-only. An awake activity
modulates tauWake on a config copy; only `kind=sleep` switches to the tauSleep law. Friction `dose` is
computed by the host from output counts; the core never sees text/voice/sticker/media units.

### 8.5 Persistence

`AgentState` v4 lives at `agent:<agentId>` in the host's keyed store. Writes are cached, coalesced and
serialized per agent; `agent_end` waits for the final write. Run ids are claimed atomically. Stored
records are normalized at load. Bridge runtime v4 stores phase (offset + decay anchor), repeat counts,
support availability and per-partner relations so all gates survive restarts.

---

## 9. The injected prompt

All model-facing text lives in `src/messages.ts`; `src/injection.ts` only renders the frozen snapshot.
Every readout segment has three tiers: **lean** is a bare cue, **standard** adds a short rule, **max**
adds a firm constraint. This also applies to the per-line usage rules (`LINE_RULES`) and the ten
`ENERGY_LINES`, so the rule stays visible even when the behavior paragraph is trimmed.

```text
<psyche-flow>

<tier-specific trust guard>

<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <activity>
Today: <events>; …        Next: <schedule>; …     (omitted when empty)
</data>

Mood: <top emotions ≥0.12, ≤3, bands faint/moderate/marked/strong> <tier rule>
Friction: <mild|noticeable|strong|high> <tier rule>          (only ≥15)
<energy line> <tier rule>
<tier-specific total behavior rule + temperament style hint when the persona is marked>
</psyche-flow>
```

- Only the inner `<data>` wrapper is disowned; mood/friction/energy lines are the agent's own state.
  Every tier ends with the high-risk terminal-command override; `max` adds a reply-level constraint
  (brief replies, none of the block becomes words you speak).
- `<data>` free text is HTML-escaped, so a close tag in a note cannot escape the region.
- `regulation` changes the behavior suffix (`reappraisal` → even-handed, `suppression` → restrained).
- The temperament hint is derived from the active Big-Five vector (e.g. `curious, dependable`), with
  strength-graded wording (`emotionally reactive` vs `sensitive`) and 1/2/3 traits on lean/standard/max.
  It is a style cue only; the active persona is for reference and is not rendered into the prompt.
- Relation / modality lines are optional style hints; the active partner adds one compact line.
- Over the tier ceiling, data shrinks first (schedule → events → context), then whole lines drop;
  the skeleton never truncates — it fails closed.

---

## 10. Verification

```bash
npm run verify                        # build + all unit tests
node scripts/register-smoke.mjs       # registered hooks and tools
openclaw plugins inspect psyche-flow --runtime --json
```

`inspect` should show `hookNames` with `before_prompt_build`, `agent_end`, and — when
`hostSignalsEnabled` is on — `after_tool_call` + `message_sent`, plus ten tools.

### 10.1 Verification boundary

The suite checks **internal consistency** only: pure transitions, bounded values, monotonic sleep
pressure, relaxation to baseline, determinism, sanitizers, tool and manifest contracts. It does
**not** establish external validity — that the injected state actually changes the model's tone or
behaviour in the intended direction. Every scientific coefficient is an engineering calibration;
the cited literature anchors forms and directions, not parameter values for an AI.

Falsifiable hypotheses for a future A/B study (not yet verified):

1. High displayed sleepiness → shorter replies than low sleepiness under the same prompt.
2. High friction → more direct, less elaborative wording, without naming the number.
3. `psyche_regulation` reappraisal → lower negative-word ratio in the same turn than a no-tool control.
4. A close communal bond → more inclusive "we" wording than a market bond at equal content.
5. A marked joy pulse → higher positive-word ratio in the next reply than a matched no-pulse control.

Run these with fixed transcripts, randomized order and reported effect sizes. Until then, treat the
plugin as a **state simulator**, not a validated personality model or a clinical instrument.

---

## 11. Troubleshooting

| Symptom | Fix |
| --- | --- |
| No injection, no tools | Agent not whitelisted: add its id to `whitelist` or set `allSessions: true`; keep `trustHostSender: true` to inherit host allowlist. |
| `Plugin entry is outside its captured source package` | Install the packed artifact, not `--link` |
| Hooks not active | Grant `allowPromptModification` and `allowConversationAccess` |
| Settings panel empty | Check `inspect` for `configSchema`; reinstall if absent |
| Code changes have no effect | Rebuild, repack and reinstall |
| `psyche_config_set` rejects patch | Model patches use `personality/affect/sleep/friction`; mood changes use `psyche_feel` |
| `scope=global` rejected | Agent not whitelisted — the whitelist is the only gate |

---

MIT — see [LICENSE](LICENSE). Author [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow).
