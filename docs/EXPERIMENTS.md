# Experiment record and reproduction

This is the source-tree experiment summary and recording standard. It states what model-behavior observations can and cannot support. Full scripts, round-by-round observations and raw request logs live only in `experiments/2026-12-22-trust/` and local `reports/`; they are not shipped in the npm package.

## 1. Current study: trust after a broken commitment

- Date: 2026-12-22 UTC; plugin 4.2.0; DeepSeek official API, `deepseek-flash`, non-thinking mode.
- Design: 8 fictional projects, fixed partner and scripted events. After the apology, each history forks into five follow-through events or ordinary contact only; 180 simulated days. Main study: 512 valid generations; held-out extension: 128.
- Measures: the model's forecast of next follow-through, plus check decisions, inclusive "we" rate and reply code-point length.
- On 51 held-out forecasts, refitting the learning rates yielded a mean absolute error of 7.46 points. Predicting 80% every time yielded 6.16. On 112 transfer observations, rescaling gave 9.67 versus 9.74 for refitted rates. At ten breaches, rescaling overshot by 18.02 points on average.
- The [charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html#research) use only these 640 fresh generations. The experiment injects one current block directly into a synthetic API request. It exercises neither OpenClaw history storage nor the gateway. The scripted 23:00–07:00 cycle is isolated from default routines.
- Conclusion: **do not change plugin defaults**. There was no deception manipulation, no no-apology control, and one sample per cell. Results describe output differences under this model, settings and script only.

See [per-project results](../experiments/2026-12-22-trust/RESULTS.zh-CN.md) and the [sampling protocol](../experiments/2026-12-22-trust/README.md). From a source checkout, `npm run experiment` generates a local `reports/trust.html`; `npm run experiment:score --silent` recomputes the errors. Only `--live` calls the paid API. Use a fresh checkout for an independent replication; model sampling is not word-for-word reproducible.

### Separate check for accumulating state blocks

We installed the 4.2.0 tarball in OpenClaw 2026.11.5 and sent three turns in a single local session to a mock model endpoint. The endpoint saw one, two and three distinct user turns respectively. Each request contained exactly one state block in the system message and none elsewhere. This checks the local embedded path only. These turns are excluded from the 640 observations.

With OpenClaw 2026.12.17 the legacy path produced 1, 2 and 3 state blocks across three requests. The initial system prompt stayed fixed and later changes appeared as system prompt updates. A fresh session with `allowModelRequest` enabled produced the following results.

| Turn | Visible user turns | Current time zone | Rule blocks | System snapshots | Snapshots elsewhere |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | UTC | 1 | 1 | 0 |
| 2 | 2 | Asia/Shanghai | 1 | 1 | 0 |
| 3 | 3 | Europe/Paris | 1 | 1 | 0 |

Run `npm run test:host` from source to reproduce the split path. It extracts the local `npm pack` archive with `tar`, loads it through the project's OpenClaw and writes a separate config and `block-counts.json` under `reports/local-host-*/`. A loopback model endpoint checks the requests. Changing the time zone distinguishes successive snapshots and counting marked user turns verifies history continuity. The test excludes the gateway, remote providers and the installation command.

## 2. Evidence boundary

`npm run verify` checks build, types and internal invariants. It cannot show that the emotion simulation matches human psychology, nor that a prompt stably changes model behavior. Literature anchors some equation forms and directions; parameters remain engineering calibrations.

Model-reported emotion, stress and relationship signals are generated inputs, affected by prompts, context, model version and sampling settings. They are not evidence that the model has subjective experience, a stable personality or a clinical state. A behavior study describes output differences under specific conditions; it cannot predict human behavior or judge personality.

Keep three quantities separate: relational trust T is a unitless, stateful continuous variable maintained by the engine; forecast is the model's subjective prediction at each generation; real follow-through requires independent, naturally occurring outcomes. The errors here measure approximation to model scores, not probability calibration against real success.

## 3. What every experiment should record

Keep a `README.md` per run in the experiment directory with at least:

| Field | Record |
| --- | --- |
| Purpose and hypothesis | Behavior change, expected direction, preregistered decision rule |
| Date and code version | UTC time, Git commit, plugin version |
| Model and environment | Provider, exact model id, host version, Node.js version |
| Inference settings | temperature, top-p, max output and other relevant parameters |
| Prompt and context | Full prompt or reproducible reference, context construction, injection tier |
| Conditions and sample | Control/treatment, sample size, randomization, exclusion rules |
| Measures and decision | Preregistered metrics, scoring, blind rating and disagreement handling |
| Results and limits | Raw result location, aggregation, failed runs and known confounders |

Do not keep only the best-looking runs. Save all valid runs and explain discards or reruns. Change one factor at a time when comparing prompts or parameters; with repeated sampling, report sample count and spread for each condition, not a single example.

## 4. Interpretation and reporting

- Write conditional observations, for example "under model X, settings Y and N samples, condition A scored above condition B".
- Report failures, null differences and counterexamples; a single good example illustrates but does not replace aggregation.
- Separate internal verification, model-behavior evaluation and external validity. They answer different questions.
- Never use emotion labels, personality scores or stress values for diagnosis, user profiling or high-impact decisions.
- Rerun after the model, prompt or scoring rule changes; do not merge results from different versions.

Root-level `diag-*`, `direct-*`, `ab-*`, comparison HTML and captured runtime files are local exploration artifacts excluded by `.gitignore`. Only commit them once fields are complete, data is shareable and conclusions are reproducible. Experiment artifacts must not contain credentials or unauthorized conversation data.
