# PsycheFlow

[中文](README.zh-CN.md) · [Website](https://aaalittlecloud.github.io/openclaw-psyche-flow/en.html) · [Interactive demo](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html) · [Configuration](docs/REFERENCE.md) · [Experiment charts](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html#research)

PsycheFlow simulates emotion, energy and relationships for [OpenClaw](https://docs.openclaw.ai) agents. Time and interactions shape how an agent responds. The plugin guides tone and pacing without sending messages or cutting replies short.

For example, a broken commitment can reduce trust and raise tension. An apology may ease that tension. Keeping later commitments gives the agent evidence to rebuild trust. Compare the effects of follow-through and ordinary contact in the [two 180-day simulations](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html).

## Quick start

This example uses embedded OpenClaw 2026.12.17 and Node.js `>=24.16.0 <25 || >=26.1.0`. It limits access to the agent `main` and grants the plugin permission to read conversations and modify prompts and outgoing model requests. Substitute your agent ID and grant these permissions only to code you trust.

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
openclaw config set plugins.entries.psyche-flow.config.allSessions false
openclaw config set plugins.entries.psyche-flow.config.trustHostSender false
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowModelRequest true
openclaw plugins inspect psyche-flow --runtime --json
```

Check that `plugin.status` is `loaded` and `typedHooks` includes `before_prompt_build`, `before_model_request` and `agent_end`. Start a fresh session, send a message and run `/psyche` to see the agent's state.

**Use split mode for long conversations.** The host keeps fixed rules in the system prompt. PsycheFlow adds the current snapshot just before sending each request. Without `allowModelRequest`, the plugin gives both sections to the host, which may retain multiple snapshots in history. Switching modes leaves existing sessions intact. [Permissions and compatibility](docs/REFERENCE.md#1-configuration)

## Everyday use

| Command | Purpose |
| --- | --- |
| `/psyche` · `/psyche verbose` | View a summary or the full state |
| `/psyche mood` · `/psyche schedule` | Check emotion intensities, sleepiness and today's routine |
| `/psyche diagnostics` | Check the injection path, request snapshot counts and host signals |
| `/psyche reset core` | Reset the dynamic core while keeping relationships and settings |
| `/psyche help` | List commands |

The default routine includes sleep from 23:00 to 06:00 and three meals. The next interaction accounts for elapsed sleep even after a silent night. The agent manages its routine with `psyche_schedule`, timed events with `psyche_event` and permitted settings with `psyche_config`. To reset one part of the state, give `psyche_state_reset` an explicit scope.

### Report an interaction

The agent uses `psyche_report` to record events as they happen. This example combines a disagreement and its appraisal in one report, updating emotion and the relationship together. Report each event once.

```json
{
  "kind": "appraisal",
  "partnerId": "P01",
  "event": "conflict",
  "goalImpact": -0.6,
  "relevance": 0.7,
  "certainty": 0.45,
  "control": 0.3,
  "agency": "unknown"
}
```

Eight emotions can coexist. Sleepiness affects pacing and friction reflects output effort. Personality shapes appraisal and recovery. Each partner has a separate relationship history. See [appraisal and relationship repair](docs/APPRAISAL.md).

## Data and replay

PsycheFlow stores state per agent. It counts characters, stickers and media in the current assistant turn to estimate effort. Emotion and stress updates use structured signals. The plugin keeps no conversation text archive.

Tracing is off by default. After an administrator enables `plugins.entries.psyche-flow.config.traceEnabled` and reloads the plugin, use `/psyche trace` to inspect recent transitions and `/psyche replay` to recompute the retained sequence. Use `/psyche trace export` to save JSON and `/psyche trace clear` to clear the in-memory record.

Treat exports as private. They include timestamps, personality parameters and relationship changes. The [interactive demo](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-en.html) processes imported files in your browser. [Replay and privacy](docs/REFERENCE.md#6-replay)

## Verify from source

```bash
npm ci
npm run verify
node scripts/register-smoke.mjs
npm run test:host
```

`test:host` checks three turns with `tar`, local OpenClaw and a mock model endpoint. No API key is required. Open `dist/site/en.html` offline after building. To install from source, run `npm pack` and use the generated filename in `openclaw plugins install npm-pack:./openclaw-psyche-flow-4.2.0.tgz --force --accept-capabilities`.

In a [blinded dialogue study](https://github.com/aaalittlecloud/openclaw-psyche-flow/tree/main/experiments/2026-12-23-dialogue), the two generation models showed different preference directions. The default remains `standard`. Use `/psyche verbose` to compare prompt lengths across tiers for the current state.

In a [study of 640 model generations](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/main/docs/EXPERIMENTS.md), refitted learning rates had higher error on held-out projects than a constant baseline. The relationship parameters are engineering choices. The simulation guides agent expression and cannot assess human psychology.

## Acknowledgments

Thanks to **GPT-6.3 Astra** and **DeepSeek V4 Pro** for their help developing PsycheFlow.

[MIT license](LICENSE) · [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)
