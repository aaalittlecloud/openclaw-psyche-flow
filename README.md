# PsycheFlow

[中文](README.zh-CN.md) · [Website](https://aaalittlecloud.github.io/openclaw-psyche-flow/) · [Replay](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html) · [Configuration](docs/REFERENCE.md)

**Help an AI companion move beyond stock replies.** PsycheFlow gives [OpenClaw](https://docs.openclaw.ai) agents a state that changes with time and interaction.

“I’m home” might start an ordinary chat. After a missed check-in, it might also mean someone kept a promise. The agent can report that event. On the next turn, the model uses the updated state alongside the conversation to choose its words.

- **Moods linger.** Eight emotions can coexist. Sleep and output load shape energy and pacing.
- **Relationships evolve separately.** An apology can ease tension. Following through helps rebuild trust.
- **Changes are reproducible.** Replay a trace or omit an event to see what it changed.

## Feature map

| What you want | How PsycheFlow handles it | What changes in practice |
| --- | --- | --- |
| Fewer stock replies | Appraisal dimensions drive eight coexisting emotions that decay against an individual baseline | Tone and pacing can follow the current event |
| Continuity of energy | Two-process sleep, routines and output load update energy together | Late, busy or long turns can invite shorter replies and more space |
| Relationships that remember | Each partner keeps separate events, commitments, apologies and follow-through | Trust rebuilds through repeated actions rather than one line |
| A lived-in rhythm | Schedules and timed events can be queried, edited, paused and replayed | Routines and internal cues have a visible source |
| Explainable changes | Every state transition can enter a verified trace | Replay, compare and locate the effect of one event |
| Admin control | The host controls scientific parameters, permissions, allowlists and diagnostic scope | The model only changes safe presentation and input settings |
| A model that knows the plugin | The bundled skill and read-only `psyche_help` explain tool roles and minimal examples | The model still has a discovery path when the skill is unavailable |

Personality presets are directional Big Five style priors. They do not provide persona prompts or character lines, and they do not assess real people. The complete basic and character list is in the [personality section of the configuration reference](docs/REFERENCE.md#16-personality).

The plugin never initiates messages or builds a chat archive. Its simulated state describes the agent and cannot assess a person’s psychology.

Voice and sticker output are host capabilities, disabled by default. When enabled, PsycheFlow gives qualitative suggestions for tone-sensitive or informal replies, while the host still needs to expose the actual send actions. Schedule entries use exactly one canonical `kind`: `sleep`, `rest`, `work`, `exercise`, `meal`, `social`, `light` or `screen`. `sleepChatGuard` is an optional prompt switch that replaces the entire prompt context during an explicit `sleep` slot with one detailed sentence. That sentence defers ordinary casual chat, greetings, small talk and optional follow-ups, while keeping urgent, safety-related, time-sensitive and explicitly requested tasks available.

If the bundled skill is unavailable, the read-only `psyche_help` tool explains tool roles, minimal examples and hard boundaries. Scientific dynamics, sleep constants, friction constants and memory budgets remain host-admin settings.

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

## Slash commands

| Command | Purpose |
| --- | --- |
| `/psyche` (`/psyche status`) | Concise state summary |
| `/psyche verbose` | Full read-only state and prompt-tier preview |
| `/psyche mood` | Emotion intensities, sleepiness and friction |
| `/psyche schedule` | Today's schedule |
| `/psyche diagnostics` | Read-only injection path, request snapshot counts and host signals |
| `/psyche reset core` (`/psyche mood reset`) | Reset the dynamic core while keeping relationships and settings |
| `/psyche trace` | Recent state transitions (last 8 frames) |
| `/psyche trace export` | Export verified JSON for the local viewer |
| `/psyche trace clear` | Clear the in-memory trace |
| `/psyche replay` | Recompute the trace without changing live state |
| `/psyche help` | List commands |

Tracing is off by default. Exports include timestamps, personality settings and relationship changes. Keep them private. See [replay and privacy](docs/REFERENCE.md#6-replay).

## Further reading

[Reporting events and repairing trust](docs/APPRAISAL.md) · [Verification and blinded studies](docs/EXPERIMENTS.md)

The blinded studies have yet to establish an overall quality improvement.

## Acknowledgments

Thanks to **GPT-6.3 Astra** and **DeepSeek V4 Pro** for their help developing PsycheFlow.

[MIT license](LICENSE) · [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)
