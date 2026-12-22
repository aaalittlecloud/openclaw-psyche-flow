# PsycheFlow

[English](README.md) · 中文 · [交互演示](https://aaalittlecloud.github.io/openclaw-psyche-flow/) · [详细参考](docs/REFERENCE.zh-CN.md)

一个 [OpenClaw](https://docs.openclaw.ai) 插件，为智能体提供**活的内心状态**，由智能体通过模型工具自行维护。零依赖内核掌管数学；桥接层是外部输入的唯一通道；渲染层只消费一份冻结快照。

> **版本 4.2.0 · 状态结构 v4。** 情绪是 Russell 效价–唤醒平面上的八个独立 Plutchik 强度，采用双相衰减、双过程睡眠、心境漂移、Big Five 人格、评价驱动情绪与按对象演化的关系。

## 结构

| 层 | 状态 | 变化方式 |
| --- | --- | --- |
| 内核（`src/core/**`） | 情绪 logit 与慢相、稳态压力 `S`、烦躁、心境漂移、四个时钟 | 纯函数 `step(state, now, cfg, events)`，不 import 宿主。 |
| 桥接层（`src/bridge/**`） | 昼夜相位、重复折扣、按对象关系、支持缓冲 | 把 `PsycheInput` 翻译为 `CoreEvent[]`，按实际经过的区间切分速率后只跑一次 `step()`。 |
| 宿主 / 渲染 | `AgentState` v4 = 内核状态 + 桥接运行时 + 日程/事件/覆盖配置 | 只从冻结的 `BridgeOutput` 渲染。 |

三个正交系统：**情绪**（8 种独立强度）、**困倦**（稳态 `S` + 昼夜觉醒项）、**烦躁**（独立输出成本标量）。全局日程默认包含每日睡眠 23:00–次日 06:00 与三餐（07:30、12:00、18:00）；即使整夜没有消息，睡眠压力和心境漂移也按实际经过的区间推进。每次构建提示词时，插件通过 `appendSystemContext` 返回当前状态。

**长会话注意事项**　OpenClaw 2026.12.17 在本地嵌入模式下会保留首轮系统提示，并把变动作为系统提示更新放入后续请求。使用 OpenAI 兼容的模拟端点连续三轮，状态每轮变化时，请求中的状态块总数分别为 1、2、3。更新指示模型以新内容为准，但旧块仍占上下文。

## 边界

| 问题 | 回答 |
| --- | --- |
| 会主动发消息或截断输出吗？ | **不会**——状态只是注入提示词的软引导。 |
| 影响非白名单智能体吗？ | 另见 `allSessions` 和 `trustHostSender`；宿主校验通过的外部 sender 无需列入白名单即可准入。 |
| 模型能自我提权吗？ | **不能**——白名单、追踪开关和钩子权限只由管理员在 `openclaw.json` 设置。 |
| 能直接写核心状态吗？ | **不能**——自报与 cron 事件提交情绪增量，输出计数经 `output` 回流。 |
| 会自建记忆或读取消息文本吗？ | **不会**——事实与对话记忆属于 OpenClaw memory-core；压力等级由模型显式上报，没有可供读取的文本字段。 |
| 重复的 `agent_end` 会重复计费吗？ | **不会**——runId 原子认领并持久化，可跨重启。 |

## 安装与配置

需要 Node `>=24.16.0 <25 || >=26.1.0`（OpenClaw 2026.12.17）。

从 2026.11.5 直接升级时，请把 `plugins.entries.psyche-flow.hooks` 下的 `allowPromptInjection` 改名为 `allowPromptModification`，保留原布尔值。`allowConversationAccess` 不变。新版 `plugins inspect` 的 `policy.allowPromptInjection` 仍沿用旧名。[官方迁移说明](https://docs.openclaw.ai/gateway/doctor/config-migrations)

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
openclaw plugins inspect psyche-flow --runtime --json   # loaded 表示成功
```

`whitelist` 默认为空。如需严格按智能体名单限制，保持 `allSessions` 关闭并将 `trustHostSender` 设为 `false`。从源码安装请安装**打包产物**（`--link .` 会在 sidecar 启动时失败）：`npm install && npm run build && npm pack`，再执行 `openclaw plugins install npm-pack:./openclaw-psyche-flow-4.2.0.tgz --force --accept-capabilities`。预期：`status=loaded`、钩子 `before_prompt_build` 与 `agent_end`（开启 `hostSignalsEnabled` 时另有 `after_tool_call` 与 `message_sent`）、五个工具。其他字段均可选——见[详细参考](docs/REFERENCE.zh-CN.md#1-配置)。

## 工具与命令

| 工具 | 用途 |
| --- | --- |
| `psyche_report` | `kind=appraisal`（事件评价及可选调节策略）、`affect`（最多三个情绪增量）、`stress`（可选，等级 0..1）、`regulation`（重评/抑制）、`relation`（定义/事件/选择/查询/移除）。只上报确实发生的事。 |
| `psyche_schedule` | `action=query/add/update/remove` — 维护/查询日程，日期例外优先于每周重复项。 |
| `psyche_event` | `action=query/add/update/remove` — cron 事件，每个匹配分钟最多触发一次。 |
| `psyche_config` | `action=query/set` — 查看/修改安全配置，`scope=global` 写新智能体默认值。 |
| `psyche_state_reset` | 重置全部状态或单个子系统（`emotions`、`sleepiness`、`friction`、`schedule`、`events`、`config`、`relations`）。 |

| 斜杠命令 | 作用 |
| --- | --- |
| `/psyche` · `/psyche verbose` · `/psyche mood` | 简要状态 · 完整详情 · 强度与困倦 |
| `/psyche reset core`（兼容 `/psyche mood reset`） | 按当前智能体的有效配置重置动态核心 |
| `/psyche diagnostics` · `/psyche schedule` · `/psyche help` | 只读审计 · 今日日程 · 命令列表 |

机制说明——循环、工具职责、看似异常但合法的值、完整人格 id 列表——是插件自带的 skill（`skills/psyche-flow/SKILL.md`），按需读取。诊断与追踪记录均不会注入模型提示词。

## 认知评价、关系与实验

`psyche_report(kind=appraisal)` 根据目标影响、重要性、确定性、可控性、责任归属和意外程度产生情绪候选；加入 `partnerId` 和 `event`，同一次调用即结合既有关系状态更新亲密度、关系信任与紧张度。**同一件事只报一次**。

```json
{"kind":"appraisal","strategy":"distraction","strength":0.7,"goalImpact":-0.6,"relevance":0.7,"certainty":0.45,"control":0.3,"agency":"unknown","partnerId":"P01","event":"conflict"}
```

目标受阻且结果未定时，人格会微调可控感；`strategy` 仅在事件中确实使用了注意转移或重评时附带。道歉与实际补救（`restitution`）只缓解最近一次损害，持续履约会逐步改变可靠性判断。[查看评价、调节和修复研究](docs/APPRAISAL.zh-CN.md)。

[实验图表](https://aaalittlecloud.github.io/openclaw-psyche-flow/#research)基于 4.2.0 的 640 次 DeepSeek Flash 有效生成：留出项目上重拟合学习率输给常数基线，读数换算在失约时平均高估 18.02 个百分点，因此保留默认关系参数。[研究摘要和复现方法](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/main/docs/EXPERIMENTS.zh-CN.md)。

## 状态追踪与回放

打开[交互演示](https://aaalittlecloud.github.io/openclaw-psyche-flow/)，对照两条 180 天轨迹、在 24 小时演示中比较调节策略，或在浏览器内导入轨迹。源码用户运行 `npm run build:site` 后可离线打开 `dist/site/index.html`。

记录默认关闭。在 `openclaw.json` 中将 `plugins.entries.psyche-flow.config.traceEnabled` 设为 `true` 并重新加载后，可使用：

| 命令 | 作用 |
| --- | --- |
| `/psyche trace` · `/psyche replay` | 查看最近 8 次推进 · 确定性重算保留窗口 |
| `/psyche trace export` · `/psyche trace clear` | 导出校验后的 JSON · 清空当前智能体的内存记录 |

每个智能体最多保留 64 帧，不含对话文本，对象和日程标识使用临时代号。导出文件仍含时间、人格参数与关系变化，请妥善保管。详见[回放语义](docs/REFERENCE.zh-CN.md#6-回放)。

## 注入的提示词

主要文案集中在 `src/messages.ts`；`src/injection.ts` 只渲染冻结快照，有三档：**lean** 裸提示、**standard** 短规则、**max** 完整引导。

```text
<psyche-flow>
<按档位选择的信任守卫>
<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <活动>
Today: <事件>    Next: <日程>     （为空时省略）
</data>
Mood: <相对各自基线偏离最大的情绪，最多三个，faint/moderate/marked/strong>
Friction: <档位>          （仅 ≥15）
<精力行> <档位规则>
<按档位的总行为规则 + 气质风格提示>
</psyche-flow>
```

守卫只否定内层 `<data>` 包装；心情、烦躁与精力行是智能体自身状态。心情按相对各自基线的偏离挑选，超过档位上限时先收缩数据区，再整体丢弃行。

## 验证

```bash
npm run verify                        # 构建 + 全部单元测试
node scripts/register-smoke.mjs       # 验证注册的钩子与工具
```

测试只检查**内部一致性**（转移纯净、取值有界、确定性、清洗器与工具/清单契约），不证明外部有效性。所有系数都是工程标定；文献锚定的是形式与方向，不是 AI 的参数值。请把本插件当作**状态模拟器**，而不是经过验证的人格模型或临床工具。

| 现象 | 处理 |
| --- | --- |
| 没有注入、没有工具 | 把 id 加入 `whitelist` 或设 `allSessions: true` |
| `Plugin entry is outside its captured source package` | 安装打包产物，不要用 `--link` |
| 钩子未生效 | 授予 `allowPromptModification` 与 `allowConversationAccess` |
| `psyche_config` 拒绝补丁 | 模型补丁使用安全配置键；情绪变化用 `psyche_report(kind=affect)` |

## 致谢

特别感谢 **GPT-6.3 Astra** 和 **DeepSeek V4 Pro** 在 PsycheFlow 开发过程中提供的帮助。

---

MIT — 见 [LICENSE](LICENSE)。作者 [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)。
