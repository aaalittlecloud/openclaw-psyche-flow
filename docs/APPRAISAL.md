# Appraisal, emotion regulation and relationship repair

[中文](APPRAISAL.zh-CN.md) · [Input contract](#input-contract) · [Research](#research-anchors-and-engineering-choices) · [Reproduction](#reproduction)

How an event affects a goal, who caused it and what the agent can do all influence its response. Mood and trust change at different rates.

[Compare trajectories](#trust-after-a-broken-commitment) · [Report an event](#input-contract) · [Evidence](#research-anchors-and-engineering-choices)

## Trust after a broken commitment

The same person breaks a commitment and later apologizes. Over the next five contacts, one trajectory records five kept commitments while the other has only routine contact. Contact times, personality, sleep, all other events and the appraisal of the final disagreement are identical. Open the [interactive charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html) and switch between the two 180-day scenarios to keep the current frame.

| Day | Event | Relationship trust, kept-commitment group | Relationship trust, routine-contact group |
| --- | --- | ---: | ---: |
| 27 | Shared activity ends | 0.711 | 0.711 |
| 30 | Broken commitment | 0.340 | 0.340 |
| 33 | Apology | 0.340 | 0.340 |
| 48 | Five distinct contacts completed | 0.707 | 0.340 |
| 51 | Actual restitution in both groups | 0.707 | 0.340 |
| 57 | Support and mutual disclosure in both groups | 0.725 | 0.379 |
| 180 | Same disagreement after long silence | 0.725 | 0.379 |

These are deterministic computations under a balanced personality. On day 180, the disagreement triggers threat gains of about 1.200 and 1.244, and final fear intensities of **0.1914 and 0.1935**. The long-term trust gap is large while the single-episode affect difference is tiny. Whether blind raters could tell the two generated dialogues apart still requires a behavioral experiment. The strain reduction on day 33 includes both time decay and the apology; do not attribute the entire three-day change to the apology.

## Regulation, personality and repair

1. Open the 24-hour demo and select the 14:00 frame for a balanced personality. Set regulation strength to 1 and switch between no regulation, cognitive reappraisal and attentional distraction on the same starting point. Anger candidates are 0.302, 0.215 and 0.198; after the core, final anger intensities are 0.186, 0.164 and 0.159. Changing strategy does not rewrite other frames.
2. Switch to the last frame of the 180-day demo. Reported control is 0.30 and certainty is 0.45. Switching personality gives effective perceived control of 0.256, 0.300 and 0.353 for reactive, balanced and resilient. On the day-30 breach, certainty is 1 and this adjustment disappears. Each personality still has distinct core baselines and sensitivities.
3. Both groups perform actual restitution on day 51; strain falls to 0.0165 and 0.0982 respectively. Restitution does not directly raise reliability. To separate time decay, remove that event in a same-frame comparison.

These numbers are computed from fixed inputs. Research observations are listed separately below.

## Input contract

Choose one reporting path per new event. The host never infers events, responsibility or personality from dialogue text.

- When goals and circumstances can be stated, use `psyche_report(kind=appraisal)`. Adding `partnerId` and `event` updates the relationship in the same call.
- When only the relational event is known, use `kind=relation, action=event`. Conflict, rejection and breach use conservative default appraisals, marked `eventPrior` in replay.
- On a relevant, negative appraisal, optionally include `strategy=distraction` or `strategy=reappraisal` with `strength` in 0..1 (default 0.5) if that strategy was actually used during the event. Omit both fields otherwise. Report the original situation without pre-adjusting for personality or strategy. Distraction cannot be reported after the fact.
- Independent affect changes can still use `kind=affect`. Reinterpreting an already-formed response uses `kind=regulation, strategy=reappraisal`. Appraising a new event and regulating an existing reaction are two processes.
- Do not report when nothing new happened. The model can still misreport, repeat a report or misjudge responsibility. Without independent fact-checking, two calls about the same event cannot be automatically merged.

```json
{
  "kind": "appraisal",
  "partnerId": "P01",
  "event": "breach",
  "goalImpact": -0.85,
  "relevance": 0.95,
  "certainty": 1,
  "control": 0.2,
  "agency": "other",
  "unexpectedness": 0.7
}
```

Remove `partnerId` and `event` for a non-social event. Optional `intensity` applies only to social events, in (0,1], default 1. Do not report real names, dialogue text or diagnostic labels.

| Field | Meaning | Range |
| --- | --- | --- |
| `goalImpact` | How far the event blocks or advances current goals | −1 to 1, required |
| `relevance` | Importance of the goal in this situation | 0 to 1, required |
| `certainty` | How settled the outcome is | 0 to 1, required |
| `control` | How much influence the agent perceives over the outcome | 0 to 1, required |
| `agency` | Perceived responsibility; keep `unknown` when unclear | self / other / circumstance / unknown, default `unknown` |
| `unexpectedness` | How surprising the event was, separate from certainty | 0 to 1, default 0 |

## Research anchors and engineering choices

The studies below examine humans. They support which variables to distinguish and the direction of some associations. All weights, timescales, thresholds and functional forms are **engineering assumptions**, not fitted to human or model-behavior samples. Effects from different laboratory settings cannot be added directly.

| Mechanism | Research anchor | Implementation and limits |
| --- | --- | --- |
| Appraisal | [Smith & Ellsworth, 1985](https://pubmed.ncbi.nlm.nih.gov/3886875/) distinguish certainty, responsibility and control. [Yeo & Ong, 2024](https://doi.org/10.1037/bul0000452) review appraisal–emotion associations | Six dimensions, allowing coexisting emotions. Correlation coefficients are not used as model gains. |
| Emotional differentiation | [Smith et al., 1993](https://pubmed.ncbi.nlm.nih.gov/8246115/) relate attribution and appraisal to discrete emotions. [Tong et al., 2009](https://pubmed.ncbi.nlm.nih.gov/20001125/) report nonlinear links | Simplified products form candidate pulses; core damping and wheel coupling still apply. No separate channels for guilt, shame or hope; self-blame is not hard-mapped to anger. |
| Closeness and responsiveness | [Laurenceau et al., 1998](https://pubmed.ncbi.nlm.nih.gov/9599440/) study self-disclosure, partner disclosure and perceived responsiveness | Disclosure, support and affection have diminishing gains. Closeness never rises with message length. |
| Trust damage and repair | [Schweitzer et al., 2006](https://doi.org/10.1016/j.obhdp.2006.05.005) study repeated trustworthy actions and deception. [A meta-analysis on apology and trust repair, 2017](https://journal.psych.ac.cn/xlkxjz/EN/10.3724/SP.J.1042.2017.01103) shows repair varies with the violation | Only a concrete broken commitment counts as negative reliability evidence. Treating apology as strain relief only is a conservative choice. Ability shortfall, deliberate deception and apology quality are not distinguished; no claim that apology never raises trust in human relationships. |
| Long silence | [Roberts & Dunbar, 18-month longitudinal study](https://www.psy.ox.ac.uk/publication/303578) find contact decline relates to affection differently by relationship type | Only closeness above the initial 0.25 decays. One shared timescale; no guesses about kinship, culture or lifestyle from labels. |
| Relational modulation | [Murray et al., 2000](https://pubmed.ncbi.nlm.nih.gov/10743875/) discuss perceived acceptance and security in close relationships | Prior reliability and strain modulate threat gain, support buffering and disclosure openness. An extrapolation from specific populations to a simulator. |

### How personality enters appraisal

[Gunthert et al.'s diary study](https://pubmed.ncbi.nlm.nih.gov/10573882/) find that higher neuroticism is associated with more negative primary and secondary appraisals of daily stressors. [Schneider et al.'s mathematical stress-task study](https://pubmed.ncbi.nlm.nih.gov/22281953/) (152 participants) relates neuroticism to higher threat appraisal and openness to lower threat appraisal.

Perceived control is used as a proxy for coping resources. Only when a goal is obstructed and relevance is greater than zero, the reported control `c₀`, certainty `q` and the agent's Big Five vector yield `c = c₀ + 4c₀(1−c₀)(1−q)(0.06 × openness − 0.12 × neuroticism)`. The offset is at most 0.18. Fully controllable, fully uncontrollable and certain outcomes keep the reported value. This proxy, its context weighting and coefficients are engineering choices. Attribution, partner reliability evidence and the original report are never changed, and personality is never inferred from wording.

### Basis for regulation strength

A [negative-picture experiment](https://pmc.ncbi.nlm.nih.gov/articles/PMC4590533/) (final analysis, 27 participants) reports mean negative-feeling ratings on a 1–9 scale. The two mild conditions are pooled.

| Stimulus | Watch | Distraction | Reappraisal |
| --- | ---: | ---: | ---: |
| Low intensity | 2.87 | 2.38 | 2.34 |
| High intensity | 5.84 | 4.16 | 4.45 |

`(watch mean − strategy mean) / (watch mean − 1)` gives reference proportions: about 0.27 for the pooled mild conditions, and 0.35 / 0.29 for high-intensity distraction / reappraisal. Engineering maps obstruction `w × max(−g, 0)` linearly from 0.25 to 0.85 and clamps outside, then multiplies by reported strength to obtain attenuation `a`. With no strategy `a` is zero. This maps experimental conditions onto goal obstruction and is not an individual fit. Final intensity also depends on damping, coupling and prior state, so these figures do not establish which strategy is better in the long run.

### Overlap between apology and restitution

[Witvliet et al., 2020](https://doi.org/10.3389/fpsyg.2020.00284) (61 participants, simulated transgression) examine independent and combined effects of apology and concrete restitution on anger. Both reduce anger, restitution alone has the stronger effect, and adding an apology produces no further significant reduction. Strain is used here as a partial proxy; the experiment does not identify this plugin's trust learning rates.

Each partner stores only the strain attributable to the latest rupture, the strongest relief already credited, and whether each response type was used. Time decay and kept commitments scale down the remaining attributable amount `B` proportionally. With credited proportion `r` and a new proportion `s`, only `B × max(0, s−r)/(1−r)` is released, and `r` becomes `max(r, s)`. Apology then restitution and the reverse order therefore give the same total effect, and an apology after a minor new disagreement cannot erase an older debt. Each action counts once; promising future restitution is not completed restitution.

## Reproducible calculation path

1. Advance every partner's state to the current time. Strain `R` has a 14-day half-life. After a 14-day contact grace period, closeness `C` above 0.25 decays with a 120-day half-life; below 0.25 it is held. A separate `evolvedAt` clock prevents repeated decay. **Time never changes relationship trust `T`.** Only explicitly reported relational events count as contact; switching partners, redefining a partner and ordinary conversation do not.
2. Using the partner's state *before* this event, compute threat gain. Non-social events use 1. Social events use `(1 + 0.8 × anxiety) × (1 + 0.3 × R + 0.3 × max(0, 0.5 − T))`. Personality modulation of baselines, gain and recovery stays in the core; the appraisal layer does not multiply personality again.
3. Let `w` be relevance × intensity, `g` goal impact, `q` certainty and `c` the trait-adjusted perceived control. Positive weight `P` is `w × max(g, 0)`; negative weight `N` is `w × max(−g, 0) × threatGain × (1−a)`. Candidates below are clamped to [0,1], then pass through repeat discount, support buffering, core damping, a three-pulse cap and wheel coupling. Candidate values differ from final intensities.

| Candidate | Magnitude |
| --- | --- |
| Joy / anticipation | 0.65 P q / 0.60 P (1−q) |
| Short-lived trust | 0.24 P q, only when agency is `other` |
| Fear / sadness | N (1−q) (0.75−0.4c) / N q (0.65−0.5c) |
| Anger | N q (0.23+0.42c), only when agency is `other` |
| Surprise | 0.45 w × unexpectedness |

4. Evidence weight `E` is `w × (0.35 + 0.65 q)` with an explicit appraisal, otherwise event intensity. For negative relational events, harm weight `H` is 0.25 E when agency is `self` or `circumstance`, else E. Openness `O` is `(1−R) × min(1, 0.5+T)`. Each partner stores its own T, R, C and repair record. Short-lived affect, functional support buffering and repeat-report discount are shared by the agent.

| Event | Relationship update |
| --- | --- |
| `conflict` / `rejection` | Strain increases by 0.25 H / 0.45 H of remaining room, closeness falls by 0.1 H of its current value. Trust is unchanged. |
| `breach` | Strain increases by 0.65 H of remaining room, closeness falls by 0.2 H of its current value, trust falls by 0.55 H of its current value. |
| `apology` | Acknowledges harm; relief proportion 0.35 E. Effective once per rupture. |
| `restitution` | Completed actual remedy for the latest harm; relief proportion 0.55 E. Effective once per rupture; takes the maximum with apology. |
| `followThrough` | Kept commitment; trust increases by 0.15 E of remaining room, strain falls by 0.3 E of its current value. Saying one will act does not count. |
| `support` | Trust increases by 0.06 E of remaining room, closeness by 0.04 O E of remaining room. Buffering strength uses pre-event C, O and E. |
| `disclosure` / `affection` | Closeness increases by 0.12 O E / 0.15 O E of remaining room. |
| `presence` | Counts as contact; no long-term trust reward. |

5. Relationship changes affect disclosure depth, support effectiveness and threat gain in later interactions. The model must always respect refusal and never solicit comfort, continued engagement, apology or disclosure to raise scores. These simulated variables must not be used to judge a real person's character, decide permissions or reduce help.

## Reproduction

The viewer verifies `trace-4` by recomputing each frame with `advance()`. Trust defaults to 0.5 and strain to 0 when absent; decay starts from the last recorded contact.

Run `npm run verify`. `test/regulation.test.mjs` checks the conversion from experimental means to attenuation coefficients, 9,999 perceived-control combinations and repair order. Other tests live in `test/appraisal.test.mjs`, covering 7,260 parameter combinations, 1,000 consecutive relational events, step-size-invariant decay and matching traces. Viewer sliders recompute only the current frame's appraisal without rewriting later history. To compare full subsequent trajectories, switch between the two 180-day scenarios.
