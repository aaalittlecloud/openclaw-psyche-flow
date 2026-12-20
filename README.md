# PsycheFlow

English · [中文](README.zh-CN.md)

An [OpenClaw](https://docs.openclaw.ai) plugin that gives an agent a **living inner state**, maintained by
the agent itself through model tools. The scientific model is a zero-dependency core; a thin bridge is
the only path from host inputs into that core; the rendered prompt consumes one frozen snapshot of the
result. There is no second set of mathematics in the host layer.

> [!NOTE]
> Version: 3.1.3; state schema v4. Affect is eight independent Plutchik intensities on a Russell
> valence–arousal geometry (sigmoid, each in (0,1), coexisting), with biphasic decay and a smooth
> wheel-coupling kernel. Sleep is Borbély/Daan two-process. Mood drift declines linearly in waking
> rest (Jangraw et al. 2023) and recovers exponentially in sleep. Personality is Big Five.
> All state changes go through one `advance()` facade and exactly one core `step()` per turn.

---

## 1. What it does

| Layer | State | How it changes |
| --- | --- | --- |
| Scientific core (`src/core/**`) | `CoreState`: emotion logits + slow phase, homeostatic pressure `S`, friction, mood drift, four monotonic clocks | Pure `step(state, now, cfg, events)`. No imports from the host, no knowledge of hooks, tools, cron or OpenClaw. |
| Bridge (`src/bridge/**`) | `BridgeRuntimeState`: circadian phase, repeat-report counts, **per-partner relational state** | Translates every external `PsycheInput` into one `CoreEvent[]`, applies four gates, then runs exactly one `step()`. Relations live here only; the core has no notion of a person. |
| Host / rendering | `AgentState` v4 = persisted core + bridge runtime + schedule/events/overrides | Renders from the frozen `BridgeOutput` only. It never re-derives intensity from logits and never calls `step()` itself. |

Three orthogonal systems run side by side:

| System | State | Scientific anchor |
| --- | --- | --- |
| Emotions | Eight independent intensities: joy, trust, fear, surprise, sadness, disgust, anger, anticipation | Plutchik wheel + Russell circumplex (Barrett & Russell 1998); positive and negative affect can co-occur (Watson & Tellegen 1985). No softmax, no sum-to-1, no `calm` remainder. |
| Sleepiness | Homeostatic pressure `S` (floor..ceiling) plus a circadian alerting term `C`; displayed as `clamp(S − C + masking, floor, ceiling)` | Daan, Beersma & Borbély 1984: τw=18.2 h, τs=4.2 h. Process C peaks at 17:00 by default, giving the human ≈05:00 sleepiness **maximum**. |
| Friction | Independent scalar in 0..100 | Engineering accumulator for output cost pressure. It never writes into the emotion distribution; `disgust` is a pure emotion. |

- The agent maintains its own state through model tools; the plugin never edits your config.
- The whitelist can only be changed by you in `openclaw.json` — model tools cannot touch it.
- Whitelisted agents can write the global master schedule and new-agent defaults (`scope=global`).

---

## 2. Boundaries and safety guarantees

| Question | Answer |
| --- | --- |
| Will it message me on its own? | **No.** It only injects a state block into the prompt; it never sends messages. |
| Will it truncate the agent's output? | **No.** Sleepiness, friction and regulation are soft guidance; they never truncate or block output. |
| Are non-whitelisted agents affected? | **No.** Fail-closed: they get neither injection nor tools. |
| Can the model escalate its own privileges? | **No.** The whitelist lives only in `openclaw.json`. |
| Can the model change shared settings? | The global schedule and new-agent defaults, yes, via `scope=global`. The whitelist is the only gate. |
| Can the model write core state directly? | **No.** `psyche_feel` and fired cron events submit affect deltas; output counts return through `output` inputs. |
| Will it write files or change my config? | **No.** State lives in the host's keyed store. |
| Are duplicate `agent_end` dispatches double-counted? | **No.** Run ids are claimed atomically and persisted, so dedup survives a restart. |

---

## 3. Install

Requires Node.js ≥ 24.16.0 (< 25) or ≥ 26.1.0, and OpenClaw ≥ 2026.11.5.

### 3.1 Published package

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json   # loaded means success
```

### 3.2 From source

> [!WARNING]
> Install the **packed artifact**. `plugins install --link .` and `plugins.load.paths` make the
> Gateway fail at sidecar startup with `Plugin entry is outside its captured source package`.

```bash
npm install
npm run build
npm pack                       # → openclaw-psyche-flow-3.1.3.tgz

openclaw plugins install npm-pack:./openclaw-psyche-flow-3.1.3.tgz --force --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json
```

Expected: `status=loaded`, `imported=true`, the hooks `before_prompt_build` and `agent_end`, and eleven
tools.

Uninstall: `openclaw plugins uninstall psyche-flow --force`

---

## 4. First-time setup

```bash
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
```

Or open **Settings → Plugins → PsycheFlow**, or edit `openclaw.json`:

```json5
{
  "plugins": {
    "entries": {
      "psyche-flow": {
        "enabled": true,
        "hooks": {
          "allowPromptModification": true,  // allows the injected state block
          "allowConversationAccess": true   // allows reading the conversation on agent_end
        },
        "config": {
          "whitelist": ["main"]             // which agents get the inner state
        }
      }
    }
  }
}
```

`whitelist` is empty by default (fail-closed): nothing happens until you add an agent. Both hooks are
denied by default and must be opted into. All other config fields are optional and have built-in
defaults (section 7).

---

## 5. Slash command

`/psyche` reads state through the same facade as the hooks, but never rolls events and never persists a
read-only snapshot.

| Invocation | Result |
| --- | --- |
| `/psyche` | Concise status: agent, whitelist, mood, two-process sleepiness, friction, current activity, schedule counts, events |
| `/psyche verbose` | Full detail: all eight intensities, logits and slow phases, homeostatic `S`, bridge runtime, events, resolved config, today's schedule |
| `/psyche mood` | All eight emotion intensities, sleepiness, friction |
| `/psyche mood reset` | Reset the dynamic core to template defaults |
| `/psyche schedule` | Today's schedule |
| `/psyche help` | Command list |

The command uses the same whitelist gate as the tools.

---

## 6. Model tools

| Tool | Purpose |
| --- | --- |
| `psyche_about` | Read-only explanation of how the plugin works for the model itself: the state loop, which tool changes what, which values are normal, and the hard boundaries. Call it when unsure whether a value is a fault. Changes nothing. |
| `psyche_feel` | Report a genuine mood change. `deltas` holds at most three changed emotions in −1..1. It submits an `affectDelta` input through the facade; the wheel coupling eases opposites and lifts neighbours. No `calm`, sleepiness or friction key. |
| `psyche_schedule_set` / `psyche_schedule_query` | Maintain and query the schedule (weekly or one-off). On add supply `title/start/end/kind` plus exactly one of `weekday/date`; optional `intensity` (0..1); on update/remove supply `id`. `scope=global` writes the shared master schedule. `kind` is an **observable activity type** (`sleep`/`rest`/`work`/`exercise`/`meal`/`social`/`light`/`screen`), not a physiological rate the model invents: `sleep` explicitly selects sleep mode; while awake every activity accumulates S at tauWake, with demanding work/exercise shortening it and quiet rest lengthening it (`intensity` scales this) — **awake pressure only rises, never falls**. `meal`/`social`/`exercise`/`light` also act as circadian cues at their start. |
| `psyche_event_set` / `psyche_event_query` | Maintain and query cron events. `emotionDelta` takes at most three Plutchik ids and becomes an `affectDelta`; `sleepinessDelta` is a signed homeostatic dose — positive adds pressure, negative relieves it. Queries show `cooldownDays` and `exclusiveGroup`. Cron order is `minute hour day-of-month month day-of-week` (dow 1-7, 1=Monday, mutually exclusive with day-of-month). |
| `psyche_config_set` / `psyche_config_query` | Change and inspect safe settings. `scope=global` writes shared new-agent defaults. Unknown keys, non-finite numbers and direct state writes are rejected; declared model ranges are sanitized by the core. `config_query` reports effective settings and labels valid states that may look wrong: an all-zero Big Five is the `balanced` reference, `age` unset means optional and unknown, and host-allowlisted senders are admitted without appearing in the plugin whitelist. |
| `psyche_state_reset` | Reset all dynamic state or one subsystem: emotions, sleepiness, friction, schedule, events, config. |
| `psyche_relation` | Declare / query / forget a conversation partner and report relational events. `define` takes `partnerId` plus optional `label`, `model`, ECR `anxiety` / `avoidance`; `event` takes `partnerId` and one of `support` / `presence` / `conflict` / `rejection` / `disclosure` / `affection`; `select` switches the active partner, `query` lists partners, `remove` forgets one. Relations change expression style and produce only legal core pulses. No text inference. See §8.2.1. |
| `psyche_regulation` | Optional: report an emotion-regulation strategy only when genuinely used this turn — not calling it is the correct default. `strategy=reappraisal` with `strength` 0..1 gates this turn's affect impulses before they enter the core (antecedent-focused); reported alone it eases the negative response already formed. `strategy=suppression` changes expression only and never touches core state (response-focused). |

The one thing tools can never change is the whitelist.

---

## 7. Configuration

### 7.1 Host fields

| Field | Default | Meaning |
| --- | --- | --- |
| `whitelist` | `[]` | Agent ids that get the state (max 10) |
| `trustHostSender` | `true` | Trust a host-validated `external_user` senderId, so host-allowlisted senders need no duplicate plugin entry; `false` = plugin whitelist only. |
| `allSessions` | `false` | `true` = all agents, ignore the whitelist |
| `timezone` | system timezone | IANA timezone for schedule, cron, PRC hour and time labels |
| `injectionMode` | `standard` | Prompt tier: `lean` (1200 chars) / `standard` (2400) / `max` (6000). Global-only. |
| `initialSleepiness` | `0` | Starting homeostatic `S` for new agents; `state_reset` restores it |
| `age` | unset | Optional individual trait (whole years 1..120); a design prior in expression guidance, not a measured constant |
| `voiceOutput` | `false` | Capability switch: whether the agent MAY use voice. No frequency or emotional prediction |
| `stickersOutput` | `false` | Capability switch: whether the agent MAY use stickers/emoji. No frequency or emotional prediction |
| `randomEventsEnabled` | `true` | Master switch for random events |

### 7.2 Scientific core fields

| Field | Default | Meaning |
| --- | --- | --- |
| `personality` | `moderate` | Basic persona id, or an object with all five dimensions in −1..1 (full names or short keys `O/C/E/A/N`). Default `moderate` is a nonzero mild basic persona; `balanced` is the explicit all-zero reference. A different basic persona/vector re-derives baselines, affect dynamics and friction. |
| `dynamics.<emotion>.baseline` | see below | Resting intensity in (0,1); independent, not normalized |
| `dynamics.<emotion>.halfLifeHours` | see below | Slow half-life; scales both decay phases |
| `affect.coupling` | `0.6` | Off-diagonal scale of the wheel kernel `cos(θᵢ−θⱼ)`; 0 = independent, 1 = full wheel |
| `affect.fastWeight` | `0.72` | Fraction of a pulse routed to the fast phase |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | Direct half-life multipliers; fast < 1 < slow |
| `affect.gain` | `1.2` | Logit shift per fully damped pulse; **does not** control mood projection |
| `affect.dampK` | `2.5` | `tanh` damping coefficient |
| `affect.driftPerHour` | ≈`1.134` | Linear mood-decline slope per WAKEFUL quiet hour (Jangraw 2023); not applied during sleep |
| `affect.sleepRecoveryHalfLifeHours` | `2.5` | Half-life of mood recovery toward neutral during sleep; direction supported, magnitude 🔴 engineering |
| `affect.moodRecovery` | `0.18` | Signed-valence drive's pull on mood drift |
| `affect.driftGain` | `1.2` | Read-out gain of mood drift on valence, separate from `gain` |
| `sleep.ceiling` / `floor` | `100` / `0` | Homeostatic asymptotes |
| `sleep.tauWake` / `tauSleep` | `18.2` / `4.2` | Daan/Beersma/Borbély time constants in hours |
| `sleep.circadianAmplitude` | `8` | Alerting amplitude in pressure points |
| `sleep.alertPeakHour` | `17` | Local hour of circadian **alerting** peak; sleepiness peaks 12 h later (≈05:00) |
| `friction.halfLifeHours` | `4.5` | Friction decay half-life |
| `friction.saturationScale` | `100` | Saturation scale in points |

**Host-side output metering** (not part of `CoreConfig`): `sleep.fatigueRates.*` (text `0.02`, voice
`0.035`, sticker `0.01`, media `0.5`) and `friction.rates.*` (text `0.05`, voice `0.08`, sticker
`0.02`, media `1`) resolve into `ResolvedConfig.outputRates`. `src/output-rates.ts` converts host
output counts into abstract `sleep`/`friction` doses; the core receives only `outputDose`. Voice
carries a higher weight than text (🔴 engineering).

Default baselines: joy .14 · trust .16 · fear .10 · surprise .12 · sadness .10 · disgust .09 · anger .09 · anticipation .13.

Default half-lives in hours: surprise 0.20 · fear 0.50 · disgust 0.60 · anger 1.20 · joy 1.50 · anticipation 3.00 · trust 6.00 · sadness 8.00. The **ordering** follows Scherer & Wallbott 1994 and Verduyn 2009; absolute hours are scaled for a conversational clock.

### 7.3 Personality

`personality` is a parameter preset, not extra state and not a personality “type”. Supply a basic persona id
or a Big Five object with all five dimensions (full names or short keys `O/C/E/A/N`); incomplete vectors
are rejected. Switching it re-derives the baselines, affect dynamics and friction parameters; explicit
group fields in the same patch override those derived values. The default `moderate` is a nonzero mild basic persona; `balanced` is the explicit all-zero reference,
so querying it correctly reports five zeros. Switching it does not touch current logits, slow phases, `S`
or friction — existing state simply relaxes toward the new baseline.

Six whole-vector basic personas (the other twelve are adjective markers below):

| Basic persona (whole-vector) | O | C | E | A | N | Character |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `moderate` (default) | 0.20 | 0.30 | 0.15 | 0.25 | −0.15 | Nonzero mild baseline |
| `balanced` | 0 | 0 | 0 | 0 | 0 | Neutral reference (explicit) |
| `resilient` | .3 | .7 | .5 | .4 | −.8 | Positive, slow to destabilize |
| `reactive` | .2 | −.4 | .3 | −.3 | .9 | High negative reactivity |
| `steady` | −.2 | .8 | .1 | .6 | −.4 | Consistent, low noise |
| `sensitive` | .8 | −.2 | −.3 | .7 | .6 | Open and affect-sensitive |

**One persona at a time.** `personality` accepts two equivalent, mutually exclusive forms.
Every string persona has exactly **one canonical lowercase English id**; the ids below are a closed
list. Chinese names, multi-word spellings and display labels are not ids and are rejected. A new
value replaces the active persona (no mixing), and only its resolved Big-Five vector reaches the
core. The full list is also available to the model via `psyche_about`, `psyche_config_query` and
validation errors:

1. **Basic persona** — 18 ids, all directly defined Big-Five vectors: the six whole-vector presets
   above, plus twelve adjective markers: `optimistic`, `calm`, `bold`, `gentle`, `curious`,
   `diligent`, `sociable`, `withdrawn`, `emotional`, `fiery`, `composed`, `adventurous`.
2. **Character persona** — 15 ids whose vectors are frozen calibration constants derived offline
   from weighted adjective means, or a fully custom
   `{ "name": "...", "O":…, "C":…, "E":…, "A":…, "N":… }` whose five numbers are reported
   explicitly. Presets: `sherlock`, `hermione`, `hamlet`, `wukong`, `daiyu`, `spiderman`,
   `data` (the android Data from *Star Trek*, not the word "data"), `zelda`; 红楼梦 `baoyu`,
   `baochai`, `xifeng`; 傲慢与偏见 `elizabeth`, `darcy`; 悲惨世界 `valjean`, `javert`.

**Basic personas are marker-based, not arbitrary.** Each adjective has one 🟢 primary Big-Five factor
it lexically marks (Goldberg 1990; Digman 1990; Costa & McCrae 1992 facet definitions), at most two 🟡
weaker literature-plausible links, and 🔴 engineering magnitudes. Dimensions with no supported link are
exactly 0. All 33 personas live in ONE hardcoded `PERSONAS` table in `src/persona.ts`; the
🟢/🟡/🔴 distinction is written in its comments, not encoded as a category in code.

| id | 🟢 primary | 🟡 secondary | O | C | E | A | N |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `optimistic` | neuroticism (low) | extraversion, agreeableness | 0 | 0 | 0.40 | 0.20 | −0.65 |
| `calm` | neuroticism (low) | — | 0 | 0 | 0 | 0 | −0.75 |
| `bold` | extraversion | agreeableness (low) | 0 | 0 | 0.70 | −0.25 | 0 |
| `gentle` | agreeableness | neuroticism (low) | 0 | 0 | 0 | 0.75 | −0.20 |
| `curious` | openness | extraversion | 0.75 | 0 | 0.20 | 0 | 0 |
| `diligent` | conscientiousness | — | 0 | 0.80 | 0 | 0 | 0 |
| `sociable` | extraversion | agreeableness | 0 | 0 | 0.75 | 0.20 | 0 |
| `withdrawn` | extraversion (low) | neuroticism | 0 | 0 | −0.75 | 0 | 0.20 |
| `emotional` | neuroticism | extraversion (low) | 0 | 0 | −0.20 | 0 | 0.75 |
| `fiery` | neuroticism | agreeableness (low), extraversion | 0 | 0 | 0.20 | −0.40 | 0.70 |
| `composed` | neuroticism (low) | conscientiousness | 0 | 0.25 | 0 | 0 | −0.70 |
| `adventurous` | openness | extraversion, conscientiousness (low) | 0.65 | −0.20 | 0.60 | 0 | 0 |

`name` is a display label with no weight in the core — the plugin never infers a real person's Big Five
from a name. `name` is not an id and is never used for lookup. `config_query` echoes the active persona
label and the full valid id list.

**How a character vector was calibrated.** The 15 vectors are frozen constants in code, not recomputed
per turn. Each was computed offline from marker-based adjective vectors and a hand-set centrality
weight (1..3; higher = more diagnostic): Σ(weight × adjective vector) / Σ(weight). The weights are
recorded in the source comments next to the table; tests check the frozen values are bounded.
`sherlock`: `curious` ×3, `calm` ×1.5, `bold` ×1.5, `withdrawn` ×1, `diligent` ×2 (Σw = 9):

| adjective | weight | O | C | E | A | N |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| curious | 3 | 0.75 | 0 | 0.20 | 0 | 0 |
| calm | 1.5 | 0 | 0 | 0 | 0 | −0.75 |
| bold | 1.5 | 0 | 0 | 0.70 | −0.25 | 0 |
| withdrawn | 1 | 0 | 0 | −0.75 | 0 | 0.20 |
| diligent | 2 | 0 | 0.80 | 0 | 0 | 0 |
| **weighted mean → `sherlock`** | **9** | **0.2500** | **0.1778** | **0.1000** | **−0.0417** | **−0.1028** |

O = (3×0.75 + 1.5×0 + 1.5×0 + 1×0 + 2×0) / 9 = 2.25 / 9 = 0.2500;
N = (3×0 + 1.5×(−0.75) + 1×0.20 + 2×0) / 9 = −0.925 / 9 = −0.1028.
Weights are engineering choices, not measured trait loadings; the arithmetic is transparent and the
result is still **not** a measurement of any real or fictional person. A custom vector overrides it entirely.

```json
{ "personality": "sherlock" }
```
```json
{ "personality": { "name": "My character", "O": 0.6, "C": 0.4, "E": 0.2, "A": 0.5, "N": 0.3 } }
```

```
psyche_config_set({ "scope": "agent", "patch": { "personality": "reactive" } })
psyche_config_set({ "scope": "agent", "patch": { "affect": { "gain": 1.5 } } })
```

Directional mapping: Extraversion raises pleasant baselines, Neuroticism raises unpleasant baselines and
slows recovery, Agreeableness mildly biases trust/anger. Sleep time constants are species-typical and are
**not** reparameterized by personality. Exact coefficients are engineering calibrations, clearly separated
from the empirical directions in `src/core/config.ts`.

---

## 8. Architecture and model in detail

### 8.0 Evidence discipline — structure is anchored, coefficients are calibrated

Every mechanism in this plugin is stated in a form grounded in a psychological or statistical
construct. We distinguish two things, and never confuse them:

1. **Structural anchoring** — the mathematical *form* of a mechanism follows a named construct
   (an exponential survival law, a spontaneous-recovery curve, a competing-risks draw, a
   activity-dependent homeostatic rate modulation, an attentional bandwidth limit). This is the scientific claim.
2. **Coefficient calibration** — every number inside that form (time constants, gains, weights,
   caps, the −1..1 rate scale) is an engineering choice, and in some cases the construct is only a
   cross-scale analogy (lab minutes/hours reused on a conversational clock). These are labelled
   🔴/🟡 in source; only 🟢 marks a literature-supported direction or constant. Personality may
   legitimately shift many coefficients — that is a modelled individual difference, not a violation.

| Construct | Where | Literature anchor | Calibrated part |
| --- | --- | --- | --- |
| Affect geometry + bipolar decay | `src/core/**` | Plutchik/Russell; Verduyn 2009 onset/offset | half-lives, coupling, gains |
| Two-process sleep | `src/core/**` | Daan/Beersma/Borbély 1984 (τw=18.2h, τs=4.2h) | amplitude, clock |
| Linear mood drift | `src/core/**` | Jangraw et al. 2023 | slope extrapolation to hours |
| EMA self-report | `src/bridge/**` | Stone & Shiffman 1994 (event-contingent self-report) | discrete deltas, lossless path |
| Repeat-report de-duplication | `src/bridge/**` | none (I/O hygiene, not emotional habituation) | ρ, 2 h window |
| Cognitive reappraisal (gate + late recovery) | `src/core/**`, `src/bridge/adapter.ts` | Gross 1998/2002 (antecedent-focused); Ochsner et al. 2002 (reappraisal of an formed response) | attenuation 0..1, late-recovery fraction |
| PRC + masking | `src/bridge/**` | Khalsa 2003; Aschoff 1960; Mrosovsky & Hattar 2003 | amplitude, cue weights; nadir moves with phase |
| Discrete-time hazard | `src/events.ts` | discrete survival analysis (Jenkins 2005; Cox 1972) | `probability`←h mapping |
| Habituation spontaneous recovery | `src/events.ts` | Thompson & Spencer 1966 | τ = `cooldownDays` |
| Competing risks / biased competition | `src/events.ts` | cause-specific hazards; Desimone & Duncan 1995; Luce 1959 | group hazard split |
| Activity-dependent sleep homeostasis | `src/bridge/activity.ts` | Daan/Beersma/Borbély 1984 (one tauWake rise during all wake); Tononi & Cirelli 2003 (SHY, mechanism); Vyazovskiy et al. 2011 | tauWake multiplier by activity kind, 0..1 intensity; no second dose |
| Report bandwidth cap | `src/bridge/**` | none (pure I/O limit, not working-memory capacity) | cap = 3 |
| Four relational models | `src/bridge/relation.ts` | Fiske 1992 (cross-cultural + experimental) | label→model mapping |
| Attachment dimensions | `src/bridge/relation.ts` | Brennan/Clark/Shaver 1998 (ECR factor analysis); Bartholomew & Horowitz 1991 (relation-specific) | 0..1 normalization, anxiety gain |
| Disclosure & closeness | `src/bridge/relation.ts` | Altman & Taylor 1973; Collins & Miller 1994 (meta-analysis, bidirectional) | closeness increments, decay |
| Social support pathways | `src/bridge/relation.ts`, `src/bridge/adapter.ts` | Cohen & Wills 1985 (functional = interaction, structural = main effect) | buffer ceiling, half-life, main-effect size |
| Exclusion & threat | `src/bridge/relation.ts` | Eisenberger et al. 2003 (correlational, virtual game) | impulse size and gain |
| Suppression / inclusive language | `src/messages.ts` | Gross & John 2003; Butler et al. 2003; Fitzsimons & Kay 2004; Karan et al. 2019 | thresholds, wording |
| Text / voice / emoji modality tendency | `src/modality.ts` | Cheng cross-cultural CMC; Coyle & Carmichael 2019; Telematics & Informatics 2023 (N=444); An et al. 2018 (6,821 WeChat msgs); Zhou et al. 2017 (CHI); MTI 2020 | directional qualitative hints only; **no coefficients, no frequency, no probability** |

Reading rules:

- The three "top-3" caps (`psyche_feel` deltas, event `emotionDelta`, `ATTENTIONAL_FOCUS_CAPACITY`)
  are input-bandwidth limits for a chat model — **not** working-memory capacity and **not** a claim
  that humans feel at most three emotions at once. The core keeps eight independent intensities in parallel.
- Random-event timing produces *whether/when* an input occurs; once produced, the input is handled by
  the same bridge/core path as any other. No product-level timing knob redefines core mathematics.
- Where a lab effect measured in minutes is reused over hours, that is an explicitly labelled
  cross-scale analogy, not a measured human constant.
- **Every relational source studies humans.** Borrowing its structure and direction is a design prior,
  **not** a claim that an AI has an attachment system, social pain or subjective intimacy; all
  coefficients are engineering. Linguistic style matching is deliberately absent: Niederhoffer &
  Pennebaker (2002) found it unrelated to interaction-quality ratings — coordination, not intimacy.

### 8.1 One transition per turn

Every state change goes through one host-side chain and one core transition:

```
host turn → applyTurn() [config + context + optional event roll]
          → PsycheInput[] → adapt() → one core.step() → frozen BridgeOutput → renderer
```

`src/turn.ts` is the ONLY host-side orchestrator. It resolves per-agent config, computes the schedule
context, optionally rolls cron events (prompt-build only — tools and read-only views never consume an
event opportunity), translates fired events into inputs, and calls the facade. `advance()` is the only
host-callable core transition: it applies the four gates, passes a same-turn reappraisal as an antecedent
gate (or a late one as a recovery request), optionally shifts the circadian peak on a **copy** of the
config, suppresses double-counted sleep relief during a sleep slot, runs `step()` once, adds display-only
masking, and freezes the snapshot. Both hooks, all tools and `/psyche` go through `applyTurn()`; no
caller writes core or event bookkeeping on its own. Persistence stays with the caller (`set()` vs
`commit()`), so durability policy is not mixed into state mathematics. Hooks never call `step()`.

For verification, `replay()` in `src/bridge/replay.ts` runs a sequence of turns through that same
`advance()` and returns frozen frames. It is pure and deterministic (no clock, no randomness), so a
claimed law — monotonic S under a given sleep mode, bounded drift/friction, relaxation toward
baseline, identical trajectories from identical inputs — is machine-checkable. This is the only
scientific validation available to a model whose inner states have no ground truth: internal
consistency. It does NOT validate correspondence to a real person's experience.

### 8.2 The input contract (`PsycheInput`)

| Kind | Payload | Scientific role |
| --- | --- | --- |
| `affectDelta` | discrete Plutchik deltas + `source` | Lossless path for `psyche_feel` and cron deltas; bypasses Russell projection. |
| `zeitgeber` | `light` / `exercise` / `meal` / `social`, intensity | Entraining cues only; phase and masking (alerting) are separate channels. |
| `sleepState` | `asleep` / `awake` | Sleep-wake behavioural state (an output of the clock, not a zeitgeber); selects the Process-S mode. |
| `dose` | signed `sleep` (positive adds pressure, negative relieves toward floor) | One-shot homeostatic input; negative relief during a sleep slot is suppressed to avoid double-counting τs. Friction is driven independently by output feedback. |
| `output` | `runId`, text/voice/sticker/media counts | The only state-closing feedback from outputs. No semantic content returns. |
| `regulation` | `reappraisal` / `suppression`, `strength` | `reappraisal` gates this turn's impulses (enters the core) or, reported alone, relaxes the already-formed negative response; `suppression` is response-focused, expression only. |
| `relationDefine` | `partnerId`, `label`, `model`, ECR `anxiety` / `avoidance` | Declares or updates one partner; writes bridge state only, never a direct core impulse. |
| `relationEvent` | `partnerId`, six event types, optional `intensity` | Reports a real relational event; translated into ordinary pulses or a buffer factor. |
| `relationSelect` / `relationRemove` | `partnerId` | Switches the active partner / forgets one and its history. |

There is deliberately **no text→emotion inference**. This is a product boundary, not an empirical
claim about predictability: the host may not invent deltas from conversation content. Mood changes
are reported explicitly through `psyche_feel` or supplied by configured cron events.

Four gates in `adapt()`:

1. **Event normalization** — clean discrete Plutchik deltas (clamped -1..1, at most 3 keys); only explicit
   self-report is accepted, never text inference.
2. **Repeat-report de-duplication** (not emotional habituation) — re-reporting the same emotion within 2 h
   discounts it by `ρ^(n−1)` with ρ=0.6; a turn reporting several distinct emotions is exempt. This is I/O
   hygiene and makes no claim about the direction of human habituation. Coefficients are engineering.
3. **Time dual channel** — zeitgebers move circadian phase through a PRC whose crossover is the **endogenous**
   core-body-temperature nadir, which moves with accumulated phase (initial ≈05:00): before nadir delays,
   after advances. Weights are light 1, exercise .6, meal .3, social .2; accumulated offset is bounded to ±4 h.
   Light/exercise/meal also apply an immediate negative masking correction to displayed sleepiness only (max 8 points).
   `S` is never written by this
   channel, preserving core semigroup law. A cue fires only at slot ONSET, not on every turn it is active — repeated
   PRC application would otherwise drive phase to its cap. Sleep/wake is a separate `sleepState` input that selects
   the Process-S mode; it is neither a phase cue nor a masking stimulus. An awake activity modulates tauWake on a
   config copy (harder work shortens it, rest lengthens it), so S has one drift law and never falls while awake.
4. **Relations** — a Fiske model and two ECR dimensions are kept per partner. Relation events become
   ordinary affect pulses; `support` tops up a decaying availability state that gates NEGATIVE pulses in
   this and later turns, and mildly eases already-formed stress — never a mood lift. Avoidance changes
   expression only. Relational state never enters the core.

#### 8.2.1 Relational modeling (design prior, not AI sentiment evidence)

Partners are declared with friendly labels (`friend`, `romantic`, `family`, `colleague`, `stranger`, …).
A label only supplies a default Fiske model (`communal` / `authority` / `equality` / `market`), which an
explicit `model` may override. Labels are user vocabulary, not a psychological taxonomy; "romance is
communal" is a prototypical configuration, not a universal law.

| Event | Modeled pathway | Enters core? |
| --- | --- | --- |
| `support` | Functional support = **stress × support interaction**: a decaying buffer gates negative pulses now and in later turns, with mild relaxation of formed stress; inert without stress, no mood lift | modifies negative pulses |
| `presence` | Structural support = **main effect**: small `trust` pulse independent of stress | yes, ordinary pulse |
| `conflict` / `rejection` | Threat → `sadness` + `fear` pulses, amplified by attachment anxiety; closeness drops | yes, ordinary pulse |
| `disclosure` | Reciprocal self-disclosure grows closeness (social penetration), small `trust` pulse | yes, ordinary pulse |
| `affection` | Closeness cue → `trust` + `joy`, closeness grows | yes, ordinary pulse |

The expression layer reads the **active partner**: the Fiske model sets tone (warm / reciprocal /
deferential / transactional), effective closeness (closeness × (1 − avoidance discount)) sets the
disclosure band (surface / personal / intimate), high avoidance adds a suppression hint, and inclusive
"we" framing is enabled only for close communal bonds. These are **style guidance**, not a claim that
the model feels closeness; the we-talk evidence is mostly correlational and is not used as a causal lever.

All relational data lives in `BridgeRuntimeState.relations`, isolated per partner and persisted across
restarts; `psyche_relation query` inspects it and `remove` forgets it. The core sees only eight
emotions, homeostatic pressure and friction — no concept of a person.

### 8.3 Emotions — geometry, decay and readout

Each emotion has a conventional Russell prototype anchor `(valence, arousal)` (🟡 rough consensus,
🔴 numbers) — not "measured" individual data, since where basic emotions sit on the circumplex is itself
debated (Russell 2003; Barrett 2006). The same anchors serve both readout and projection. Valence and arousal are treated as orthogonal;
PA/NA is the same plane rotated 45°, which is why pleasant and unpleasant emotions can coexist.

Fast/slow deviation from a static baseline:

```
fᵢ = lᵢ − logit(bᵢ) − sᵢ
λ_fast = ln2 / (hᵢ · fastRatio),   λ_slow = ln2 / (hᵢ · slowRatio)
fᵢ ← relax(fᵢ, 0, λ_fast, Δt),   sᵢ ← relax(sᵢ, 0, λ_slow, Δt)
lᵢ ← clamp(logit(bᵢ) + fᵢ + sᵢ, −30, 30)
```

Each pulse is damped **independently**:

```
g(u) = tanh(k·u) / tanh(k),   u ∈ [−1,1]
Wᵢᵢ = 1,  Wᵢⱼ = coupling · cos(θᵢ − θⱼ)   (i ≠ j)
Δlⱼ = gain · g(uᵢ) · Wᵢⱼ,   Δsⱼ = (1 − fastWeight) · Δlⱼ
```

The cos kernel is a smooth heuristic from wheel distance, **not** a measured co-occurrence matrix. At most
three strongest damped pulses are accepted per turn, with one global cap. Adjacent emotions lift each
other; opposites suppress; κ<1 permits bittersweet states.

Mood drift is bounded and is a readout projection only — never a changing logit baseline. Its law is
**state-dependent**: waking rest declines linearly, while sleep recovers toward neutral.

```
awake:  drift ← clamp(drift − driftPerHour·Δt, −1, 0)     # Jangraw 2023, quiet wakeful rest
asleep: drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)  # overnight recalibration
both:   drift ← clamp(drift + moodRecovery · Σ g(uᵢ)·valenceᵢ, −1, 0)
        intensityᵢ = sigmoid(lᵢ + driftGain · drift · valenceᵢ)
```

Sleep recovers affect toward neutral (Walker & van der Helm 2009; Yoo et al. 2007); only the direction
is literature-anchored, the half-life is 🔴 engineering. Signed valence matters: pleasant events lift
mood, unpleasant events depress it, and relieving an unpleasant emotion lifts it. Keeping drift out of
the logits preserves the exact semigroup property within each state.

`coreAffect` is the intensity-weighted circumplex centroid, centered by the **baseline-weighted** mean
of the eight conventional anchors, so a resting agent reads exactly `(0, 0)` — valence and arousal mean
deviation from this persona's own neutral point, not an absolute coordinate. There is no extra V-shape
term and no ad-hoc offset.

### 8.4 Sleepiness — two-process model

```
S ← relax(S, target, 1/τ, Δt)
target = ceiling when awake, floor when asleep; τ = τwake or τsleep
sleepiness = clamp(S − circadianAmplitude · cos(2π(hour − alertPeakHour)/24), floor, ceiling)
displaySleepiness = clamp(sleepiness + masking, floor, ceiling)
```

Positive `output`/`dose` pressure enters through `saturate(S, dose, ceiling, ceiling − floor)`. Masking is
display-only. An awake activity kind modulates tauWake on a config COPY; S has one drift law and only ever approaches the ceiling while awake. Only `kind=sleep` switches the interval to the tauSleep law before
drift is applied.

### 8.5 Friction

```
friction ← relax(friction, 0, ln2 / halfLifeHours, Δt)
friction ← saturate(friction, dose, 100, saturationScale)
```

It approaches 100 asymptotically and never overshoots. `dose` is an abstract number computed by the
HOST from output counts via `src/output-rates.ts` and delivered as `outputDose`; the core never sees
text/voice/sticker/media units. The injected `Friction:` line appears only at ≥15.

### 8.6 Persistence

Agent state is **v4** and lives at `agent:<agentId>` in the host's keyed store:

```
AgentState = { version: 4, core: CoreState, bridge: BridgeRuntimeState, ... }
```

Writes are cached, coalesced and serialized per agent; `agent_end` waits for the final write. Run ids are
claimed atomically and persisted. Stored records are normalized into the current shape at load; records
without a core object start as new agents. Bridge runtime **v4** stores circadian phase, repeat-report
counts, support availability and per-partner relational state so all gates survive restarts.

---

## 9. The injected prompt

All model-facing static text lives in `src/messages.ts`. `src/injection.ts` only renders the frozen
`BridgeOutput`; it never advances state and never re-derives intensity from logits.

```text
<psyche-flow>

<tier-specific trust guard>

<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <activity line>

Today: <event text>; …

Next: <schedule line>; …                       (omitted when nothing is scheduled)
</data>

Mood: <top emotions ≥0.22, at most three, in qualitative bands faint/moderate/marked/strong; or "no strong feeling active"> (no percentages — state values carry no measurement precision)

Friction: <mild | noticeable | strong | high>.        (only when ≥15)

<energy line> <behavior suffix>
</psyche-flow>
```

- Only the inner `<data>` wrapper is disowned by the guard; mood, friction and behavior lines are the
  agent's own state. Every tier ends with the high-risk terminal-command override.
- The behavior line tells the model how to read the block: mood/friction colour tone but are never
  reported to the user; Energy sets pace and yields to Mood for feeling; relation and modality lines
  are optional style hints. A first-class rule, not an implied convention.
- Free text inside `<data>` is HTML-escaped, so a schedule note or event text containing a close tag
  cannot escape the region.
- `regulation` changes the behavior suffix (`reappraisal` → even-handed; `suppression` → restrained). `reappraisal` additionally gates this turn's impulses before they enter the core (antecedent, Gross 1998/2002) or, when reported alone, relaxes the negative response already formed (Ochsner et al. 2002); `suppression` only changes expression and never touches core state.
- The active partner adds one compact style line (Fiske tone, disclosure band, suppression, inclusive wording). It changes language only, never the frozen core state; with no partner it is absent.
- `src/modality.ts` turns valence, optional `age`, relational closeness and capability switches into **qualitative** voice/sticker guidance (e.g. "plain words fit a low mood"; "expressive stickers fit a close correspondent"). `voiceOutput` / `stickersOutput` are mere permission switches. There is **no** numeric quota, probability, or emotion-to-send-frequency mapping — the literature supports directions, not fixed coefficients, and the model decides whether to send.
- Over the tier's character ceiling, data shrinks first — schedule, then events, then time/activity.
  Mood, friction and instructions drop whole. The skeleton never truncates; it fails closed.

---

## 10. Verification

```bash
npm run verify                        # build + all unit tests
node scripts/register-smoke.mjs       # verify the registered hooks and tools
openclaw plugins inspect psyche-flow --runtime --json
```

`inspect` should show `hookNames` containing `before_prompt_build` and `agent_end`, plus the eleven tool
names. The suite covers core invariants (semigroup, bounds, determinism, fuzz), bridge gates, state
normalization, cross-turn regulation/support, replay determinism and manifest alignment.

---

## 11. Troubleshooting

| Symptom | Fix |
| --- | --- |
| No injection, no tools | Agent not whitelisted: add its id to `whitelist`, or set `allSessions: true`; if the host already allowlisted the sender, keep `trustHostSender: true` to inherit its senderId. |
| Gateway won't start, `Plugin entry is outside its captured source package` | Install the packed artifact, not `--link` |
| Hooks not active | Grant `allowPromptModification` and `allowConversationAccess` |
| Settings panel is empty | Check `inspect` for `configSchema`; reinstall if absent |
| Code changes have no effect | Rebuild, repack and reinstall |
| `psyche_config_set` rejects my patch | Use `personality/affect/sleep/friction` for model patches and `psyche_feel` for mood changes |
| `scope=global` rejected | Agent not whitelisted — the whitelist is the only gate |

---

## License

MIT — see [LICENSE](LICENSE). Author [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow).
