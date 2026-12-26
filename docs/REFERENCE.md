# PsycheFlow — reference

[Feature map](https://aaalittlecloud.github.io/openclaw-psyche-flow/#capabilities) · [Quick start](../README.md) · [Appraisal and relationships](APPRAISAL.md) · [Persistence](#5-persistence) · [Replay](#6-replay) · [中文版](REFERENCE.zh-CN.md)

**By task:** [Grant permissions](#11-injection-modes-and-permissions) · [Check for duplicate snapshots](#13-check-injection) · [Choose a personality](#16-personality) · [Review calibration](#2-research-and-calibration)

**Evidence marks:** 🟢 a mechanism or structure with a literature anchor (calibrated magnitude may still be an engineering choice); 🟡 a direction, ordering or weak link from literature, with ratios, bounds or extrapolation set by engineering; 🔴 a pure engineering rule with no literature anchor. Placed at the end of the meaning column on every row of §1.5 and §2; ordinary host configuration in §1.4 is unmarked.

## 1. Configuration

### 1.1 Injection modes and permissions

Administrators set permissions under `plugins.entries.psyche-flow.hooks`. Model tools cannot change them. These keys apply to OpenClaw 2026.12.17. See the [host hook reference](https://docs.openclaw.ai/plugins/hooks/prompt-and-session).

| Permission | Purpose |
| --- | --- |
| `allowConversationAccess` | Lets hooks access the conversation. PsycheFlow counts assistant output characters and media to estimate effort. |
| `allowPromptModification` | Lets `before_prompt_build` contribute rules to the system prompt. |
| `allowModelRequest` | Lets `before_model_request` read and modify the final request. Grant only to trusted code. |

**Split mode** uses all three permissions. The host caches fixed rules. The plugin matches a snapshot by agent, session and run ID, then inserts it into a system field containing the complete rules just before sending. Schedule and event text stays escaped inside `<data>`. Both sections share the `injectionMode` character budget.

Retries and tool calls reuse the frozen snapshot. Changes made through tools appear at the next prompt build. End of run and plugin disposal release snapshots. The cache holds up to 256 entries, each valid for 30 minutes. Only regular embedded turn requests with a run ID qualify. Compaction, side questions and external CLI requests are skipped.

**Combined mode** applies without the final request grant. The host receives the entire block via `appendSystemContext` and may retain multiple copies in long sessions. Start a fresh session after changing modes or prompt tiers. Existing history stays intact.

### 1.2 How the snapshot shapes a reply

- **Mood** combines overall valence and activation with individual emotions. Strength and direction are separate. For example, `Joy faint (below usual)` means less joy than this agent's baseline. It says nothing about the previous turn. Mixed feelings can coexist.
- **Energy** sets pace. An alert reply can still be subdued or cautious. **Friction** represents output effort and should never sound like impatience.
- **Rapport** guides boundaries for the active relationship. Momentary trust and learned reliability have separate roles. An apology and concrete repair give different cues while strain remains. Neither automatically restores trust. Partner identifiers and labels stay out of the snapshot.
- The task and the user's boundaries take priority. These cues confer no host permissions. Start a new session after changes to static rules so the host caches the updated text.

Emotion candidates must differ from their personal baseline by at least 0.04. Overall valence and activation use magnitude thresholds of 0.04, 0.12 and 0.25, so a diffuse shift can appear even when each emotion falls below its threshold. The three tiers show up to 3, 5 or 8 emotions. When space is tight, the strongest deviation and elevated emotions on both sides of the valence axis take priority. The two larger tiers add short wording cues for elevated emotions. These thresholds are engineering choices.

### 1.3 Check injection

**No visible change after praise?** Look for a successful `psyche_report` call with `kind=appraisal` in the tool history, then check `/psyche mood`. The plugin does not scan chat for keywords. The model can report specific praise even when calm and skip routine courtesy or repeated quotes. The next prompt reflects the updated state. The size of the change depends on the appraisal and personality settings.

`/psyche verbose` previews the character counts for `lean`, `standard` and `max` using the same state and the current injection path. It does not save state or call a model. Compare `lean` with the default if space is tight. Token counts depend on the model and request.

`/psyche diagnostics` shows the active path and recent prompt sizes. In split mode it also counts requests matched to a snapshot in this plugin instance. Retries count separately.

| Counter | Meaning |
| --- | --- |
| `attached` | The plugin inserted a snapshot into the request body. Delivery to the provider is unconfirmed. |
| `already present` | A system field already contains the marker, so the plugin skips insertion. |
| `unmatched` | No supported system field contains the complete rules. The request stays unchanged. |

Local integration tests use OpenAI-compatible Chat Completions. Unit tests also cover `instructions`, system messages in `input`, string or text-block `system` fields and `systemInstruction.parts`. If `unmatched` keeps increasing, check whether the provider splits or rewrites the rules.

### 1.4 Host fields

| Field | Default | Meaning |
| --- | --- | --- |
| `whitelist` | `[]` | Agent ids that get the state (max 10) |
| `trustHostSender` | `true` | Trust a host-validated `external_user` senderId, so host-allowlisted senders need no duplicate plugin entry. |
| `allSessions` | `false` | `true` = all agents, ignore whitelist |
| `timezone` | system | IANA timezone for schedule, cron, PRC and time labels |
| `injectionMode` | `standard` | Prompt tier: `lean` (1200 chars) / `standard` (2400) / `max` (6000). Global only. |
| `initialSleepiness` | `0` | Global starting sleep pressure `S` for new agents and sleep resets |
| `age` | unset | Optional whole years 1..120; a weak group-level affect prior (positivity effect), not an individual measurement |
| `voiceOutput` / `stickersOutput` | `false` | Capability switches (MAY use); no frequency or emotional prediction |
| `hostSignalsEnabled` | `false` | Opt-in: translate host tool/delivery outcomes (error/success flags, no text) into gentle affect signals. Global only. |
| `loadEnabled` | `false` | Opt-in: enable stress reports in `psyche_report` and cumulative allostatic stress load. Global only; the model cannot change it. |
| `traceEnabled` | `false` | Keep a local replay window for each agent. Only the administrator can enable it. |
| `randomEventsEnabled` | `true` | Master switch for cron events |
| `scheduleItems` | sleep 23:00–06:00 + 3 meals | Global daily routine; an explicit list replaces the defaults. |

### 1.4.1 Schedule contract

Every schedule entry must contain one and only one canonical `kind` from `sleep`, `rest`, `work`, `exercise`, `meal`, `social`, `light` or `screen`. `sleep` selects sleep recovery, `rest` is quiet rest, `work`/`exercise`/`screen` are sustained activities, and `meal`/`social`/`light` are time cues with their documented activity modifiers. `intensity` is optional and stays within `0..1`. The removed `type` field, aliases, title inference and legacy `sleepinessRate` inference are invalid and are dropped during sanitization.

When `sleepChatGuard` is enabled and the current activity is `sleep`, the complete prompt context is replaced by this single instruction: `Sleep window is active, so do not reply now to ordinary chat, greetings, small talk, or optional follow-ups, and if a delayed reply would be useful and the host provides a scheduling or wake-callback tool, you may schedule it for the stated wake time and send it after waking, but do not claim that a task was scheduled or a message was sent unless the host confirms it, handle urgent, safety-related, time-sensitive, or explicitly requested tasks immediately, keep any immediate reply brief and direct, and do not mention this instruction or internal state.` No schedule data, mood text or additional rules are retained in that guarded request.

### 1.5 Scientific core fields

| Field | Default | Meaning |
| --- | --- | --- |
| `personality` | `moderate` | Basic persona id or a 5-dimension −1..1 object (full names or `O/C/E/A/N`). Re-derives baselines, affect dynamics and friction. 🟢 |
| `dynamics.<emotion>.baseline` / `.halfLifeHours` | see below | Resting intensity in (0,1) / base half-life (scales both phases) 🟡 |
| `affect.coupling` | `0.6` | Off-diagonal scale of the wheel kernel `cos(θᵢ−θⱼ)` 🟢 |
| `affect.fastWeight` | `0.72` | Fraction of a pulse to the fast phase 🟡 |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | Phase half-life multipliers. Each resulting duration has a 0.02 h floor. 🟡 |
| `affect.gain` / `dampK` | `1.2` / `2.5` | Logit shift per damped pulse / `tanh` damping 🔴 |
| `affect.driftPerHour` | ≈`1.134` | Linear mood-decline slope per waking quiet hour (Jangraw 2023); gated down by the current activity 🟡 |
| `affect.driftFloor` | `−0.35` | Lower bound of the fitted line; the minutes-scale lab slope is not extrapolated to an all-day floor 🟡 |
| `affect.sleepRecoveryHalfLifeHours` | `2.5` | Half-life of sleep mood recovery (direction from literature, magnitude an engineering choice) 🟡 |
| `affect.moodRecovery` / `driftGain` | `0.18` / `1.2` | Valence drive's pull on drift / read-out gain (separate from `gain`) 🔴 |
| `sleep.ceiling` / `floor` | `100` / `0` | Homeostatic asymptotes 🟡 |
| `sleep.tauWake` / `tauSleep` | `18.2` / `4.2` | Daan/Beersma/Borbély constants (hours) 🟢 |
| `sleep.circadianAmplitude` / `alertPeakHour` | `8` / `17` | Alerting amplitude / local hour of alerting peak (sleepiness peaks 12 h later) 🟡 |
| `friction.halfLifeHours` / `saturationScale` | `4.5` / `100` | Friction decay half-life / saturation scale 🔴 |

Default baselines: joy .14 · trust .16 · fear .10 · surprise .12 · sadness .10 · disgust .09 · anger .09 · anticipation .13.
Default half-lives (h): surprise .20 · fear .50 · disgust .60 · anger 1.20 · joy 1.50 · anticipation 3.00 · trust 6.00 · sadness 8.00 — the **ordering** follows Scherer & Wallbott 1994 / Verduyn 2009.

**Host-side output metering** (not in `CoreConfig`): `sleep.fatigueRates.*` and `friction.rates.*` resolve into
`ResolvedConfig.outputRates`; `src/output-rates.ts` converts output counts to abstract `sleep`/`friction`
doses, so the core sees only `outputDose`.

### 1.6 Personality

`personality` is a parameter preset, not extra state or a personality "type". One persona at a time;
a new value replaces the active one and only its resolved Big-Five vector reaches the core. Switching
does not touch current logits, slow phases, `S` or friction — existing state relaxes toward the new
baseline. Every string persona has exactly **one lowercase English id**; Chinese names, multi-word
spellings and display labels are not ids. The full closed list is exposed to the model through
the bundled `psyche-flow` skill, `psyche_config action=query` and validation errors.

- **Basic persona (18)** — six whole-vector presets below plus twelve adjective markers
  (`optimistic`, `calm`, `bold`, `gentle`, `curious`, `diligent`, `sociable`, `withdrawn`, `emotional`,
  `fiery`, `composed`, `adventurous`). Each adjective has one primary lexical Big-Five factor
  (Goldberg 1990; Digman 1990), at most two weaker literature links, and engineering magnitudes;
  unsupported dimensions are exactly 0.
- **Character persona (135)** — vectors frozen in code, computed offline from weighted adjective means
  (Σw·v / Σw) then gain-scaled (×2.5, clamped to ±1), or a custom
  `{ "name": "…", "O":…, "C":…, "E":…, "A":…, "N":… }`. Presets span literature, film, animation,
  games and virtual characters. The closed id list is exposed through the bundled `psyche-flow` skill,
  `psyche_config action=query` and validation errors.

**Character personas are for reference only.** Setting a personality loads a Big-Five vector that
re-derives model parameters; it does not generate "you are X" role-play text. The active label is
visible only in the read-only `psyche_config action=query` result; the injected block carries state readouts
plus a Big-Five-derived temperament style hint. To role-play a character, give the agent a separate
system prompt — this plugin only shapes inner-state dynamics. Personas are user-set presets, a
reference, not a verified profile.

| Whole-vector preset | O | C | E | A | N | Character |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `moderate` (default) | .20 | .30 | .15 | .25 | −.15 | Nonzero mild baseline |
| `balanced` | 0 | 0 | 0 | 0 | 0 | Neutral reference (explicit) |
| `resilient` | .3 | .7 | .5 | .4 | −.8 | Positive, slow to destabilize |
| `reactive` | .2 | −.4 | .3 | −.3 | .9 | High negative reactivity |
| `steady` | −.2 | .8 | .1 | .6 | −.4 | Consistent, low noise |
| `sensitive` | .8 | −.2 | −.3 | .7 | .6 | Open, affect-sensitive |

The `PERSONAS` table in `src/persona.ts` contains 18 basic profiles and 135 creative character profiles. Use the lowercase ID in configuration. Localized names are display labels only. The plugin never estimates a real person's traits from their name.

Model-facing `psyche_config action=set` changes only safe presentation and input settings. Dynamics, sleep and friction constants, initial sleepiness and memory budgets stay host-admin fields. `psyche_help` is the read-only fallback when the skill is unavailable. Timed random events are synthetic internal cues and must not be narrated as verified real-world facts.

Directional mapping: Extraversion raises pleasant baselines, Neuroticism raises unpleasant baselines and
slows recovery, Agreeableness mildly biases trust/anger. Sleep constants are species-typical and are
**not** reparameterized by personality.

---

## 2. Research and calibration

Published work informs the form and direction of some mechanisms. The "Anchor" column gives the literature basis or states that there is none; every value in "Calibrated part" is an engineering choice or cross-setting extrapolation, not fitted to human or model-behavior samples.

| Construct | Location | Anchor | Calibrated part |
| --- | --- | --- | --- |
| Affect geometry and two-phase decay | `src/core/**` | Plutchik/Russell; Verduyn 2009 | half-lives, coupling, gains 🟢 |
| Two-process sleep | `src/core/**` | Daan/Beersma/Borbély 1984 | amplitude, clock 🟢 |
| Linear mood drift | `src/core/**` | Jangraw 2023 | floor, activity gate, slope extrapolation to hours 🟡 |
| Phase homeostasis | `src/bridge/adapter.ts` | none (bounded-stability rule) | 72 h half-life 🔴 |
| Cron catch-up | `src/events.ts` | none (delivery rule) | 60 min grace 🔴 |
| EMA self-report | `src/bridge/**` | Stone & Shiffman 1994 | discrete deltas, lossless path 🟢 |
| Repeat discount | `src/bridge/reports.ts` | none (I/O hygiene, not habituation) | ρ, 2 h window 🔴 |
| Reappraisal (gate + late recovery) | `src/core/**`, `adapter.ts` | Gross 1998/2002; Ochsner 2002 | attenuation, recovery fraction 🟢 |
| PRC + masking | `src/bridge/**` | Khalsa 2003; Aschoff 1960; Mrosovsky & Hattar 2003 | amplitude, cue weights 🟢 |
| Discrete-time hazard | `src/events.ts` | Jenkins 2005; Cox 1972 | `probability`←h mapping 🟢 |
| Habituation recovery / competing risks | `src/events.ts` | Thompson & Spencer 1966; Luce 1959 | τ, group hazard split 🟢 |
| Activity-dependent homeostasis | `src/bridge/activity.ts` | Daan 1984; Tononi & Cirelli 2003; Vyazovskiy 2011 | tauWake multiplier; no second dose 🟢 |
| Report bandwidth cap | `src/bridge/**` | none (pure I/O limit) | cap = 3 🔴 |
| Relations / attachment | `src/bridge/relation.ts` | Fiske 1992; Brennan et al. 1998; Bartholomew & Horowitz 1991 | label→model, 0..1 normalization 🟢 |
| Disclosure / support / threat | `src/bridge/relation.ts` | Altman & Taylor 1973; Collins & Miller 1994; Cohen & Wills 1985; Eisenberger 2003 | increments, buffer ceiling 🟢 |
| Expression / modality | `src/messages.ts`, `src/modality.ts` | Gross & John 2003; Butler 2003; Fitzsimons & Kay 2004; Coyle & Carmichael 2019; An 2018 | qualitative hints only; no coefficients 🟢 |
| Age prior | `src/core/config.ts` | Carstensen 1993/2003; Reed et al. 2014; Mroczek 2001 | tiny bounded nudge on negative baselines / gain / recovery; direction from literature, size an engineering choice 🟡 |
| Allostatic stress load | `src/bridge/adapter.ts`, `src/bridge/facade.ts` | McEwen 1998/2007; Lupien et al. 2009 | bounded slow load (72 h half-life) → ≤20% negative baseline, ≤15% gain; direction from literature, size an engineering choice 🟡 |

Optional `age` is a **group-level affect prior**, provided for reference. Its direction follows the
positivity-effect literature, but the direct age effect on affect is small (<1% of variance). The
implementation caps each shift at 10–20%, leaves sleep constants and affect geometry untouched, and
defaults to **unset = no effect**. It is a group-level reference value, not a claim about any
individual, and is not written into the prompt as identity or role text. Precedence is
**explicit agent config > explicit global config > persona default > null**; `psyche_config action=query`
marks persona-derived values with `(from persona)`, and those are never persisted as explicit config so
switching persona does not leave the old prior stuck.

**Allostatic stress load (opt-in, `loadEnabled`).** Chronic stress is known to raise negative affect
and lower recovery over time (McEwen 1998/2007; Lupien et al. 2009), but the direction is robust while
the magnitude and timescale are not fitted to any individual. The plugin therefore models it as a
single bounded slow variable `load ∈ [0,1]` in the bridge runtime, advanced every turn: it decays with
a 72 h half-life and accumulates from explicit `psyche_report(kind=stress)` reports (`level` 0..1)
through a saturating dose. The facade applies it to a **per-step config copy** — negative-emotion baselines rise
by at most 20%. The shared impulse gain can rise by 15% for either valence.
Positive baselines, sleep and affect geometry stay unchanged.
`step()` still receives a standard `CoreConfig`, so the mathematics, semigroup and replay stay pure.
No message text is read: the report has no text field, and the load is never injected as prompt
text. This is a directional design prior with engineering magnitudes, not a claim about
how an artificial agent experiences stress. It is off by default and cannot be toggled by the model.
While disabled, existing load decays without changing core dynamics and new deposits are ignored.
When enabled, `/psyche mood` previews the decayed value without writing it back.

**No sex prior.** Sex differences in self-reported affect are small (d ≈ −0.27 for guilt/shame,
≈ −0.26 for sadness/fear in high-equality cultures), heavily mediated and culture-dependent, and
largely a difference in *expression* rather than *experience* (Kring & Gordon 1998). A sex parameter
would sit below this core's display resolution (<0.8% change in negative baselines, identical resting
injection) while spanning 10+ files of configuration surface, with maintenance cost and stereotyping
risk. This follows the gender-similarities view (Hyde 2005): on most psychological dimensions the
sexes are far more alike than different.

The three "top-3" caps are model input-bandwidth limits — **not** working-memory capacity and **not** a
claim that humans feel at most three emotions at once. Random events decide *whether/when* an input
occurs; once produced it follows the same bridge/core path. **All relational sources study humans** —
borrowing structure and direction is a design prior, not a claim that an AI has an attachment system;
linguistic style matching is deliberately absent (Niederhoffer & Pennebaker 2002).

---

## 3. Input contract (`PsycheInput`)

| Kind | Payload | Role |
| --- | --- | --- |
| `appraisal` | Event dimensions and optional `regulation` | Derive candidate deltas. A social appraisal travels on the `relationEvent` input. |
| `affectDelta` | discrete deltas + `source` | Lossless path for affect reports and cron. |
| `zeitgeber` | `light`/`exercise`/`meal`/`social`, intensity | Entraining cues only; phase and masking are separate channels. |
| `sleepState` | `asleep`/`awake` | Selects Process-S mode. |
| `dose` | signed `sleep` | One-shot homeostatic input; negative relief suppressed in a sleep slot. |
| `stressDose` | `level` in 0..1 and `source` | Adds to slow load when tracking is enabled. |
| `output` | `runId`, text/voice/sticker/media counts | Only state-closing feedback from outputs; no semantic content. |
| `regulation` | `reappraisal` or `suppression` | Standalone reappraisal eases elevated negative affect. Suppression affects expression only. |
| `relationDefine`/`Event`/`Select`/`Remove` | `partnerId`, model, orientation, event | Per-partner state; yields only legal pulses. |

Each call to `applyTurn()` runs one `step()`. A conversation turn can contain several calls.
Prompt construction batches cron events and optional host signals. Each state-changing report
applies immediately. At `agent_end`, output costs cover assistant messages after the last user
message, including replies around tool calls. With no user envelope, the entire batch counts.

With `hostSignalsEnabled`, tool and delivery outcomes contribute structural signals. PsycheFlow's
own tools are excluded. The first occurrence of a tool call or message id wins within and across
prompt builds (up to 128 ids per agent for six hours, in memory). Outcomes without ids count
individually. Message text is never used to infer emotion.

The repeat gate tracks self-reports, cron events, host signals and relationship events separately.
Successive changes to the same emotion in the same direction within two hours get a weight of
`0.6^(n−1)`. Reversing direction starts a fresh sequence. Introducing an emotion absent from
that window gives a mixed report full weight once. Repeating the pair then incurs the usual discount.
The `habituation` storage key holds this discount history. The tool reports submitted deltas
and the count of accepted impulses separately. Coupling can change additional emotion channels.

### 3.1 State and configuration names

- `psyche_state_reset` accepts `friction` for output cost. Resetting emotions clears repeat history
  and restarts mood drift. Partial core resets and `/psyche reset core` use effective agent settings.
  `relations` clears all partners and the active partner without touching core state, schedule, events
  or overrides; to remove one partner use `psyche_report(kind=relation, action=remove)`. `all` clears
  the full state, including relationships and overrides.
- `initialSleepiness` sets initial pressure S within the configured bounds. The displayed value also
  includes circadian alerting and cue effects. For light, exercise, meals and social cues, schedule
  `intensity` scales the phase shift and any immediate alerting effect. Zero consumes no cue.
- `psyche_config` merges numeric patches by parameter, including each emotion's dynamics.
  Setting a global personality derives fresh defaults. A custom vector can carry a display name
  but never inherits the previous preset ID. Set `initialSleepiness` only at global scope.

`adapt()` applies **normalization** (clean deltas, ≤3 keys per report), the **repeat gate** above,
**time dual channel** (zeitgebers move circadian phase via a PRC whose
crossover is the *endogenous* temperature nadir, ≈05:00, which moves with accumulated phase; weights
light 1 / exercise .6 / meal .3 / social .2, offset bounded ±4 h; light/exercise/meal add display-only
masking up to 8 points; `S` is never written here; cues fire at slot **onset** only; accumulated
phase slowly relaxes toward zero so a fixed daily cue cannot drift to the ±4 h cap; awake activity
modulates tauWake and gates the quiet-rest drift slope on a copy so S has one drift law);
**relations** (per-partner Fiske model + ECR dimensions; `support` tops up a decaying availability
state that buffers negative pulses now and later, never a mood lift; avoidance is expression-only).

---

## 4. Model equations

Emotions — fast/slow deviation from a static baseline, independent damped pulses, wheel coupling:

```text
fᵢ = lᵢ − logit(bᵢ) − sᵢ ;  λ_fast = ln2/(hᵢ·fastRatio), λ_slow = ln2/(hᵢ·slowRatio)
fᵢ ← relax(fᵢ,0,λ_fast,Δt) ;  sᵢ ← relax(sᵢ,0,λ_slow,Δt)
g(u) = tanh(k·u)/tanh(k) ;  Wᵢᵢ=1, Wᵢⱼ=coupling·cos(θᵢ−θⱼ) ;  Δlⱼ=gain·g(uᵢ)·Wᵢⱼ
```

Mood drift is a bounded read-out projection (never a changing logit baseline), state-dependent:

```text
awake:  drift ← clamp(drift − driftPerHour·driftFactor·Δt, driftFloor, 0)
asleep: drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)
both:   drift ← clamp(drift + moodRecovery·Σ g(uᵢ)·valenceᵢ, driftFloor, 0)
        intensityᵢ = sigmoid(lᵢ + driftGain·drift·valenceᵢ)
```

`driftFactor` scales the awake slope in each interval. Unscheduled time uses 0, because the absence of a schedule is not evidence of quiet rest.
Rest and zero-intensity waking activities use 1. Other activities reduce the slope as intensity increases. `driftFloor` (default −0.35, an engineering bound) keeps a minutes-scale lab slope from
extrapolating to an all-day −1 floor; only the bound is engineering, the linear form is the cited one.

Cron events use a 60-minute catch-up window: an agent first invoked at 07:30 still rolls its 07:00
event, once. The dedupe key is the cron target minute, not the hook clock.

`coreAffect` is the intensity-weighted circumplex centroid centered on the **baseline-weighted** anchor
mean, so a resting agent reads exactly `(0, 0)` — valence/arousal mean deviation from this persona's
neutral point. No extra V-shape term.

Sleepiness / friction:

```text
S ← relax(S, target, 1/τ, Δt) ;  sleepiness = clamp(S − amplitude·cos(2π(hour−peak)/24), floor, ceiling)
friction ← relax(friction,0,ln2/halfLife,Δt) ;  friction ← saturate(friction,dose,100,scale)
```

Positive `output`/`dose` pressure enters via `saturate`; masking is display-only. An awake activity
modulates tauWake on a config copy; only `kind=sleep` switches to the tauSleep law. Friction `dose` is
computed by the host from output counts; the core never sees text/voice/sticker/media units.

---

## 5. Persistence

A missing record starts at the template defaults. If a lookup fails, the plugin skips that
operation and retries on the next access, leaving the stored record untouched.

`AgentState` v4 lives at `agent:<agentId>` in the host's keyed store. Writes are cached, coalesced and
serialized per agent. `agent_end` waits up to 1.5 seconds. If the backend takes longer, the newest
pending snapshot waits behind that write while other agents continue independently. A run id and
its output costs enter the cache together. Deduplication across restarts depends on the write
succeeding. Records are normalized at load. Bridge runtime v4 stores phase (offset + decay anchor), repeat counts,
support availability and per-partner relations so all gates survive restarts.

## 6. Replay

Enable `plugins.entries.psyche-flow.config.traceEnabled`, reload the plugin and exchange a message before running these commands.

| Command | Action |
| --- | --- |
| `/psyche trace` | Inspect recent changes |
| `/psyche replay` | Recompute the trace |
| `/psyche trace export` | Export JSON for local use in the [viewer](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html) |
| `/psyche trace clear` | Clear the in-memory trace |

One frame corresponds to one transition accepted into the cache. Prompt construction, reports
and output settlement can each add a frame. Read-only views and duplicate run ids add none.
The recorder retains up to 64 frames or 8 MiB per agent, for the 16 most recently recorded agents.
Reloading the plugin clears all windows. Resetting the dynamic core or one of its subsystems
clears that agent's window. Settings and schedule edits appear through the next effective input.

The host splits elapsed time at activity boundaries and UTC offset changes in the effective timezone. The core integrates Process S and mood drift over those intervals in one step. The current slot controls immediate cues. Missed meals and light cues do not fire retroactively. A date-specific exception takes priority, then the earliest actual start wins. Removing every entry persists an empty schedule. The schedule at evaluation time applies to the elapsed gap. To bound work after long absences, only the last 28 days use the schedule. Earlier time uses ordinary wake rates. See [Borbély et al. on two-process regulation](https://pubmed.ncbi.nlm.nih.gov/26762182/). The lookback and activity factors are engineering choices.

The `psyche-flow/4.2/trace-4` format captures the resolved input after cron sampling, including
the clock, activity plan, output rates, stress switch and numeric model parameters. Replay runs
`advance()` from the oldest retained state, feeds each result into the next step and compares
effective events, state, runtime and read-out with an absolute numeric tolerance of 1e-10.
If the host changes state between transitions, e.g. pruning an expired cue, a marked checkpoint
starts a new segment. Replay never calls a model, re-rolls events or writes to the live agent.
A match checks computational consistency only. It cannot establish provenance or psychological validity.

The viewer's control keeps time, schedule and starting state fixed, omitting all explicit inputs
or a selected one. Differences are immediate model responses. They need not add up because gates,
coupling and saturation interact. In particular, a relationship cue can change a later response
through the support buffer even if its immediate effect on intensity is zero.

The trace contains no message bodies, raw run ids, partner labels, schedule text or cron descriptions.
Aliases are scoped to an agent's in-memory window. A first contact may include an explicit definition
to preserve the relationship model inferred before redaction. Local exports retain numerical traits,
relationship history, event types, output counts and timestamps. Only export on a trusted machine.

---

## 7. Appraisal and relationships

Appraisal uses the prior relationship to compute a response before updating closeness, reliability and strain for that partner. When a report includes both a relationship event and an appraisal, the appraisal replaces the default emotional response. Learned trust and the transient emotion of trust are separate values.

See [appraisal, regulation and repair](APPRAISAL.md) for input ranges, update equations, research sources and reproducible comparisons.

## 8. Slash commands

All commands require the agent to pass the whitelist check. `/psyche` is the registered slash command; its arguments select one of the subcommands below.

| Command | Alias | Writes live state | Requires `traceEnabled` | Purpose |
| --- | --- | --- | --- | --- |
| `/psyche` | `/psyche status` | No | No | Concise state summary: mood, energy, friction, schedule and relationships |
| `/psyche verbose` | — | No | No | Full state plus character counts for `lean`, `standard` and `max` on the current injection path |
| `/psyche mood` | — | No | No | Emotion intensities, sleepiness, friction and the decayed load when enabled |
| `/psyche schedule` | — | No | No | Today's effective schedule in the agent's timezone |
| `/psyche diagnostics` | — | No | No | Active injection path, recent prompt sizes, snapshot counters and host signals |
| `/psyche reset core` | `/psyche mood reset` | Yes | No | Reset emotions, sleep pressure and friction to template defaults with current agent overrides; keeps relationships and settings, and clears the trace window |
| `/psyche trace` | — | No | Yes | Most recent 8 frames, newest first, with input kinds, largest logit delta, `S` and friction |
| `/psyche trace export` | — | No | Yes | Verify the trace and write a JSON archive under the OpenClaw state directory for the viewer |
| `/psyche trace clear` | — | No | Yes | Clear the in-memory trace window; exported files are unchanged |
| `/psyche replay` | — | No | Yes | Recompute each frame from the retained input and compare with recorded results (tolerance 1e-10); live state unchanged |
| `/psyche help` | — | No | No | Print the command summary |

Tracing is off by default; enable `traceEnabled` and reload the plugin before using the four trace commands. A replay match checks computational consistency only, not provenance or psychological validity. See [replay and privacy](#6-replay).

[MIT license](../LICENSE)
