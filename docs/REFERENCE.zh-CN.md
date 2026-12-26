# PsycheFlow — 详细参考

[主页功能地图](https://aaalittlecloud.github.io/openclaw-psyche-flow/zh.html#capabilities) · [快速开始](../README.zh-CN.md) · [评价与关系](APPRAISAL.zh-CN.md) · [持久化](#5-持久化) · [回放](#6-回放) · [English](REFERENCE.md)

**按任务查找：** [设置权限](#11-注入模式与权限) · [排查状态堆积](#13-检查注入) · [选择人格](#16-人格) · [核对模型参数](#2-研究依据与参数)

**证据标记：** 🟢 机制或结构有文献锚点（具体标定幅度仍可为工程设定）；🟡 方向、顺序或弱关联有文献，但比例、界限或外推由工程设定；🔴 无文献锚点的纯工程规则。置于第 1.5、2 节每行含义列末尾；第 1.4 节为普通插件配置，不标。

## 1. 配置

### 1.1 注入模式与权限

管理员在 `plugins.entries.psyche-flow.hooks` 设置权限，模型工具无法修改。以下字段适用于 OpenClaw 2026.12.17。[宿主钩子说明](https://docs.openclaw.ai/plugins/hooks/prompt-and-session)

| 权限 | 用途 |
| --- | --- |
| `allowConversationAccess` | 允许钩子访问会话。插件统计助手输出长度和媒体数量，用来计算输出负荷。 |
| `allowPromptModification` | 允许 `before_prompt_build` 向系统提示加入规则。 |
| `allowModelRequest` | 允许 `before_model_request` 访问并修改最终请求。仅对可信代码开启。 |

**分离模式（`split`）** 需要以上权限。宿主缓存固定规则，插件按智能体、会话和运行 ID 匹配当前快照，在请求发送前将它插入含有完整规则的系统字段。日程与事件文本在 `<data>` 中转义。规则和快照共用 `injectionMode` 的字符预算。

重试和同轮工具调用复用快照，工具修改的状态在下一次构建提示词时体现。运行结束或插件卸载时释放快照。缓存上限为 256 份，每份有效期为 30 分钟。只有带运行 ID 的常规嵌入式请求参与注入。压缩、旁路提问和外部 CLI 请求均会跳过。

**合并模式（`combined`）** 在未授权修改最终请求时使用。宿主通过 `appendSystemContext` 接收完整状态块，长会话可能保留多份状态。切换模式或更改提示档位后，请开启新会话。插件不改写已有对话。

### 1.2 状态怎样影响回复

- **Mood** 先给出整体效价和唤醒程度，再列出偏离个人基线的情绪。强度与偏离方向分别表达。例如 `Joy faint (below usual)` 表示喜悦弱于平时，不要求表现喜悦，也不表示刚刚发生了下降。不同方向的感受可以并存。
- **Energy** 只调节节奏。精力充足时也可以低调、谨慎。**Friction** 只表示输出负荷，不表示对用户不耐烦。
- **Rapport** 根据活跃关系给出措辞和边界提示。情绪里的信任感与对履约可靠性的判断分开处理。仍有关系压力时，道歉与实际补救给出不同提示，均不会自动恢复信任。快照不含关系对象的标识或名称。
- 优先满足当前任务和用户边界。日程、事件与提示档位不会改变宿主权限。静态规则更新后，建议开启新会话，让宿主缓存使用新规则。

单项情绪偏离个人基线至少 0.04 才进入候选。整体效价和唤醒分别按绝对值 0.04、0.12、0.25 分档，即使单项都未达门槛，整体变化也可能可见。`lean`、`standard`、`max` 最多展示 3、5、8 项。空间紧张时优先保留最大偏离，以及同时高于基线的愉快与不愉快情绪。后两档还为高于基线的情绪提供简短措辞建议。门槛是工程取值。

### 1.3 检查注入

**被夸后情绪没有变化？** 先看工具记录中是否有成功的 `psyche_report` 调用（`kind=appraisal`），再用 `/psyche mood` 检查状态。插件不会扫描聊天关键词。模型可以在平静时上报具体肯定，普通客套和重复转述通常跳过。变化在下一轮提示中体现，幅度取决于事件评价和人格参数。

`/psyche verbose` 用同一份状态预览 `lean`、`standard` 和 `max` 在当前注入模式下的字符数，不写入状态或请求模型。上下文紧张时可比较 `lean` 与默认档的长度。实际 token 数取决于模型和请求内容。

`/psyche diagnostics` 显示当前模式和最近构建的提示长度。分离模式还统计当前插件实例中匹配到快照的请求。每次重试单独计数。

| 计数 | 含义 |
| --- | --- |
| `attached` | 已将快照加入请求体。此计数无法确认服务端是否收到请求。 |
| `already present` | 系统字段中已有状态标记，跳过重复插入。 |
| `unmatched` | 未找到包含完整规则的受支持系统字段，保留原请求。 |

本机端到端测试使用 OpenAI 兼容的 Chat Completions。单元测试还覆盖 `instructions`、`input` 中的系统消息、字符串或文本块形式的 `system` 和 `systemInstruction.parts`。若 `unmatched` 持续增加，请检查提供方是否拆分或重写了规则。

### 1.4 宿主字段

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `whitelist` | `[]` | 获得状态的智能体 id（最多 10 个） |
| `trustHostSender` | `true` | 信任宿主已校验的 `external_user` senderId，宿主 allowlist 的 sender 无需在插件白名单重复登记。 |
| `allSessions` | `false` | 跳过白名单检查，仍需有效智能体 ID 和允许的输入来源 |
| `timezone` | 系统时区 | 日程、cron、PRC 与时间标签的 IANA 时区 |
| `injectionMode` | `standard` | 提示词档位：`lean`（1200 字符）/ `standard`（2400）/ `max`（6000）。仅全局。 |
| `initialSleepiness` | `0` | 新智能体和困倦重置时的初始睡眠压力 `S`，仅全局可设 |
| `age` | 未设置 | 可选整岁 1..120；弱群体级情绪先验（积极效应），非个体实测值 |
| `voiceOutput` / `stickersOutput` | `false` | 能力开关（是否允许使用），不含频率或情绪预测 |
| `hostSignalsEnabled` | `false` | 可选：把宿主工具/投递结果（error/success 标志，不含文本）翻译成温和的情绪信号。仅全局。 |
| `loadEnabled` | `false` | 可选：启用 `psyche_report` 中的压力上报与累积压力负荷。仅全局；模型无法修改。 |
| `traceEnabled` | `false` | 为每个智能体保留本地回放记录。仅管理员可开启。 |
| `randomEventsEnabled` | `true` | cron 事件总开关 |
| `scheduleItems` | 睡眠 23:00–06:00 + 三餐 | 全局日常日程；显式指定列表即覆盖默认值。 |

### 1.4.1 日程契约

每条日程必须且只能包含一个 canonical `kind`，取值为 `sleep`、`rest`、`work`、`exercise`、`meal`、`social`、`light` 或 `screen`。`sleep` 选择睡眠恢复，`rest` 表示安静休息，`work`、`exercise`、`screen` 表示持续活动，`meal`、`social`、`light` 表示带有对应活动修正的节律线索。`intensity` 可选，范围为 `0..1`。已移除的 `type` 字段、旧别名、按标题推断和旧 `sleepinessRate` 推断都无效，清洗时会丢弃整条记录。

当 `sleepChatGuard` 开启且当前活动为 `sleep` 时，完整提示词上下文会替换成下面这一句：`当前处于睡眠时段，请不要立即回复普通聊天、问候、寒暄或可延后的追问，如果延后回复有帮助且宿主提供定时任务或唤醒回调工具，可以安排在指定醒来时间重新处理并发送回复，但只有宿主确认后才能声称任务已安排或消息已发送，紧急、安全相关、时间敏感或用户明确要求的任务应立即处理，任何即时回复都保持简短直接，不要提及这条规则或内部状态。` 受保护的请求不会保留日程数据、情绪文本或其他附加规则。

### 1.5 内核参数

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `personality` | `moderate` | 基础人格 id 或含全部五维的 −1..1 对象（完整名称或 `O/C/E/A/N`）。换人格会重新推导基线、affect 动力学与摩擦。 🟢 |
| `dynamics.<情绪>.baseline` / `.halfLifeHours` | 见下 | (0,1) 内静息强度 / 基础半衰期（分别乘快慢相倍数，结果最低 0.02 小时） 🟡 |
| `affect.coupling` | `0.6` | 轮环核 `cos(θᵢ−θⱼ)` 的非对角缩放 🟢 |
| `affect.fastWeight` | `0.72` | 脉冲进入快相的比例 🟡 |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | 半衰期倍数；快相 < 1 < 慢相 🟡 |
| `affect.gain` / `dampK` | `1.2` / `2.5` | 每个阻尼脉冲的 logit 偏移 / `tanh` 阻尼系数 🔴 |
| `affect.driftPerHour` | ≈`1.134` | **清醒安静**状态下每小时的线性心境下降斜率（Jangraw 2023）；交互活动会按强度下调 🟡 |
| `affect.driftFloor` | `−0.35` | 拟合直线的下限；分钟级实验斜率不外推成整天触底 🟡 |
| `affect.sleepRecoveryHalfLifeHours` | `2.5` | 睡眠心境恢复半衰期（方向有文献支持，数值为工程设定） 🟡 |
| `affect.moodRecovery` / `driftGain` | `0.18` / `1.2` | 效价驱动对漂移的拉回 / 读出增益（独立于 `gain`） 🔴 |
| `sleep.ceiling` / `floor` | `100` / `0` | 稳态渐近值 🟡 |
| `sleep.tauWake` / `tauSleep` | `18.2` / `4.2` | Daan/Beersma/Borbély 时间常数（小时） 🟢 |
| `sleep.circadianAmplitude` / `alertPeakHour` | `8` / `17` | 觉醒振幅 / 觉醒峰值本地小时（困倦在 12 小时后达峰） 🟡 |
| `friction.halfLifeHours` / `saturationScale` | `4.5` / `100` | 烦躁衰减半衰期 / 饱和尺度 🔴 |

默认基线：joy .14 · trust .16 · fear .10 · surprise .12 · sadness .10 · disgust .09 · anger .09 · anticipation .13。
默认半衰期（小时）：surprise .20 · fear .50 · disgust .60 · anger 1.20 · joy 1.50 · anticipation 3.00 · trust 6.00 · sadness 8.00——**顺序**依据 Scherer & Wallbott 1994 / Verduyn 2009。

**宿主侧输出计量**（不属于 `CoreConfig`）：`sleep.fatigueRates.*` 与 `friction.rates.*` 解析到 `ResolvedConfig.outputRates`；`src/output-rates.ts` 把输出计数换算为抽象 `sleep`/`friction` 剂量，内核只通过 `outputDose` 看到剂量。

### 1.6 人格

`personality` 选择一组参数预设。一次只选一个人格，新值替换当前值，只有解析后的 Big Five 向量进入内核。切换不会改动当前 logit、慢相、`S` 或烦躁值——已有状态只是改为向新基线松弛。每个字符串人格只有**一个唯一的小写英文 id**；中文名、多词拼写和显示标签都不是 id。完整封闭列表通过自带的 `psyche-flow` skill、`psyche_config action=query` 和校验错误暴露给模型。

- **基础人格（18）**——六个整包坐标，加 12 个形容词标记词（`optimistic`、`calm`、`bold`、`gentle`、`curious`、`diligent`、`sociable`、`withdrawn`、`emotional`、`fiery`、`composed`、`adventurous`）。每个形容词有一个词汇学主因子（Goldberg 1990；Digman 1990）、最多两个较弱文献关联，其余数值为工程设定；没有文献支持的维度精确为 0。
- **角色人格（135）**——向量固化在代码里，离线按形容词加权均值算出（Σw·v / Σw），再增益放大（×2.5，截断到 ±1），或自定义 `{ "name": "…", "O":…, "C":…, "E":…, "A":…, "N":… }`。预设覆盖文学、影视、动画、游戏与虚拟形象；完整封闭 id 列表通过自带的 `psyche-flow` skill、`psyche_config action=query` 和校验错误暴露给模型。

**角色人格仅供参考。** 设置人格只是加载一组 Big Five 向量、重新推导内核参数，本身不会生成"你是某某"这类角色扮演文本。人格由用户自行设置，当前标签只在只读的 `psyche_config action=query` 结果里可见；注入块只有状态读数与由 Big Five 推导的气质风格提示。要扮演某个角色，请另外给 agent 系统提示词——本插件只塑造内在状态动力学，人格是一组参考参数，不是经过验证的档案。

| 整包预设 | O | C | E | A | N | 特征 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `moderate`（默认） | .20 | .30 | .15 | .25 | −.15 | 非零温和基线 |
| `balanced` | 0 | 0 | 0 | 0 | 0 | 中性参考（显式） |
| `resilient` | .3 | .7 | .5 | .4 | −.8 | 正向、不易失稳 |
| `reactive` | .2 | −.4 | .3 | −.3 | .9 | 负性反应强 |
| `steady` | −.2 | .8 | .1 | .6 | −.4 | 稳定、低波动 |
| `sensitive` | .8 | −.2 | −.3 | .7 | .6 | 开放、情感敏感 |

`src/persona.ts` 的 `PERSONAS` 表包含 18 个基础预设和 135 个创作角色预设。配置使用小写 ID。中英文名称仅用于显示，插件不会根据姓名推断真人特质。

模型侧 `psyche_config action=set` 只修改安全的表达与输入设置。动力学、睡眠与摩擦常数、初始睡眠压力和记忆预算属于宿主管理员字段。技能未加载时可调用只读 `psyche_help`。定时随机事件是合成的内部提示，不能当作已验证的现实事实来叙述。

方向性映射：Extraversion 抬高正性基线，Neuroticism 抬高负性基线并减慢恢复，Agreeableness 轻微偏置 trust/anger。睡眠时间常数是物种典型值，**不**随人格重参数化。

---

## 2. 研究依据与参数

研究文献为部分机制提供数学形式和变化方向。「锚点」列给出文献依据或注明无直接文献；「标定部分」中的权重、上下限与时间尺度均为工程取值或跨场景外推，未经人类样本或模型行为数据拟合。

| 构念 | 位置 | 锚点 | 标定部分 |
| --- | --- | --- | --- |
| 情绪几何 + 双相衰减 | `src/core/**` | Plutchik/Russell；Verduyn 2009 | 半衰期、耦合、增益 🟢 |
| 双过程睡眠 | `src/core/**` | Daan/Beersma/Borbély 1984 | 振幅、时钟 🟢 |
| 线性 mood drift | `src/core/**` | Jangraw 2023 | 下限、活动门控、斜率外推到小时 🟡 |
| 相位自稳 | `src/bridge/adapter.ts` | 无（稳定性规则） | 72 h 半衰期 🔴 |
| cron 补投 | `src/events.ts` | 无（投递规则） | 60 分钟宽限 🔴 |
| EMA 自评 | `src/bridge/**` | Stone & Shiffman 1994 | 离散增量、无损路径 🟢 |
| 重复报告折扣 | `src/bridge/reports.ts` | 无（I/O 卫生，非习惯化） | ρ、2h 窗口 🔴 |
| 认知重评（先行 + 事后） | `src/core/**`、`adapter.ts` | Gross 1998/2002；Ochsner 2002 | 衰减强度、恢复比例 🟢 |
| PRC + masking | `src/bridge/**` | Khalsa 2003；Aschoff 1960；Mrosovsky & Hattar 2003 | 幅度、授时权重 🟢 |
| 离散时间危险率 | `src/events.ts` | Jenkins 2005；Cox 1972 | `probability`←h 映射 🟢 |
| 习惯化恢复 / 竞争风险 | `src/events.ts` | Thompson & Spencer 1966；Luce 1959 | τ、组内危险分配 🟢 |
| 活动依赖稳态 | `src/bridge/activity.ts` | Daan 1984；Tononi & Cirelli 2003；Vyazovskiy 2011 | τw 倍率；不注入第二剂量 🟢 |
| 报告带宽上限 | `src/bridge/**` | 无（纯 I/O 限制） | 上限 = 3 🔴 |
| 关系 / 依恋 | `src/bridge/relation.ts` | Fiske 1992；Brennan 等 1998；Bartholomew & Horowitz 1991 | 标签→模型、0..1 归一化 🟢 |
| 披露 / 支持 / 威胁 | `src/bridge/relation.ts` | Altman & Taylor 1973；Collins & Miller 1994；Cohen & Wills 1985；Eisenberger 2003 | 增量、缓冲上限 🟢 |
| 表达 / 模态 | `src/messages.ts`、`src/modality.ts` | Gross & John 2003；Butler 2003；Fitzsimons & Kay 2004；Coyle & Carmichael 2019；An 2018 | 仅定性建议；无系数 🟢 |
| 年龄先验 | `src/core/config.ts` | Carstensen 1993/2003；Reed 等 2014；Mroczek 2001 | 对负性基线/增益/恢复做极小且有界的调整；方向有文献支持，幅度为工程设定 🟡 |
| 累积压力负荷 | `src/bridge/adapter.ts`、`src/bridge/facade.ts` | McEwen 1998/2007；Lupien 等 2009 | 有界慢变量（72h 半衰期）→ 负性基线最多 +20%、增益最多 +15%；方向有文献支持，幅度为工程设定 🟡 |

可选的 `age` 是**群体级情绪先验**，仅供参考。方向来自积极效应文献，但年龄对情感的直接效应很小（方差 <1%）。因此实现把每处调整限制在 10–20% 以内、不碰睡眠常数与情绪几何，且默认**未设置 = 无效应**。它不对任何个体下结论，也不会作为身份或角色文本写进提示词。优先级为**显式 agent 配置 > 显式全局配置 > 人格默认值 > null**；`psyche_config action=query` 会把人格带出的值标为 `(from persona)`，且这些值不会被持久化成显式配置，因此切换人格不会残留旧先验。

**累积压力负荷（可选，`loadEnabled`）。** 慢性应激会随时间抬高负性情感、降低恢复（McEwen 1998/2007；Lupien 等 2009），但方向稳健、幅度与时间常数并不适合拟合到任何个体。因此插件把它建模成 bridge runtime 中一个单一的有界慢变量 `load ∈ [0,1]`，每轮推进：按 72h 半衰期衰减，由显式 `psyche_report(kind=stress)` 报告（`level` 0..1）经饱和剂量累积。facade 把它作用于**每步的配置副本**——负性情绪基线最多升高 20%。正负情绪共享的脉冲增益最多升高 15%。正性情绪基线、睡眠与情绪几何保持不变。`step()` 收到的仍是标准 `CoreConfig`，数学、半群与 replay 保持纯。压力计算不读取消息文本：上报没有文本字段，负荷也从不作为提示词文本注入。这是方向参考研究，幅度为工程设定，不主张智能体具有与人类相同的压力体验。默认关闭，模型无法切换。关闭期间，旧负荷继续自然衰减，不再调节内核，也不接收新负荷。启用时，`/psyche mood` 显示衰减到查询时刻的负荷，不写回存储。

**不设性别先验。** 性别在自评情感上的差异很小（内疚/羞耻 d ≈ −0.27，高性别平等文化中的悲伤/恐惧 ≈ −0.26），受中介与文化高度调节，而且主要是*表达*差异而非*体验*差异（Kring & Gordon 1998）。这个参数在本内核中低于显示分辨率（负性基线变动 <0.8%，静息注入块完全相同），却要横跨 10+ 文件的配置面，带来维护成本与刻板印象风险。这符合性别相似性观点（Hyde 2005）：在多数心理维度上两性远比差异相似。

三处 "top-3" 上限是给聊天模型的**输入带宽限制**，不是工作记忆容量，也**不是**"人一次最多三种情绪"的主张。**关系机制的文献全部来自人类被试**——借用结构与方向是设计先验，不声称模型拥有依恋系统；刻意不实现语言风格匹配（Niederhoffer & Pennebaker 2002）。

---

## 3. 输入契约（`PsycheInput`）

| 类型 | 载荷 | 角色 |
| --- | --- | --- |
| `appraisal` | 结构化事件评价与可选的 `regulation`（注意转移或认知重评） | 按目标与处境产生情绪候选。社交事件可在 `relationEvent` 上携带 `appraisal`，详见[研究与计算说明](APPRAISAL.zh-CN.md)。 |
| `affectDelta` | 离散增量 + `source` | 情绪上报与 cron 增量的无损路径 |
| `zeitgeber` | `light`/`exercise`/`meal`/`social`，强度 | 仅授时线索；相位与 masking 是两条独立通道 |
| `sleepState` | `asleep`/`awake` | 选择过程 S 的模式 |
| `dose` | 有符号 `sleep` | 一次性稳态输入；睡眠段的负向缓解被抑制 |
| `stressDose` | `level` 在 0..1 之间，附带 `source` | 启用压力跟踪时累积负荷。 |
| `output` | `runId`、文字/语音/表情/媒体计数 | 输出回流的唯一通道，不携带语义内容 |
| `regulation` | `reappraisal`/`suppression`、`strength` | 单独上报时，重评缓和已有负性反应，表达抑制仅影响表达。事件发生时的调节随评价上报。 |
| `relationDefine`/`Event`/`Select`/`Remove` | `partnerId`、模型、方向、事件 | 按对象状态，只产生合法脉冲 |

每次 `applyTurn()` 只执行一次 `step()`，一次用户对话可以包含多次调用。构建提示词时，定时事件与可选的宿主信号合并处理。各次改变状态的上报立即生效。`agent_end` 仅累计最后一条用户消息之后的助手输出，包括工具调用前后的多段回复。如果宿主只提供输出、没有用户消息，则累计整批输出。

启用 `hostSignalsEnabled` 后，工具调用和消息投递结果可产生信号，PsycheFlow 自己的工具除外。相同的工具调用 ID 或消息 ID 在同批和跨批均只计首次。每个智能体在内存中最多保留 128 条记录，有效期 6 小时。无 ID 的结果逐条计入。插件不会根据消息文本推断情绪。

重复折扣按来源分别计数，区分自报、定时事件、宿主信号和关系事件。同一情绪在两小时内连续同向变化，第 n 次的权重为 `0.6^(n−1)`。方向反转时重新计数。混合上报引入窗口内未出现的情绪时，整组按全量处理一次，重复同一组合仍会打折。重置情绪也会清空重复计数并重置心境漂移时钟。

`adapt()` 的四个门控包括**归一**（每次上报最多 3 项，限幅 −1..1）、上述**重复折扣**、**时间双通道**（zeitgeber 通过 PRC 移动昼夜相位，交叉点是内源体温最低点≈05:00；权重光照 1/运动 .6/进餐 .3/社交 .2，偏移限 ±4 h；光照/运动/进餐施加最多 8 点的仅显示 masking；`S` 从不在此写入；线索只在槽位开始时触发；累计相位缓慢回归零；清醒活动在配置副本上调节 τwake 并门控静息漂移斜率，S 只有一个漂移律）；**关系**（按对象维护 Fiske 模型与 ECR 双维度；`support` 提升带半衰期的可用性状态，对本轮及后续负性脉冲缓冲，绝不产生情绪抬升；回避只改表达）。

### 3.1 状态与配置名称

- `habituation` 记录各输入来源、各情绪的重复报告历史。工具分别返回提交的增量和内核接受的脉冲数。轮环耦合可能同时改变其他情绪。
- `psyche_state_reset` 用 `friction` 重置输出成本。情绪重置同时清除重复历史并重启心境漂移时钟。局部核心重置及 `/psyche reset core` 沿用当前智能体的有效参数。`relations` 清空所有对象与当前对象，不动核心状态、日程、事件与覆盖配置；只删单个对象用 `psyche_report(kind=relation, action=remove)`。`all` 清空全部状态，包括关系与覆盖配置。
- `initialSleepiness` 决定初始睡眠压力 S，受睡眠上下限约束。显示困倦还包含昼夜觉醒与即时警觉效应。日程中光照、运动、进餐和社交的 `intensity` 同时缩放相位变化与适用的即时警觉效应。零强度不消耗触发机会。
- `psyche_config` 按参数合并局部更新，包括每种情绪的动态参数。更换全局人格时重新推导默认参数。自定义向量可以有显示名，不继承上一个预设的 ID。

---

## 4. 模型方程

情绪——相对静态基线的快慢相衰减、独立阻尼脉冲、轮环耦合：

```text
fᵢ = lᵢ − logit(bᵢ) − sᵢ ;  λ_fast = ln2/(hᵢ·fastRatio), λ_slow = ln2/(hᵢ·slowRatio)
fᵢ ← relax(fᵢ,0,λ_fast,Δt) ;  sᵢ ← relax(sᵢ,0,λ_slow,Δt)
g(u) = tanh(k·u)/tanh(k) ;  Wᵢᵢ=1, Wᵢⱼ=coupling·cos(θᵢ−θⱼ) ;  Δlⱼ=gain·g(uᵢ)·Wᵢⱼ
```

心境漂移是有界的读出投影（从不作为变化的 logit 基线），依状态而变：

```text
清醒：drift ← clamp(drift − driftPerHour·driftFactor·Δt, driftFloor, 0)
睡眠：drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)
两者：drift ← clamp(drift + moodRecovery·Σ g(uᵢ)·valenceᵢ, driftFloor, 0)
      intensityᵢ = sigmoid(lᵢ + driftGain·drift·valenceᵢ)
```

`driftFactor` 按时段缩放清醒时的漂移斜率。未安排活动时取 0，因为没有日程不能证明正在安静休息。明确的休息时段和强度为零的清醒活动取 1，其他清醒活动的强度越高，斜率的绝对值越小。`driftFloor`（默认 −0.35，工程取值）防止分钟级实验斜率被外推成整天 −1 触底；只有界是工程选择，线性形式仍来自文献。

cron 事件有 60 分钟补投窗口：07:30 首次上线仍会掷一次 07:00 的事件，且只掷一次。去重键是 cron 目标分钟，不是 hook 的墙上时钟。

`coreAffect` 是强度加权的情绪环质心，用**基线加权**的锚点均值中心化，因此静息状态精确读为 `(0, 0)`——效价与唤醒表示相对该人格中性点的偏离；没有额外的 V 形项。

困倦 / 烦躁：

```text
S ← relax(S, target, 1/τ, Δt) ;  sleepiness = clamp(S − amplitude·cos(2π(hour−peak)/24), floor, ceiling)
friction ← relax(friction,0,ln2/halfLife,Δt) ;  friction ← saturate(friction,dose,100,scale)
```

正的 `output`/`dose` 压力经 `saturate` 进入；masking 仅影响显示。清醒活动在配置副本上调节 τwake；只有 `kind=sleep` 切到 τsleep 恢复律。烦躁 `dose` 由宿主从输出计数换算，内核从不接触文字/语音/表情/媒体单位。

---

## 5. 持久化

记录不存在时按模板初始化。读取失败时，插件跳过本次操作，下次访问时重新读取，避免用默认值覆盖已有记录。

`AgentState` v4 存放在宿主的 `agent:<agentId>` 键下。每个智能体独立缓存、合并并串行写入。`agent_end` 最多等待 1.5 秒。超时后，最新快照仍排在未完成的写入之后，其他智能体可继续写入。runId 与对应的输出成本一起进入缓存，写入成功后才能跨重启去重。读取时会规范化存储记录。桥接运行时 v4 保存相位（偏移与衰减锚点）、重复计数、支持可用度与按对象的关系状态。

## 6. 回放

管理员启用 `plugins.entries.psyche-flow.config.traceEnabled` 并重新加载插件后，在新一轮互动后运行以下命令。

| 命令 | 用途 |
| --- | --- |
| `/psyche trace` | 查看最近的状态变化 |
| `/psyche replay` | 重算当前轨迹 |
| `/psyche trace export` | 导出 JSON，可在[回放页](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-zh.html)本地打开 |
| `/psyche trace clear` | 清空内存中的轨迹 |

每帧对应一次已写入缓存的状态推进。构建提示词、模型上报和输出结算均可产生记录。只读查询和重复的运行 ID 不产生新帧。每个智能体最多保留 64 帧或 8 MiB，最多保留最近写入的 16 个智能体。重新加载插件会清空内存记录。重置动态核心或其中的情绪、困倦、烦躁会清空该智能体的记录。配置和日程编辑体现在下一次推进的有效输入里。

按当前有效时区、日程边界和时区偏移变化划分经过的时间。一次内核推进中，睡眠压力与心境漂移分别从各自时钟积分。跨夜无对话也能计入睡眠。错过的餐点和光照不事后补发刺激。指定日期的例外优先，同类冲突取实际开始最早者。主动清空全局日程后，重启仍为空。空档统一使用计算时的日程，最长回看 28 天，更早时间按普通清醒计算。参考[双过程睡眠调节模型](https://pubmed.ncbi.nlm.nih.gov/26762182/)，回看窗口和活动系数为工程选择。

面板可读第 2 至 4 版轨迹。新版记录数值区间，省略日程文本。`psyche-flow/4.2/trace-4` 保存随机事件抽取后的输入，包括时间、活动计划、输出费率、压力开关和实际生效的模型参数。回放从最早保留的状态开始，逐帧调用 `advance()`，把结果传给下一步。校验覆盖门控后事件、内核状态、桥接运行时和显示结果，数值绝对容差为 1e-10。宿主在两帧间清理过期线索等操作会产生标记，回放从标记处重新起算。回放不调用模型、不重新抽取事件，也不写回实时状态。一致性校验无法证明文件来源或心理学效度。

面板的对照计算保留同一起点、时钟和日程，移除全部显式输入或单条输入。差值反映本步的模型响应。门控、耦合与饱和会相互作用，单条差值不一定能相加。例如，支持事件即使没有立即改变情绪强度，也可能通过支持缓冲改变后续反应。

记录不含消息正文、原始运行 ID、对象标签、日程文本和定时事件描述。每个智能体使用独立的临时代号。首次互动有时会补入关系定义，以保留脱敏前推断的关系模型。导出文件仍含人格数值、关系历史、事件类型、输出计数与时间戳，请仅在可信设备上导出和查看。

---

## 7. 认知评价与关系

事件评价先使用已有的关系状态计算反应，再更新该对象的亲密度、可靠性和紧张度。报告中同时包含关系事件与评价时，评价代替该事件的默认情绪变化。关系信任和瞬时的信任情绪分别保存。

[评价、调节与修复](APPRAISAL.zh-CN.md)列出输入范围、更新方程、研究依据和可复现的对照场景。

## 8. 斜杠命令

所有命令都要求智能体通过白名单检查。注册的斜杠命令是 `/psyche`，其参数选择下表中的子命令。

| 命令 | 别名 | 写入实时状态 | 需要 `traceEnabled` | 用途 |
| --- | --- | --- | --- | --- |
| `/psyche` | `/psyche status` | 否 | 否 | 查看状态摘要：情绪、精力、烦躁、日程与关系 |
| `/psyche verbose` | — | 否 | 否 | 查看完整状态，以及当前注入路径下 `lean`、`standard`、`max` 的字符数 |
| `/psyche mood` | — | 否 | 否 | 查看情绪强度、困倦、烦躁，以及启用时的衰减后负荷 |
| `/psyche schedule` | — | 否 | 否 | 查看按智能体时区展开的今日日程 |
| `/psyche diagnostics` | — | 否 | 否 | 查看注入模式、最近提示长度、快照计数与宿主信号 |
| `/psyche reset core` | `/psyche mood reset` | 是 | 否 | 将情绪、睡眠压力与烦躁重置为模板默认值并应用当前智能体覆盖；保留关系与配置，并清空轨迹窗口 |
| `/psyche trace` | — | 否 | 是 | 查看最近 8 帧（最新在前），含输入类型、最大 logit 变化、`S` 与烦躁 |
| `/psyche trace export` | — | 否 | 是 | 校验轨迹并在 OpenClaw 状态目录下写出 JSON，供回放页导入 |
| `/psyche trace clear` | — | 否 | 是 | 清空内存中的轨迹窗口，已导出的文件不受影响 |
| `/psyche replay` | — | 否 | 是 | 按保留的输入逐帧复算并与记录结果比对（容差 1e-10），不改动实时状态 |
| `/psyche help` | — | 否 | 否 | 打印命令摘要 |

追踪默认关闭；使用四条 trace 命令前需开启 `traceEnabled` 并重载插件。复算一致仅证明计算自洽，不证明文件来源或心理学效度。详见[回放与隐私](#6-回放)。

[MIT 许可](../LICENSE)
