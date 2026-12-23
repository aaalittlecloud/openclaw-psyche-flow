# PsycheFlow

[English](README.md) · [产品主页](https://aaalittlecloud.github.io/openclaw-psyche-flow/) · [交互演示](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html) · [配置参考](docs/REFERENCE.zh-CN.md) · [实验图表](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html#research)

PsycheFlow 为 [OpenClaw](https://docs.openclaw.ai) 智能体模拟情绪、精力和关系变化。状态随时间和互动演化，影响回复的语气与节奏。插件不会主动发消息或截断回复。

例如，一次失约可能降低信任并增加紧张感。道歉可以缓和紧张，之后的实际履约才为恢复信任提供证据。在[两个 180 天的模拟场景](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html)里，可以对照失约后的持续履约与普通接触。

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

## 日常使用

| 命令 | 用途 |
| --- | --- |
| `/psyche` · `/psyche verbose` | 查看摘要或完整状态 |
| `/psyche mood` · `/psyche schedule` | 查看情绪强度、困倦和今日日程 |
| `/psyche diagnostics` | 检查注入模式、请求快照计数与宿主信号 |
| `/psyche reset core` | 重置动态核心，保留关系与配置 |
| `/psyche help` | 查看命令列表 |

默认日程包含 23:00 至次日 06:00 的睡眠和三餐。即使整夜没有消息，下次交互也会计入经过的睡眠时段。智能体通过 `psyche_schedule` 管理日程，通过 `psyche_event` 管理定时事件，通过 `psyche_config` 查询或修改允许的设置。需要重置某一部分时，使用 `psyche_state_reset` 并明确指定范围。

### 记录一次互动

智能体通过 `psyche_report` 上报实际发生的事件。下面的示例把一次分歧和对它的评价放在同一条记录里，情绪与关系一起更新。同一件事只报一次。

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

八种情绪可以同时存在。困倦影响回复节奏，烦躁反映输出负荷。人格影响事件评价和恢复过程，关系则按对象分别维护。详见[认知评价与关系修复](docs/APPRAISAL.zh-CN.md)。

## 数据与回放

插件按智能体保存状态。它统计本轮助手输出的长度、贴纸和媒体数量，用于计算负荷。情绪和压力来自结构化信号，插件不建立对话文本库。

追踪默认关闭。管理员启用 `plugins.entries.psyche-flow.config.traceEnabled` 并重新加载后，可用 `/psyche trace` 查看最近的推进，用 `/psyche replay` 重算保留的轨迹。`/psyche trace export` 导出 JSON，`/psyche trace clear` 清空内存记录。

导出文件包含时间、人格参数和关系变化，请妥善保管。[交互演示](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab.html)在浏览器内处理导入文件。[回放与隐私](docs/REFERENCE.zh-CN.md#6-回放)

## 从源码验证

```bash
npm ci
npm run verify
node scripts/register-smoke.mjs
npm run test:host
```

`test:host` 使用 `tar`、本地 OpenClaw 和模拟模型端点检查三轮请求，无需 API 密钥。构建后可离线打开 `dist/site/index.html`。安装当前源码时，运行 `npm pack`，将生成的文件名用于 `openclaw plugins install npm-pack:./openclaw-psyche-flow-4.2.0.tgz --force --accept-capabilities`。

[双模型对话盲评](https://github.com/aaalittlecloud/openclaw-psyche-flow/tree/main/experiments/2026-12-23-dialogue)中，两个模型对提示档位的偏好方向不同，默认保留 `standard`。用 `/psyche verbose` 可以比较当前状态下三档提示的长度。

[640 次模型生成实验](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/main/docs/EXPERIMENTS.zh-CN.md)中，调整学习率后对留出项目的预测误差高于固定基线。默认关系参数采用工程标定。模拟状态只用于智能体表达，不能用于判断真人心理。

## 致谢

感谢 **GPT-6.3 Astra** 和 **DeepSeek V4 Pro** 在开发过程中提供的帮助。

[MIT 许可](LICENSE) · [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)
