# PsycheFlow

[English](README.md) · 中文 · [详细参考](docs/REFERENCE.zh-CN.md)

一个 [OpenClaw](https://docs.openclaw.ai) 插件，为智能体提供**活的内心状态**，由智能体通过模型工具自行维护。
科学模型是零依赖内核；桥接层是外部输入进入内核的唯一通道；渲染层只消费内核产出的冻结快照。
宿主层不存在第二套数学。

> **版本 3.5.0 · 状态结构 v4。** 情绪是 Russell 效价–唤醒平面上的八个独立 Plutchik 强度，采用双相衰减、双过程睡眠、心境漂移与 Big Five 人格。所有状态变化都经过唯一的 `advance()` 门面，每轮只执行一次内核 `step()`。

---

## 功能

| 层 | 状态 | 变化方式 |
| --- | --- | --- |
| 内核（`src/core/**`） | 情绪 logit 与慢相、稳态压力 `S`、烦躁、心境漂移、四个时钟 | 纯函数 `step(state, now, cfg, events)`——不 import 宿主。 |
| 桥接层（`src/bridge/**`） | 昼夜相位、重复计数、按对象关系、支持缓冲 | 把每个 `PsycheInput` 翻译为一组 `CoreEvent[]`，只跑一次 `step()`。 |
| 宿主 / 渲染 | `AgentState` v4 = 内核状态 + 桥接运行时 + 日程/事件/覆盖配置 | 只从冻结的 `BridgeOutput` 渲染；不从 logit 重算强度。 |

三个正交系统：**情绪**（8 种独立强度，可共存）、**困倦**（稳态 `S` + 昼夜觉醒项）、**烦躁**（独立输出成本标量）。智能体通过工具维护自己的状态；插件不会修改你的配置。白名单只能由你在 `openclaw.json` 修改。

## 边界与安全

| 问题 | 回答 |
| --- | --- |
| 会主动发消息吗？ | **不会**——只向提示词注入状态块。 |
| 会截断输出吗？ | **不会**——困倦、烦躁与调节只是软引导。 |
| 影响非白名单智能体吗？ | **不会**——失败即关闭。 |
| 模型能自我提权吗？ | **不能**——白名单只存在于 `openclaw.json`。 |
| 能直接写核心状态吗？ | **不能**——`psyche_feel` 与 cron 事件提交情绪增量，输出计数经 `output` 回流。 |
| 会自建记忆吗？ | **不会**——事实与对话记忆属于 OpenClaw memory-core；本插件只把结构化事件与自报信号映射为内在状态增量。 |
| 会读消息文本推断情绪吗？ | **不会**——压力等级由模型显式上报；可选的 `reason` 从不进入状态。 |
| 重复的 `agent_end` 会重复计费吗？ | **不会**——runId 原子认领并持久化，可跨重启。 |

---

## 安装

需要 OpenClaw ≥ 2026.11.5，以及它声明的 Node.js 范围：≥ 24.16.0（< 25）或 ≥ 26.1.0。

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json   # loaded 表示成功
```

从源码安装——请安装**打包产物**（`--link .` 会在 sidecar 启动时失败）：

```bash
npm install && npm run build && npm pack
openclaw plugins install npm-pack:./openclaw-psyche-flow-3.5.0.tgz --force --accept-capabilities
openclaw plugins enable psyche-flow
```

预期：`status=loaded`、钩子 `before_prompt_build` 与 `agent_end`（开启 `hostSignalsEnabled` 时另有 `after_tool_call` 与 `message_sent`）、八个工具。

## 首次配置

```bash
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
```

`whitelist` 默认为空（失败即关闭），两个钩子默认拒绝。其余字段均可选——见[详细参考](docs/REFERENCE.zh-CN.md#1-配置)。

---

## 斜杠命令

`/psyche` 通过与钩子相同的门面读取状态，但不掷事件，也不持久化只读视图。

| 调用 | 结果 |
| --- | --- |
| `/psyche` | 简要状态：智能体、白名单、情绪、困倦、烦躁、活动、日程 |
| `/psyche verbose` | 完整详情：强度、logit 与慢相、`S`、桥接运行时、配置 |
| `/psyche mood` | 八种强度、困倦、烦躁 |
| `/psyche mood reset` | 将动态核心重置为模板默认值 |
| `/psyche diagnostics` | 只读审计：注入块大小、宿主信号总数、压力剂量与近期类型/剂量/处理结果 |
| `/psyche schedule` · `/psyche help` | 今日日程 · 命令列表 |

诊断只面向用户——不注入模型提示词，也不持久化。

## 模型工具

| 工具 | 用途 |
| --- | --- |
| `psyche_feel` | 上报真实情绪变化：`deltas` 最多三个情绪，−1..1。没有 `calm`/困倦/烦躁键。 |
| `psyche_stress` | 可选（需 `loadEnabled`）：上报真实压力源，`level` 0..1。数天内缓慢抬高负性基线；不改变当下情绪，不读取文本。 |
| `psyche_schedule` | `action=query/add/update/remove` — 维护/查询日程，使用可观察的活动 `kind`。 |
| `psyche_event` | `action=query/add/update/remove` — cron 事件，每个匹配分钟最多触发一次。 |
| `psyche_config` | `action=query/set` — 查看/修改安全配置，`scope=global` 写新智能体默认值。 |
| `psyche_state_reset` | 重置全部动态状态或单个子系统。 |
| `psyche_relation` | 声明/查询/移除会话对象并上报事件。按对象状态只改变表达风格。 |
| `psyche_regulation` | 仅在确实使用重评/抑制时上报。不调用才是默认。 |

机制说明——循环、工具职责、看似异常但合法的值、硬边界、完整人格 id 列表——是插件自带的 skill（`skills/psyche-flow/SKILL.md`），按需读取而非常驻于每个工具描述。工具唯一无法修改的是白名单。

---

## 注入的提示词

所有面向模型的文案集中在 `src/messages.ts`；`src/injection.ts` 只渲染冻结快照。每一段都有三档：**lean** 裸提示、**standard** 短规则、**max** 完整引导。

```text
<psyche-flow>
<按档位选择的信任守卫>
<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <活动>
Today: <事件>    Next: <日程>     （为空时省略）
</data>
Mood: <相对各自基线偏离最大的情绪，最多三个，faint/moderate/marked/strong> <档位规则>
Friction: <档位> <档位规则>          （仅 ≥15）
<精力行> <档位规则>
<按档位的总行为规则 + 气质风格提示>
</psyche-flow>
```

- 守卫只否定内层 `<data>` 包装；心情/烦躁/精力行是智能体自身状态。
- `<data>` 内自由文本经过 HTML 转义，闭合标签无法逃出该区域。
- 心情按每种情绪相对自身基线的偏离挑选，而非绝对强度——因此真正变化的低基线负性情绪不会被静息中的高基线正性情绪掩盖。没有偏离时，该行说明所有情绪都在基线附近。
- 气质提示只是 Big Five 推导的风格线索，当前人格仅供参考，不会渲染成角色。超过档位上限时先收缩数据区，再整体丢弃行；骨架永不截断。

## 验证

```bash
npm run verify                        # 构建 + 全部单元测试
node scripts/register-smoke.mjs       # 验证注册的钩子与工具
openclaw plugins inspect psyche-flow --runtime --json
```

测试只检查**内部一致性**：转移纯净、取值有界、睡眠压力单调、确定性、清洗器与工具/清单契约。它**不**证明外部有效性。所有系数都是工程标定；文献锚定的是形式与方向，不是 AI 的参数值。请把本插件当作**状态模拟器**，而不是经过验证的人格模型或临床工具。

| 现象 | 处理 |
| --- | --- |
| 没有注入、没有工具 | 把 id 加入 `whitelist` 或设 `allSessions: true` |
| `Plugin entry is outside its captured source package` | 安装打包产物，不要用 `--link` |
| 钩子未生效 | 授予 `allowPromptModification` 与 `allowConversationAccess` |
| 设置面板为空 | 检查 `inspect` 是否有 `configSchema`；没有则重装 |
| `psyche_config` 拒绝补丁 | 模型补丁使用安全配置键；情绪变化用 `psyche_feel` |

---

MIT — 见 [LICENSE](LICENSE)。作者 [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)。
