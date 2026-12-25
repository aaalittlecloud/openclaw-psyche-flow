# PsycheFlow

[English](README.md) · [主页](https://aaalittlecloud.github.io/openclaw-psyche-flow/zh.html) · [状态回放](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-zh.html) · [配置参考](docs/REFERENCE.zh-CN.md)

**让 AI 陪伴少一点套话。** PsycheFlow 为 [OpenClaw](https://docs.openclaw.ai) 智能体维护随时间和互动变化的状态。

同一句「我到家了」，平常是闲聊的开始，失约后也可能是一次兑现承诺。智能体可以把这次履约记录为关系事件。下一轮，模型会收到更新后的状态，再结合聊天前情组织回应。

- **情绪有延续。** 八种情绪可以并存，睡眠和输出负荷影响精力与表达节奏。
- **关系分开记录。** 道歉能缓和紧张，后续行动为恢复信任提供依据。
- **变化可以复核。** 用同一份轨迹重算状态，也可以省略一个事件做对照。

插件不主动发消息，不建立聊天文本库。模拟状态只描述智能体，不能用来判断真人心理。

如果宿主没有加载 bundled skill，可以调用只读的 `psyche_help` 获取工具职责、最小示例和边界。科学动力学、睡眠常数、摩擦常数和记忆预算仍由宿主管理员设置。

## 快速开始

以下示例使用 OpenClaw 2026.12.17 嵌入模式和 Node.js `>=24.16.0 <25 || >=26.1.0`。它只允许智能体 `main`，并授权插件访问会话、修改提示词和最终模型请求。请按需替换智能体 ID，确认信任插件后再授权。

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

确认 `plugin.status` 为 `loaded`，`typedHooks` 包含 `before_prompt_build`、`before_model_request` 和 `agent_end`。新建会话，发送一条消息，再用 `/psyche` 查看状态。

**长会话建议使用分离模式。** 固定规则进入系统提示，动态快照只在请求发送前加入。未授予 `allowModelRequest` 时，插件将规则与状态一起交给宿主，宿主可能在历史中保留多份状态。切换模式不会清理已有会话。[权限与兼容范围](docs/REFERENCE.zh-CN.md#1-配置)

## 斜杠命令

| 命令 | 用途 |
| --- | --- |
| `/psyche`（`/psyche status`） | 查看状态摘要 |
| `/psyche verbose` | 查看完整只读状态与提示词档位预览 |
| `/psyche mood` | 查看情绪强度、困倦与烦躁 |
| `/psyche schedule` | 查看今日日程 |
| `/psyche diagnostics` | 查看注入模式、请求快照计数与宿主信号（只读） |
| `/psyche reset core`（`/psyche mood reset`） | 重置动态核心，保留关系与配置 |
| `/psyche trace` | 查看最近的状态变化（最后 8 帧） |
| `/psyche trace export` | 导出校验通过的 JSON，供本地回放页使用 |
| `/psyche trace clear` | 清空内存中的轨迹 |
| `/psyche replay` | 复算轨迹，不改动实时状态 |
| `/psyche help` | 查看命令列表 |

追踪默认关闭。导出的轨迹包含时间、人格和关系变化，请妥善保管。详见[回放与隐私](docs/REFERENCE.zh-CN.md#6-回放)。

## 深入了解

[事件上报与关系修复](docs/APPRAISAL.zh-CN.md) · [验证与盲评](docs/EXPERIMENTS.zh-CN.md)

现有盲评尚未证明整体回复质量提高。

## 致谢

感谢 **GPT-6.3 Astra** 和 **DeepSeek V4 Pro** 在开发过程中提供的帮助。

[MIT 许可](LICENSE) · [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)
