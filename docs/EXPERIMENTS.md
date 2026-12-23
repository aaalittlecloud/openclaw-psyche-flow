# Verification and experiments

[中文](EXPERIMENTS.zh-CN.md) · [Usage](../README.md) · [Experiment charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html#research)

**What the checks show**　Host tests count injected snapshots. Blinded comparisons measure preferences. The evidence is still insufficient to claim more natural conversation.

## Run the checks

Install the locked dependencies with `npm ci` in a source checkout. These checks require no model API key.

| Command | Coverage |
| --- | --- |
| `npm run verify` | Build the plugin and demo, check types and run unit tests |
| `node scripts/register-smoke.mjs` | Verify hook, tool and command registration with a mock host |
| `npm run test:host` | Load the packed plugin in local OpenClaw and inspect three requests in the same session |

### State snapshots in a long conversation

The test uses embedded OpenClaw 2026.12.17 in [split mode](REFERENCE.md#1-configuration) and a loopback endpoint accepting OpenAI-compatible Chat Completions. Changing the time zone makes each snapshot identifiable. Marked user turns verify that the conversation history grows.

| Turn | Visible user turns | Snapshot time zone | Rule blocks | System snapshots | Snapshots elsewhere |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | UTC | 1 | 1 | 0 |
| 2 | 2 | Asia/Shanghai | 1 | 1 | 0 |
| 3 | 3 | Europe/Paris | 1 | 1 | 0 |

The script extracts the `npm pack` archive with `tar` and writes a separate configuration and `block-counts.json` under `reports/local-host-*/`. Coverage is limited to the embedded runtime. The installation command, gateway and remote providers are outside this test.

## Independent prompt comparison

[Results on 25 fresh scenarios](../experiments/2026-12-23-injection/README.md) used matched states, real model replies and blinded judgments in both orders. Net preference for the revised prompt was +0.095 (scenario bootstrap 95% interval [−0.045, +0.230], two-sided p = 0.219). Mean input fell by 7.6%. The comparison does not establish improved reply quality. The additional candidate missed the adoption criteria. Run `npm run experiment:injection` offline.

## Prompt fidelity

`npm run experiment:fidelity` compares archived prompts with current renders for 264 requests from the dialogue study below. It feeds back the same recorded replies, scripted inputs and events. Each snapshot counts separately, including repeated turns within a conversation.

| Tier | Requests | Named emotion deviations, archived → current | Overall shift labeled near baseline | Mean characters |
| --- | ---: | ---: | ---: | ---: |
| lean | 132 | 160 → 160 of 192 | 58 → 0 | 955.2 → 880.5 |
| standard | 132 | 160 → 192 of 192 | 58 → 0 | 1340.7 → 1194.4 |

Each individual deviation needs an absolute difference of at least 0.04 from the personal baseline. Overall shift uses the same cutoff on either centered valence or activation. Each tier had 50 snapshots with at least one eligible below-baseline emotion. The new wording marked at least one decrease relative to baseline in all 50. Character counts include rules, separator and snapshot. This offline check measures text coverage only. It cannot establish response preference or token costs.

## Blinded three-turn dialogues

[Results and reproduction in Chinese](../experiments/2026-12-23-dialogue/README.md) · [Prespecified protocol](../experiments/2026-12-23-dialogue/PROTOCOL.md)

On 2026-12-23, DeepSeek Flash and V4 Pro generated and judged dialogues for 22 fictional scenarios. The study collected 348 replies and 288 blinded judgments. Each judge saw both orders in separate calls. Human ratings are kept separate.

Across 14 held-out scenarios, mean net preference for `lean` over `standard` was +0.027 on a −1 to +1 scale (scenario bootstrap 95% interval [−0.080, +0.143], two-sided p = 0.781). The direction differed by generation model. The default remains `standard`. The interval for `lean` versus no injection also crossed zero. The study did not directly compare the default against no injection.

In these short dialogues, `lean` used 86.4 fewer input tokens per turn on average. Run `npm run experiment:dialogue` to reproduce the analysis offline. Results are specific to the scripted inputs and two models from one provider.

## Model behavior study

**How does a broken commitment affect the model's forecast of follow-through?** On 2026-12-22 UTC, PsycheFlow 4.2.0 collected 640 valid generations via the official DeepSeek API using `deepseek-flash` with thinking disabled. Each request included the current state block and bypassed OpenClaw's gateway and session storage.

The main study spans 8 fictional projects, 180 simulated days and 512 generations. Both branches of each project share eight turns of history. After an apology, one branch records five kept commitments and the other only ordinary contact. A further 128 generations test a different event order. Both studies use a 23:00–07:00 sleep schedule.

### Results

Mean absolute error measures how closely each method approximates the model's forecast. Lower values indicate a closer fit. All errors are in percentage points.

| Data | Scored forecasts | Method and error | Comparison and error |
| --- | ---: | --- | --- |
| Held-out projects | 51 | Refitted rates 7.46 | Constant 80% forecast 6.16 |
| Transfer study | 112 | Rescaled readout 9.67 | Refitted rates 9.74 |

Refitting performed worse than the constant baseline on the main holdout. In the transfer study, rescaling overshot by 18.02 points on average at ten breaches. The plugin retains the default relationship parameters.

Learned trust is a simulation variable. The forecast comes from the model's answer. The study did not observe real-world follow-through rates. With one sample per cell and no control group without an apology, results apply only to this model, script and sampling setup. They cannot establish human psychological validity or subjective experience.

### Offline reproduction

- `npm run experiment` generates `reports/trust.json` from the recorded observations.
- `npm run experiment:score --silent` recomputes the errors.

[Protocol](../experiments/2026-12-22-trust/README.md) · [Per-project results in Chinese](../experiments/2026-12-22-trust/RESULTS.zh-CN.md) · [Transfer study](../experiments/2026-12-22-trust/TRANSFER.md)

The scripts and observations are available in the source repository. Raw request logs stay local. Live sampling with `--live` incurs API charges.
