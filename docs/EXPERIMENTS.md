# Verification and experiments

[中文](EXPERIMENTS.zh-CN.md) · [Usage](../README.md) · [Experiment charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html#research)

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

## Interpreting the evidence

- **Reply preferences**　Across 25 scenarios, the revised prompt had a net preference of +0.095 with a 95% interval of [−0.045, +0.230]. This does not establish a reduction in stock replies.
- **Relationship simulation**　On held-out data, fitted parameters had a mean absolute error of 7.46 percentage points versus 6.16 for a constant baseline. The original engineering defaults remain in use.

Blinded comparisons hide version labels while reviewers choose between A and B. The plugin collects no ratings. The charts use only published aggregate values.

[Study archive and reproduction scripts](https://github.com/aaalittlecloud/openclaw-psyche-flow/tree/f478fca9099859faf1d4c0744465eca327e69961/experiments) and [full methods](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/f478fca9099859faf1d4c0744465eca327e69961/docs/EXPERIMENTS.md) are pinned to `f478fca`. Use that revision and each study’s README for reproduction.
