# Verification and Experiment Report

[中文](EXPERIMENTS.zh-CN.md) · [Usage](../README.md) · [Experiment charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html#research)

## Abstract

This report documents two independent lines of evidence: deterministic host-level checks of prompt injection, and offline model-behavior studies of reply preference and relationship forecasting. The host checks establish that, in split mode, exactly one state snapshot is attached to each model request and no additional copy is retained elsewhere in the conversation. The model studies do not establish an overall improvement in conversational naturalness; the plugin retains its original engineering parameters.

## 1. Verification checks

### 1.1 Execution

Install the locked dependencies from a source checkout with `npm ci`. No model API key is required for the checks below.

| Command | Scope |
| --- | --- |
| `npm run verify` | Build the plugin and site, check TypeScript types, and run unit tests |
| `node scripts/register-smoke.mjs` | Verify hook, tool and command registration against a mock host |
| `npm run test:host` | Load the packed plugin in local OpenClaw and inspect three consecutive requests in one session |

### 1.2 Snapshot containment in a long conversation

The host test uses embedded OpenClaw 2026.12.17 in [split mode](REFERENCE.md#1-configuration) with a loopback endpoint accepting OpenAI-compatible Chat Completions. Switching the configured time zone on each turn makes each snapshot identifiable. Marked user turns confirm that the conversation history grows normally.

| Turn | Visible user turns | Snapshot time zone | Rule blocks | Snapshots in system | Snapshots elsewhere |
| --- | ---: | --- | ---: | ---: | ---: |
| 1 | 1 | UTC | 1 | 1 | 0 |
| 2 | 2 | Asia/Shanghai | 1 | 1 | 0 |
| 3 | 3 | Europe/Paris | 1 | 1 | 0 |

The script unpacks the `npm pack` archive with `tar` and writes an isolated configuration together with `block-counts.json` under `reports/local-host-*/`.

**Scope limitation.** Coverage is restricted to the embedded runtime. The installation command, gateway deployment and remote providers are not evaluated.

## 2. Model behavior evidence

The figures below are aggregate results from previously executed studies. Blinded comparisons present anonymized A/B reply pairs with version labels hidden. The plugin collects no ratings, and the published charts contain only aggregate values.

### 2.1 Reply preference

Across 25 scenarios, the revised prompt obtained a net preference of +0.095 (scenario bootstrap 95% interval [−0.045, +0.230]). Because the interval includes zero, the result does not establish a reduction in stock replies.

### 2.2 Relationship forecasting

On held-out data, fitted parameters yielded a mean absolute error of 7.46 percentage points, compared with 6.16 percentage points for a constant baseline. As the fitted model did not outperform the constant baseline, the original engineering defaults remain in use.

## 3. Evidence boundaries

- The checks in Section 1 verify internal consistency and request-level containment only; they do not establish external validity.
- The studies in Section 2 apply to the scripted scenarios, prompt variants and model versions used at collection time.
- No claim is made regarding subjective experience, real-world attachment or human psychological validity.

## 4. Archive and reproduction

The [study archive and reproduction scripts](https://github.com/aaalittlecloud/openclaw-psyche-flow/tree/f478fca9099859faf1d4c0744465eca327e69961/experiments) and [full methods](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/f478fca9099859faf1d4c0744465eca327e69961/docs/EXPERIMENTS.md) are pinned to revision `f478fca`. Reproduce from that revision and consult each study's README for protocol details.
