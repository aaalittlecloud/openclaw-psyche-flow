# Experiment record and reproduction

This is the source-tree experiment summary and recording standard. It states what model-behavior observations can and cannot support. Full scripts, round-by-round observations and raw request logs live only in `experiments/2026-12-22-trust/` and local `reports/`; they are not shipped in the npm package.

## 1. Current study: trust after a broken commitment

- Date: 2026-12-22 UTC; plugin 4.0.0; DeepSeek official API, `deepseek-flash`, non-thinking mode.
- Design: 8 fictional projects, fixed partner and scripted events. After the apology, each history forks into five follow-through events or ordinary contact only; 180 simulated days. Main study: 512 valid generations; held-out extension: 128.
- Measures: the model's forecast of next follow-through, plus check decisions, inclusive "we" rate and reply code-point length.
- Result: standard injection did not stably change the preregistered behavior measures. Fitted learning rates beat the original parameters on training projects but still lost to a constant baseline. Rescaling only the model's reported forecast gave the lowest held-out error, yet clearly overpredicted after repeated breaches.
- Conclusion: **do not change plugin defaults**. There was no deception manipulation, no no-apology control, and one sample per cell. Results describe output differences under this model, settings and script only.

From a source checkout, `npm run experiment` generates a local `reports/trust.html`; `npm run experiment:score --silent` recomputes the errors. Only `--live` calls the paid API. Use a fresh checkout for an independent replication; model sampling is not word-for-word reproducible.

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
