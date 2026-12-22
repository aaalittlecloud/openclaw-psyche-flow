# PsycheFlow — reference

Detailed configuration, evidence discipline and model equations. For install, tools and workflow see
the [main README](../README.md). [中文版](REFERENCE.zh-CN.md)

---

## 1. Configuration

### Long sessions and model requests

On OpenClaw 2026.12.17 set `allowPromptModification`, `allowConversationAccess` and `allowModelRequest` under `plugins.entries.psyche-flow.hooks`. The last permission lets the plugin read and modify the final request. Grant it only to trusted code. It is outside plugin `config` and tools cannot enable it. See the [OpenClaw hook reference](https://docs.openclaw.ai/plugins/hooks/prompt-and-session).

1. After admission, the prompt hook advances state once and contributes stable `<psyche-flow-rules>` to the host. Schedule and event text stays escaped inside the snapshot's `<data>` section.
2. Before an embedded turn request leaves, the plugin looks up the snapshot by agent, session and run ID. It inserts `<psyche-flow>` only in a system field containing the complete rules. User messages, tools and stored conversations are untouched. Retries and tool calls reuse the frozen snapshot. Tool changes appear at the next prompt build.
3. End of run and plugin disposal release snapshots. The cache holds up to 256 runs and entries become unusable after 30 minutes. Missing run IDs, unmatched rules, compaction, side questions and CLI runtimes skip dynamic injection. Start a fresh session when switching paths, changing tiers or upgrading. Previous history is preserved.

Local integration testing covers OpenAI-compatible Chat Completions. Shape tests also cover `instructions`, system messages in `input`, string or text-block `system` fields and `systemInstruction.parts`. Providers or hosts that omit, change or split the rules may receive no snapshot. Dynamic content can affect provider prefix cache hits.

Without `allowModelRequest` the legacy path still requires prompt modification and conversation access. On 2026.11.5 use `allowPromptInjection` and `allowConversationAccess`. The legacy path may accumulate updates on 2026.12.17.

### 1.1 Host fields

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

### 1.2 Scientific core fields

| Field | Default | Meaning |
| --- | --- | --- |
| `personality` | `moderate` | Basic persona id or a 5-dimension −1..1 object (full names or `O/C/E/A/N`). Re-derives baselines, affect dynamics and friction. |
| `dynamics.<emotion>.baseline` / `.halfLifeHours` | see below | Resting intensity in (0,1) / base half-life (scales both phases) |
| `affect.coupling` | `0.6` | Off-diagonal scale of the wheel kernel `cos(θᵢ−θⱼ)` |
| `affect.fastWeight` | `0.72` | Fraction of a pulse to the fast phase |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | Phase half-life multipliers. Each resulting duration has a 0.02 h floor. |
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

### 1.3 Personality

`personality` is a parameter preset, not extra state or a personality "type". One persona at a time;
a new value replaces the active one and only its resolved Big-Five vector reaches the core. Switching
does not touch current logits, slow phases, `S` or friction — existing state relaxes toward the new
baseline. Every string persona has exactly **one lowercase English id**; Chinese names, multi-word
spellings and display labels are not ids. The full closed list is exposed to the model through
the bundled `psyche-flow` skill, `psyche_config action=query` and validation errors.

- **Basic persona (18)** — six whole-vector presets below plus twelve adjective markers
  (`optimistic`, `calm`, `bold`, `gentle`, `curious`, `diligent`, `sociable`, `withdrawn`, `emotional`,
  `fiery`, `composed`, `adventurous`). Each adjective has one 🟢 lexical Big-Five factor (Goldberg 1990;
  Digman 1990), ≤2 🟡 weaker links, and 🔴 engineering magnitudes; unsupported dimensions are exactly 0.
- **Character persona (45)** — vectors frozen in code, computed offline from weighted adjective means
  (Σw·v / Σw) then gain-scaled (×2.5, clamped to ±1), or a custom
  `{ "name": "…", "O":…, "C":…, "E":…, "A":…, "N":… }`. Presets span Western and Chinese literary
  classics: `sherlock`, `hermione`, `hamlet`, `wukong`, `daiyu`, `spiderman`, `data`, `zelda`;
  红楼梦 `baoyu`/`baochai`/`xifeng`; 傲慢与偏见 `elizabeth`/`darcy`; 悲惨世界 `valjean`/`javert`;
  三国演义 `caocao`/`liubei`/`zhugeliang`/`guanyu`; 水浒传 `wusong`/`luzhishen`; 西游记
  `tangseng`/`bajie`; 金庸 `guojing`/`yangguo`; 阿Q/祥子/繁漪/觉慧 `aq`/`xiangzi`/`fanyi`/`juehui`;
  简爱/呼啸山庄 `jane`/`rochester`/`heathcliff`/`catherine`; 莎士比亚 `macbeth`/`othello`/`romeo`/`juliet`;
  堂吉诃德 `donquixote`/`sancho`; 罪与罚/安娜·卡列尼娜 `raskolnikov`/`anna`; 飘/了不起的盖茨比
  `scarlett`/`gatsby`; 1984/巴黎圣母院 `winston`/`quasimodo`.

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

All 63 vectors live in one hardcoded `PERSONAS` table in `src/persona.ts`; the 🟢/🟡/🔴 evidence grades
are written in comments, not encoded as runtime categories. `name` is a display label with no weight —
the plugin never infers a real person's Big Five from a name. Character weights and the full adjective
evidence table are documented in `src/persona.ts`.

Directional mapping: Extraversion raises pleasant baselines, Neuroticism raises unpleasant baselines and
slows recovery, Agreeableness mildly biases trust/anger. Sleep constants are species-typical and are
**not** reparameterized by personality.

---

## 2. Evidence discipline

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
| Repeat discount | `src/bridge/reports.ts` | none (I/O hygiene, not habituation) | ρ, 2 h window |
| Reappraisal (gate + late recovery) | `src/core/**`, `adapter.ts` | Gross 1998/2002; Ochsner 2002 | attenuation, recovery fraction |
| PRC + masking | `src/bridge/**` | Khalsa 2003; Aschoff 1960; Mrosovsky & Hattar 2003 | amplitude, cue weights |
| Discrete-time hazard | `src/events.ts` | Jenkins 2005; Cox 1972 | `probability`←h mapping |
| Habituation recovery / competing risks | `src/events.ts` | Thompson & Spencer 1966; Luce 1959 | τ, group hazard split |
| Activity-dependent homeostasis | `src/bridge/activity.ts` | Daan 1984; Tononi & Cirelli 2003; Vyazovskiy 2011 | tauWake multiplier; no second dose |
| Report bandwidth cap | `src/bridge/**` | none (pure I/O limit) | cap = 3 |
| Relations / attachment | `src/bridge/relation.ts` | Fiske 1992; Brennan et al. 1998; Bartholomew & Horowitz 1991 | label→model, 0..1 normalization |
| Disclosure / support / threat | `src/bridge/relation.ts` | Altman & Taylor 1973; Collins & Miller 1994; Cohen & Wills 1985; Eisenberger 2003 | increments, buffer ceiling |
| Expression / modality | `src/messages.ts`, `src/modality.ts` | Gross & John 2003; Butler 2003; Fitzsimons & Kay 2004; Coyle & Carmichael 2019; An 2018 | qualitative hints only; no coefficients |
| Age prior | `src/core/config.ts` | Carstensen 1993/2003; Reed et al. 2014; Mroczek 2001 | tiny bounded nudge on negative baselines / gain / recovery; 🟢 direction, 🔴 size |
| Allostatic stress load | `src/bridge/adapter.ts`, `src/bridge/facade.ts` | McEwen 1998/2007; Lupien et al. 2009 | bounded slow load (72 h half-life) → ≤20% negative baseline, ≤15% gain; 🟢 direction, 🔴 size |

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
text. This is a 🟢 directional design prior with 🔴 engineering magnitudes, not a claim about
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

### State and configuration names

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

```
fᵢ = lᵢ − logit(bᵢ) − sᵢ ;  λ_fast = ln2/(hᵢ·fastRatio), λ_slow = ln2/(hᵢ·slowRatio)
fᵢ ← relax(fᵢ,0,λ_fast,Δt) ;  sᵢ ← relax(sᵢ,0,λ_slow,Δt)
g(u) = tanh(k·u)/tanh(k) ;  Wᵢᵢ=1, Wᵢⱼ=coupling·cos(θᵢ−θⱼ) ;  Δlⱼ=gain·g(uᵢ)·Wᵢⱼ
```

Mood drift is a bounded read-out projection (never a changing logit baseline), state-dependent:

```
awake:  drift ← clamp(drift − driftPerHour·driftFactor·Δt, driftFloor, 0)
asleep: drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)
both:   drift ← clamp(drift + moodRecovery·Σ g(uᵢ)·valenceᵢ, driftFloor, 0)
        intensityᵢ = sigmoid(lᵢ + driftGain·drift·valenceᵢ)
```

`driftFactor` scales the awake slope in each interval. Unscheduled time uses 0.25.
Rest and zero-intensity waking activities use 1. Other activities reduce the slope as intensity increases. `driftFloor` (default −0.35 🔴) keeps a minutes-scale lab slope from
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

One frame corresponds to one transition accepted into the cache. Prompt construction, reports
and output settlement can each add a frame. Read-only views and duplicate run ids add none.
The recorder retains up to 64 frames or 8 MiB per agent, for the 16 most recently recorded agents.
Reloading the plugin clears all windows. Resetting the dynamic core or one of its subsystems
clears that agent's window. Settings and schedule edits appear through the next effective input.

The host splits elapsed time at activity boundaries and UTC offset changes in the effective timezone. The core integrates Process S and mood drift over those intervals in one step. The current slot controls immediate cues. Missed meals and light cues do not fire retroactively. A date-specific exception takes priority, then the earliest actual start wins. Removing every entry persists an empty schedule. A legacy empty snapshot still selects built-in defaults. The schedule at evaluation time applies to the elapsed gap. To bound work after long absences, only the last 28 days use the schedule. Earlier time uses ordinary wake rates. See [Borbély et al. on two-process regulation](https://pubmed.ncbi.nlm.nih.gov/26762182/). The lookback and activity factors are engineering choices.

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

The model reports goal impact (−1 to 1), relevance, outcome certainty and perceived control
(0 to 1). Optional responsibility defaults to unknown and unexpectedness to zero. The bridge
combines these dimensions into simultaneous candidates before the existing discount, support,
personality, coupling and cap stages. The directions draw on [Smith and Ellsworth](https://pubmed.ncbi.nlm.nih.gov/3886875/)
and [Yeo and Ong](https://doi.org/10.1037/bul0000452). A reported appraisal replaces a
relationship event's default affect pulse.

Per-partner learned trust starts at 0.5, separate from the transient trust emotion. Strain
starts at zero. A broken commitment (`breach`) reduces reliability. Disagreement alone does
not. An `apology` or completed `restitution` can ease strain. A kept commitment (`followThrough`) gradually
rebuilds trust. This distinction is an engineering choice informed by [trust repair experiments](https://doi.org/10.1016/j.obhdp.2006.05.005)
and [apology research](https://doi.org/10.3724/SP.J.1042.2017.01103).
Support, disclosure and affection grow closeness with diminishing returns, inspired by
[interpersonal responsiveness research](https://pubmed.ncbi.nlm.nih.gov/9599440/).
Strain halves in 14 days. After 14 days of inactivity, closeness above 0.25 halves its excess
every 120 days. Silence leaves learned trust unchanged. [Longitudinal findings](https://www.psy.ox.ac.uk/publication/303578)
suggest contact matters differently across relationship types. All timescales and weights
are simulation choices. See [equations and comparisons in Chinese](APPRAISAL.zh-CN.md).

### Timing and evidence

**Perceived control.** [Gunthert et al.](https://pubmed.ncbi.nlm.nih.gov/10573882/) studied
daily stress. In a [math stressor study with 152 participants](https://pubmed.ncbi.nlm.nih.gov/22281953/),
neuroticism was associated with higher threat and openness with lower threat. In the simulator,
the agent's trait vector shifts perceived control for relevant, obstructed goals only.
For reported control c and certainty q, the shift is
`4c(1−c)(1−q)(0.06 × openness − 0.12 × neuroticism)`. The proxy, weights and
uncertainty interaction are design assumptions. The shift is bounded by 0.18 and vanishes
at either endpoint or full certainty. The report, attribution and evidence about a partner
stay intact. The core still handles trait-dependent baselines and reactivity.

**During an event.** For a negative appraisal report, optionally send `strategy` and
`strength` (0–1, default 0.5) in the same tool call. The bridge stores these as
`regulation` on that one appraisal. [An experiment with 27 analyzed participants](https://pmc.ncbi.nlm.nih.gov/articles/PMC4590533/)
reported these mean negative experience ratings on a 1–9 scale.

| Picture intensity | Watch | Distraction | Reappraisal |
| --- | ---: | ---: | ---: |
| Low | 2.87 | 2.38 | 2.34 |
| High | 5.84 | 4.16 | 4.45 |

We use `(watch − strategy)/(watch − 1)` as a heuristic. Pooling the two similar low
contrasts gives 0.27. The high contrasts round to 0.35 for `distraction` and 0.29 for
`reappraisal`. Interpolate between obstruction 0.25 and 0.85, clamp outside that interval,
and multiply by strength. Obstruction is relevance × event intensity × magnitude of negative
goal impact. Reduce the loss term before clipping, leaving surprise, unrelated events and
relationship learning untouched. These are short-term rating contrasts mapped onto a simulation.
They do not predict the percent change in final mood or the long-term value of a strategy.
Later reappraisal uses the separate recovery path. Distraction cannot be applied retroactively.

**After harm.** [Witvliet et al.](https://doi.org/10.3389/fpsyg.2020.00284) found overlapping
effects of apology and restitution on anger in a crime imagery study. We track only the strain
added by the latest conflict, rejection or breach. The first apology and the first completed remedy
each qualify once. The stronger relief replaces the weaker, with maxima 0.35 and 0.55 times evidence.
Both time and follow-through reduce the remaining eligible amount along with total strain.
Prior strain remains outside this calculation. Neither response changes learned trust directly.
Promises alone do not qualify. Count each distinct action once.

The viewer supports trace revisions 2–4. Revision 4 includes elapsed numeric intervals without schedule text. Run `npm run verify` for numerical
checks including `test/regulation.test.mjs`. Agreement with the anchors checks implementation only.

---

MIT — see [LICENSE](../LICENSE).
