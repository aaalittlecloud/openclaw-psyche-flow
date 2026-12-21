# PsycheFlow

[English](README.md) · 中文

一个 [OpenClaw](https://docs.openclaw.ai) 插件，为智能体提供**活的内心状态**，由智能体通过模型工具自行维护。
科学模型是零依赖内核；桥接层是外部输入进入内核的唯一通道；渲染层只消费内核产出的冻结快照。
宿主层不存在第二套数学。

> **版本 3.2.6 · 状态结构 v4。** 情绪是 Russell 效价–唤醒平面上的八个独立 Plutchik 强度，采用双相衰减与平滑轮环耦合核。
> 困倦采用 Borbély/Daan 双过程模型。心境漂移在清醒静息时线性下降（Jangraw 2023），睡眠时向中性指数恢复。
> 人格采用 Big Five。所有状态变化都经过唯一的 `advance()` 门面，每轮只执行一次内核 `step()`。

---

## 1. 功能

| 层 | 状态 | 变化方式 |
| --- | --- | --- |
| 内核（`src/core/**`） | `CoreState`：情绪 logit 与慢相、稳态压力 `S`、烦躁、心境漂移、四个单调时钟 | 纯函数 `step(state, now, cfg, events)`——不 import 宿主，不知道 hook、工具、cron 或 OpenClaw。 |
| 桥接层（`src/bridge/**`） | `BridgeRuntimeState`：昼夜相位、重复报告计数、按对象存储的关系状态、支持缓冲 | 把每个 `PsycheInput` 翻译为一组 `CoreEvent[]`，执行四个门控，只跑一次 `step()`。关系只在这里存在，内核不认识"人"。 |
| 宿主 / 渲染 | `AgentState` v4 = 内核状态 + 桥接运行时 + 日程/事件/覆盖配置 | 只从冻结的 `BridgeOutput` 渲染；不从 logit 重算强度，也不自行调用 `step()`。 |

三个正交系统：

| 系统 | 状态 | 依据 |
| --- | --- | --- |
| 情绪 | joy、trust、fear、surprise、sadness、disgust、anger、anticipation——独立强度，无 softmax、不要求和为 1 | Plutchik 轮环 + Russell 情绪环（Barrett & Russell 1998）；正负情感可共存（Watson & Tellegen 1985）。 |
| 困倦 | 稳态压力 `S` 加昼夜觉醒项 `C`；显示为 `clamp(S − C + masking, floor, ceiling)` | Daan、Beersma 与 Borbély 1984：τw 18.2 h、τs 4.2 h。觉醒 17:00 达峰 → 困倦约 05:00 达峰。 |
| 烦躁 | 独立的 0..100 标量 | 工程累积器，表达输出成本压力；从不写入情绪分布。 |

智能体通过工具维护自己的状态；插件不会修改你的配置。白名单只能由你在 `openclaw.json` 修改；白名单内的智能体可写全局日程与新智能体默认值。

---

## 2. 边界与安全

| 问题 | 回答 |
| --- | --- |
| 会主动发消息吗？ | **不会**——只向提示词注入状态块。 |
| 会截断输出吗？ | **不会**——困倦、烦躁与调节只是软引导。 |
| 影响非白名单智能体吗？ | **不会**——失败即关闭：既不注入，也不暴露工具。 |
| 模型能自我提权吗？ | **不能**——白名单只存在于 `openclaw.json`。 |
| 能直接写核心状态吗？ | **不能**——`psyche_feel` 与 cron 事件提交情绪增量，输出计数经 `output` 回流。 |
| 会写文件或改配置吗？ | **不会**——状态存放在宿主键值存储中。 |
| 会自建记忆吗？ | **不会**——事实与对话记忆属于 OpenClaw memory-core；本插件只把结构化事件与自报信号映射为内在状态增量。 |
| 重复的 `agent_end` 会重复计费吗？ | **不会**——runId 原子认领并持久化，可跨重启。 |

---

## 3. 安装

需要 OpenClaw ≥ 2026.11.5，以及它声明的 Node.js 范围：≥ 24.16.0（< 25）或 ≥ 26.1.0。本插件跟随宿主自身的 `engines`，请用宿主支持的 Node 版本安装。

```bash
openclaw plugins install npm:openclaw-psyche-flow --accept-capabilities
openclaw plugins enable psyche-flow
openclaw plugins inspect psyche-flow --runtime --json   # loaded 表示成功
```

从源码安装——请安装**打包产物**（`--link .` 与 `plugins.load.paths` 会在 sidecar 启动时报
`Plugin entry is outside its captured source package`）：

```bash
npm install && npm run build && npm pack
openclaw plugins install npm-pack:./openclaw-psyche-flow-3.2.6.tgz --force --accept-capabilities
openclaw plugins enable psyche-flow
```

预期：`status=loaded`、钩子 `before_prompt_build` 与 `agent_end`（开启 `hostSignalsEnabled` 时另有 `after_tool_call` 与 `message_sent`）、十个工具。
卸载：`openclaw plugins uninstall psyche-flow --force`。

---

## 4. 首次配置

```bash
openclaw config set plugins.entries.psyche-flow.hooks.allowPromptModification true
openclaw config set plugins.entries.psyche-flow.hooks.allowConversationAccess true
openclaw config set plugins.entries.psyche-flow.config.whitelist '["main"]' --json
```

或编辑 `openclaw.json`：

```json5
{ "plugins": { "entries": { "psyche-flow": {
  "enabled": true,
  "hooks": { "allowPromptModification": true, "allowConversationAccess": true },
  "config": { "whitelist": ["main"] }
} } } }
```

`whitelist` 默认为空（失败即关闭），两个钩子默认拒绝。其余字段均可选（见第 7 节）。

---

## 5. 斜杠命令

`/psyche` 通过与钩子相同的门面读取状态，但不掷事件，也不持久化只读视图。

| 调用 | 结果 |
| --- | --- |
| `/psyche` | 简要状态：智能体、白名单、情绪、双过程困倦、烦躁、活动、日程、事件 |
| `/psyche verbose` | 完整详情：全部强度、logit 与慢相、`S`、桥接运行时、配置、今日日程 |
| `/psyche mood` | 八种强度、困倦、烦躁 |
| `/psyche mood reset` | 将动态核心重置为模板默认值 |
| `/psyche diagnostics` | 只读审计：注入块大小、宿主信号总数与近期类型/剂量/处理结果 |
| `/psyche schedule` · `/psyche help` | 今日日程 · 命令列表 |

命令与工具使用同一白名单门槛。

---

## 6. 模型工具

| 工具 | 用途 |
| --- | --- |
| `psyche_feel` | 上报真实的情绪变化：`deltas` 最多三个情绪，取值 −1..1。轮环耦合缓释对立情绪、抬升邻近情绪。没有 `calm`/困倦/烦躁键。 |
| `psyche_schedule_set` / `_query` | 维护/查询每周或单次日程。新增给 `title/start/end/kind` 加 `weekday/date` 二选一，可选 `intensity`（0..1）。`kind` 是**可观察的活动类型**（`sleep`/`rest`/`work`/`exercise`/`meal`/`social`/`light`/`screen`），不是编造的生理速率：`sleep` 切换睡眠模式；清醒时所有活动累积 `S`（工作/运动缩短 τw、休息延长），**清醒期压力只升不降**；meal/social/exercise/light 在开始时作为昼夜线索。`scope=global` 写共享日程。 |
| `psyche_event_set` / `_query` | cron 事件。`emotionDelta` 最多三个 Plutchik id → 情绪增量；`sleepinessDelta` 是有符号剂量（正加压、负缓解）。cron 顺序为 `分 时 日 月 周`（周 1-7，与日互斥）。 |
| `psyche_config_set` / `_query` | 修改/查看安全配置，`scope=global` 写新智能体默认值。未知字段、非有限数字与直接状态写入被拒绝。`config_query` 标注看似异常但合法的值：全零 Big Five = `balanced`、`age` 未设置 = 可选且未知、宿主 allowlist 的 sender 无需插件登记。 |
| `psyche_state_reset` | 重置全部动态状态或单个子系统：情绪、困倦、烦躁、日程、事件、配置。 |
| `psyche_relation` | 声明/查询/移除会话对象并上报事件（`support`/`presence`/`conflict`/`rejection`/`disclosure`/`affection`）。按对象状态只改变表达风格、产生合法内核脉冲，不做文本推断。 |
| `psyche_regulation` | 可选——仅在确实使用时上报。`reappraisal` 门控本轮冲动（或单独上报时缓和已形成的压力）；`suppression` 只改表达。不调用才是默认正确行为。 |

机制说明是插件自带的 skill（`skills/psyche-flow/SKILL.md`），不是工具。OpenClaw 在插件启用时加载它，模型按需读取，因此工具列表保持十个。

工具唯一无法修改的是白名单。

---

## 7. 配置

### 7.1 宿主字段

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `whitelist` | `[]` | 获得状态的智能体 id（最多 10 个） |
| `trustHostSender` | `true` | 信任宿主已校验的 `external_user` senderId，宿主 allowlist 的 sender 无需在插件白名单重复登记。 |
| `allSessions` | `false` | `true` = 所有智能体，忽略白名单 |
| `timezone` | 系统时区 | 日程、cron、PRC 与时间标签的 IANA 时区 |
| `injectionMode` | `standard` | 提示词档位：`lean`（1200 字符）/ `standard`（2400）/ `max`（6000）。仅全局。 |
| `initialSleepiness` | `0` | 新智能体初始 `S`；`state_reset` 会恢复此值 |
| `age` | 未设置 | 可选整岁 1..120；弱群体级情绪先验（积极效应），非个体实测值 |
| `sex` | 未设置 | 可选 `male`/`female`；仅弱群体级情绪先验，仅供参考。未设置即无效应 |
| `voiceOutput` / `stickersOutput` | `false` | 能力开关（是否允许使用），不含频率或情绪预测 |
| `hostSignalsEnabled` | `false` | 可选：把宿主工具/投递结果（error/success 标志，不含文本）翻译成温和的情绪信号。仅全局。 |
| `randomEventsEnabled` | `true` | cron 事件总开关 |

### 7.2 科学内核字段

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `personality` | `moderate` | 基础人格 id 或含全部五维的 −1..1 对象（完整名称或 `O/C/E/A/N`）。换人格会重新推导基线、affect 动力学与摩擦。 |
| `dynamics.<情绪>.baseline` / `.halfLifeHours` | 见下 | (0,1) 内静息强度 / 慢半衰期（同时缩放快慢两相） |
| `affect.coupling` | `0.6` | 轮环核 `cos(θᵢ−θⱼ)` 的非对角缩放 |
| `affect.fastWeight` | `0.72` | 脉冲进入快相的比例 |
| `affect.fastRatio` / `slowRatio` | `0.18` / `3.5` | 半衰期倍数；快相 < 1 < 慢相 |
| `affect.gain` / `dampK` | `1.2` / `2.5` | 每个阻尼脉冲的 logit 偏移 / `tanh` 阻尼系数 |
| `affect.driftPerHour` | ≈`1.134` | **清醒安静**状态下每小时的线性心境下降斜率（Jangraw 2023）；交互活动会按强度下调 |
| `affect.driftFloor` | `−0.35` | 拟合直线的下限；分钟级实验斜率不外推成整天触底 |
| `affect.sleepRecoveryHalfLifeHours` | `2.5` | 睡眠心境恢复半衰期（方向有文献支持，数值为 🔴） |
| `affect.moodRecovery` / `driftGain` | `0.18` / `1.2` | 效价驱动对漂移的拉回 / 读出增益（独立于 `gain`） |
| `sleep.ceiling` / `floor` | `100` / `0` | 稳态渐近值 |
| `sleep.tauWake` / `tauSleep` | `18.2` / `4.2` | Daan/Beersma/Borbély 时间常数（小时） |
| `sleep.circadianAmplitude` / `alertPeakHour` | `8` / `17` | 觉醒振幅 / 觉醒峰值本地小时（困倦在 12 小时后达峰） |
| `friction.halfLifeHours` / `saturationScale` | `4.5` / `100` | 烦躁衰减半衰期 / 饱和尺度 |

默认基线：joy .14 · trust .16 · fear .10 · surprise .12 · sadness .10 · disgust .09 · anger .09 · anticipation .13。
默认半衰期（小时）：surprise .20 · fear .50 · disgust .60 · anger 1.20 · joy 1.50 · anticipation 3.00 · trust 6.00 · sadness 8.00——**顺序**依据 Scherer & Wallbott 1994 / Verduyn 2009。

**宿主侧输出计量**（不属于 `CoreConfig`）：`sleep.fatigueRates.*` 与 `friction.rates.*` 解析到 `ResolvedConfig.outputRates`；`src/output-rates.ts` 把输出计数换算为抽象 `sleep`/`friction` 剂量，内核只通过 `outputDose` 看到剂量。

### 7.3 人格

`personality` 是一组参数预设，不是新的状态维度，也不是人格"类型"。一次只选一个人格，新值替换当前值，只有解析后的 Big Five 向量进入内核。切换不会改动当前 logit、慢相、`S` 或烦躁值——已有状态只是改为向新基线松弛。每个字符串人格只有**一个唯一的小写英文 id**；中文名、多词拼写和显示标签都不是 id。完整封闭列表通过自带的 `psyche-flow` skill、`psyche_config_query` 和校验错误暴露给模型。

- **基础人格（18）**——直接定义的向量：下面 6 个整包坐标，加 12 个形容词标记词（`optimistic`、`calm`、`bold`、`gentle`、`curious`、`diligent`、`sociable`、`withdrawn`、`emotional`、`fiery`、`composed`、`adventurous`）。每个形容词有一个 🟢 词汇学主因子（Goldberg 1990；Digman 1990）、最多两个 🟡 较弱关联、🔴 工程数值；没有文献支持的维度精确为 0。
- **角色人格（45）**——向量固化在代码里，离线按形容词加权均值算出（Σw·v / Σw），再增益放大（×2.5，截断到 ±1）让每个角色的标志特质更鲜明，或自定义 `{ "name": "…", "O":…, "C":…, "E":…, "A":…, "N":… }`。预设覆盖中外经典名著：`sherlock`、`hermione`、`hamlet`、`wukong`、`daiyu`、`spiderman`、`data`（《星际迷航》安卓角色）、`zelda`；红楼梦 `baoyu`/`baochai`/`xifeng`；傲慢与偏见 `elizabeth`/`darcy`；悲惨世界 `valjean`/`javert`；三国演义 `caocao`/`liubei`/`zhugeliang`/`guanyu`；水浒传 `wusong`/`luzhishen`；西游记 `tangseng`/`bajie`；金庸 `guojing`/`yangguo`；阿Q/祥子/繁漪/觉慧 `aq`/`xiangzi`/`fanyi`/`juehui`；简爱/呼啸山庄 `jane`/`rochester`/`heathcliff`/`catherine`；莎士比亚 `macbeth`/`othello`/`romeo`/`juliet`；堂吉诃德 `donquixote`/`sancho`；罪与罚/安娜·卡列尼娜 `raskolnikov`/`anna`；飘/了不起的盖茨比 `scarlett`/`gatsby`；1984/巴黎圣母院 `winston`/`quasimodo`。

**角色人格仅供参考。** 设置人格只是加载一组 Big Five 向量、重新推导内核参数，本身不会生成"你是某某"这类角色扮演文本或角色描述。人格由用户自行设置，当前标签只在只读的 `psyche_config_query` 结果里可见；注入块只有状态读数与由 Big Five 推导的气质风格提示（情绪、能量、摩擦、关系）。要扮演某个角色，请另外给 agent 系统提示词——本插件只塑造内在状态动力学，人格是一组参考参数，不是经过验证的档案。

| 整包预设 | O | C | E | A | N | 特征 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `moderate`（默认） | .20 | .30 | .15 | .25 | −.15 | 非零温和基线 |
| `balanced` | 0 | 0 | 0 | 0 | 0 | 中性参考（显式） |
| `resilient` | .3 | .7 | .5 | .4 | −.8 | 正向、不易失稳 |
| `reactive` | .2 | −.4 | .3 | −.3 | .9 | 负性反应强 |
| `steady` | −.2 | .8 | .1 | .6 | −.4 | 稳定、低波动 |
| `sensitive` | .8 | −.2 | −.3 | .7 | .6 | 开放、情感敏感 |

全部 63 个向量写在 `src/persona.ts` 的一张 `PERSONAS` 表里；🟢/🟡/🔴 证据等级写在注释里，代码里不编码为运行时分类。`name` 只是显示标签、在内核中没有权重——插件绝不从名字推断真人的 Big Five。角色权重与完整形容词证据表见 `src/persona.ts`。

方向性映射：Extraversion 抬高正性基线，Neuroticism 抬高负性基线并减慢恢复，Agreeableness 轻微偏置 trust/anger。睡眠时间常数是物种典型值，**不**随人格重参数化。

---

## 8. 架构与模型

### 8.1 证据纪律

每个机制都用有具名构念依据的形式表达。这里区分两件事，绝不混为一谈：

1. **结构锚定**——机制的数学**形式**遵循某个构念（指数生存律、自发恢复曲线、竞争风险抽样、活动依赖的稳态速率、带宽上限）。这才是科学主张。
2. **系数标定**——形式里的每个数字都是工程选择，有时只是跨尺度类比（把实验室分钟复用到对话时钟）。🔴/🟡 标记这些，只有 🟢 表示文献支持的方向或常数。

| 构念 | 位置 | 锚点 | 标定部分 |
| --- | --- | --- | --- |
| 情绪几何 + 双相衰减 | `src/core/**` | Plutchik/Russell；Verduyn 2009 | 半衰期、耦合、增益 |
| 双过程睡眠 | `src/core/**` | Daan/Beersma/Borbély 1984 | 振幅、时钟 |
| 线性 mood drift | `src/core/**` | Jangraw 2023 | 下限、活动门控、斜率外推到小时 |
| 相位自稳 | `src/bridge/adapter.ts` | 无（稳定性规则） | 72 h 半衰期 |
| cron 补投 | `src/events.ts` | 无（投递规则） | 60 分钟宽限 |
| EMA 自评 | `src/bridge/**` | Stone & Shiffman 1994 | 离散增量、无损路径 |
| 重复报告去重 | `src/bridge/**` | 无（I/O 卫生，非习惯化） | ρ、2h 窗口 |
| 评价重评（先行 + 事后） | `src/core/**`、`adapter.ts` | Gross 1998/2002；Ochsner 2002 | 衰减强度、恢复比例 |
| PRC + masking | `src/bridge/**` | Khalsa 2003；Aschoff 1960；Mrosovsky & Hattar 2003 | 幅度、授时权重 |
| 离散时间危险率 | `src/events.ts` | Jenkins 2005；Cox 1972 | `probability`←h 映射 |
| 习惯化恢复 / 竞争风险 | `src/events.ts` | Thompson & Spencer 1966；Luce 1959 | τ、组内危险分配 |
| 活动依赖稳态 | `src/bridge/activity.ts` | Daan 1984；Tononi & Cirelli 2003；Vyazovskiy 2011 | τw 倍率；不注入第二剂量 |
| 报告带宽上限 | `src/bridge/**` | 无（纯 I/O 限制） | 上限 = 3 |
| 关系 / 依恋 | `src/bridge/relation.ts` | Fiske 1992；Brennan 等 1998；Bartholomew & Horowitz 1991 | 标签→模型、0..1 归一化 |
| 披露 / 支持 / 威胁 | `src/bridge/relation.ts` | Altman & Taylor 1973；Collins & Miller 1994；Cohen & Wills 1985；Eisenberger 2003 | 增量、缓冲上限 |
| 表达 / 模态 | `src/messages.ts`、`src/modality.ts` | Gross & John 2003；Butler 2003；Fitzsimons & Kay 2004；Coyle & Carmichael 2019；An 2018 | 仅定性建议；无系数 |
| 年龄 / 性别先验 | `src/core/config.ts` | Carstensen 1993/2003；Reed 等 2014；Gross 等 1997；Costa 1987；Tamres 2002；Ando 2014 | 对负性基线/增益/恢复做极小且有界的调整；🟢 方向、🔴 幅度 |

可选的 `age`/`sex` 是**群体级情绪先验**，仅供参考。方向来自积极效应文献（年长者报告的强烈负性情绪更少、重评随年龄增多），但年龄对情感的直接效应很小（方差 <1%），性别差异也小、受中介与文化调节。因此实现把每处调整限制在 10–20% 以内、不碰睡眠常数与情绪几何，且默认**未设置 = 无效应**。它不对任何个体下结论，也不会作为身份或角色文本写进提示词。

角色人格可携带符合原著的 `sex` 作为**默认值**（如 `daiyu` → female）。优先级为
**显式 agent 配置 > 显式全局配置 > 人格默认值 > null**。显式设置 `sex: null` 表示"不应用先验"，会覆盖人格默认值；`config_query` 会用 `(from persona)` 标注来源。人格带出的先验不会被持久化成显式配置，因此切换人格不会残留旧先验。

三处 "top-3" 上限是给聊天模型的**输入带宽限制**，不是工作记忆容量，也**不是**"人一次最多三种情绪"的主张。
随机事件只决定**是否/何时**产生输入；一旦产生就与其他输入走同一路径。**关系机制的文献全部来自人类被试**——
借用结构与方向是设计先验，不声称模型拥有依恋系统；刻意不实现语言风格匹配（Niederhoffer & Pennebaker 2002）。

### 8.2 每轮唯一一次状态转移

```
宿主轮次 → applyTurn()〔配置 + 日程上下文 + 可选事件 roll〕
        → PsycheInput[] → adapt() → 一次 core.step() → 冻结的 BridgeOutput → 渲染
```

`src/turn.ts` 是唯一的宿主编排点。`advance()` 是内核唯一可调用的状态转移：四个门控、把同轮重评作为先行门控（单独上报则作为恢复请求）、在配置**副本**上平移昼夜峰值、调节 τwake 并按活动门控静息漂移斜率、缓慢相位自稳、抑制睡眠段双重恢复、只跑一次 `step()`、加入仅用于显示的 masking、冻结快照。两个钩子、全部工具与 `/psyche` 都走 `applyTurn()`；调用方不直接写内核状态或事件账簿。`replay()`（`src/bridge/replay.ts`）把一串轮次送进同一个 `advance()` 并返回冻结轨迹——纯净且确定性，因此 S 单调、drift/摩擦有界、向基线松弛、相同输入得相同轨迹等规律都可机器检验。这是**内部一致性**，不验证与真人体验的对应。

**可选的宿主结果信号**（`hostSignalsEnabled`，默认关闭）：开启后，两个生产者钩子 `after_tool_call` 与 `message_sent` 只读取宿主的结构化结果标志——工具调用的 `error` 与投递的 `success`——并在内存中缓冲。下一次提示词构建步骤按 toolCallId/messageId 去重（有界账簿）、封顶剂量，然后把它们作为普通 `affectDelta` 输入，与 cron 事件送进**同一个** `applyTurn()` 批次。失败映射为轻度负性情绪，成功映射为微弱期待；剂量都是很小的工程值，不是实测效应。绝不读取消息文本、工具参数或结果，模型也无法打开这个开关。这让真实交互结果到状态之间形成闭环，而不引入第二套数学；重启可能丢失少量缓冲信号，对弱信号而言可以接受。

`/psyche diagnostics` 会显示这些结果信号的有界内存审计记录：类型、映射剂量、时间与消费/去重状态；绝不记录 id、文本或人格。该视图只读，不注入模型提示词，也不持久化。插件不保存对话或事实记忆——那属于 OpenClaw 的 memory-core；本层只记录结构化事件如何改变了内在状态。

### 8.3 输入契约（`PsycheInput`）

| 类型 | 载荷 | 角色 |
| --- | --- | --- |
| `affectDelta` | 离散增量 + `source` | `psyche_feel` 与 cron 增量的无损路径 |
| `zeitgeber` | `light`/`exercise`/`meal`/`social`，强度 | 仅授时线索；相位与 masking 是两条独立通道 |
| `sleepState` | `asleep`/`awake` | 选择过程 S 的模式 |
| `dose` | 有符号 `sleep` | 一次性稳态输入；睡眠段的负向缓解被抑制 |
| `output` | `runId`、文字/语音/表情/媒体计数 | 输出回流的唯一通道，不携带语义内容 |
| `regulation` | `reappraisal`/`suppression`、`strength` | 门控本轮冲动或缓和已形成压力 / 只改表达 |
| `relationDefine`/`Event`/`Select`/`Remove` | `partnerId`、模型、方向、事件 | 按对象状态，只产生合法脉冲 |

这里刻意**没有**"文本→情绪"推断——这是产品边界，不是经验主张。情绪变化只能显式上报或由 cron 事件提供。

`adapt()` 的四个门控：**归一**（清洗增量、限幅 −1..1、最多 3 项、只接受显式自评）；**重复去重**（2 小时内重复上报按 ρ^(n−1) 折扣，ρ=.6；一轮多种情绪则免减——I/O 卫生，非习惯化）；**时间双通道**（zeitgeber 通过 PRC 移动昼夜相位，交叉点是**内源**体温最低点≈05:00 且随累计相位移动；权重光照 1/运动 .6/进餐 .3/社交 .2，偏移限 ±4 h；光照/运动/进餐施加最多 8 点的仅显示 masking；此处从不写 `S`；线索只在槽位**开始时**触发；累计相位缓慢回归零，固定每日线索不会把昼夜相位推到 ±4 h 上限；清醒活动在配置副本上调节 τwake 并门控静息漂移斜率，S 只有一个漂移律）；**关系**（按对象维护 Fiske 模型与 ECR 双维度；`support` 提升带半衰期的可用性状态，对本轮及后续负性脉冲缓冲，绝不产生情绪抬升；回避只改表达）。

### 8.4 模型方程

情绪——相对静态基线的快慢相衰减、独立阻尼脉冲、轮环耦合：

```
fᵢ = lᵢ − logit(bᵢ) − sᵢ ;  λ_fast = ln2/(hᵢ·fastRatio), λ_slow = ln2/(hᵢ·slowRatio)
fᵢ ← relax(fᵢ,0,λ_fast,Δt) ;  sᵢ ← relax(sᵢ,0,λ_slow,Δt)
g(u) = tanh(k·u)/tanh(k) ;  Wᵢᵢ=1, Wᵢⱼ=coupling·cos(θᵢ−θⱼ) ;  Δlⱼ=gain·g(uᵢ)·Wᵢⱼ
```

心境漂移是有界的读出投影（从不作为变化的 logit 基线），依状态而变：

```
清醒：drift ← clamp(drift − driftPerHour·stimulation·Δt, driftFloor, 0)
睡眠：drift ← drift · 2^(−Δt / sleepRecoveryHalfLifeHours)
两者：drift ← clamp(drift + moodRecovery·Σ g(uᵢ)·valenceᵢ, driftFloor, 0)
      intensityᵢ = sigmoid(lᵢ + driftGain·drift·valenceᵢ)
```

`stimulation` 仅在可观测的 `rest` 时为 1；交互活动将其压到 1 以下，宿主在配置副本上应用。`driftFloor`（默认 −0.35 🔴）防止分钟级实验斜率被外推成整天 −1 触底；只有界是工程选择，线性形式仍来自文献。

cron 事件有 60 分钟补投窗口：07:30 首次上线仍会掷一次 07:00 的事件，且只掷一次。去重键是 cron 目标分钟，不是 hook 的墙上时钟。

`coreAffect` 是强度加权的情绪环质心，用**基线加权**的锚点均值中心化，因此静息状态精确读为 `(0, 0)`——效价与唤醒表示相对该人格中性点的偏离；没有额外的 V 形项。

困倦 / 烦躁：

```
S ← relax(S, target, 1/τ, Δt) ;  sleepiness = clamp(S − amplitude·cos(2π(hour−peak)/24), floor, ceiling)
friction ← relax(friction,0,ln2/halfLife,Δt) ;  friction ← saturate(friction,dose,100,scale)
```

正的 `output`/`dose` 压力经 `saturate` 进入；masking 仅影响显示。清醒活动在配置副本上调节 τwake；只有 `kind=sleep` 切到 τsleep 恢复律。烦躁 `dose` 由宿主从输出计数换算，内核从不接触文字/语音/表情/媒体单位。

### 8.5 持久化

`AgentState` v4 存放在宿主的 `agent:<agentId>` 键下。写入按智能体缓存、合并与串行化；`agent_end` 等待最后一次写入落定。runId 原子认领并持久化。存储记录读取时规范化。桥接运行时 v4 保存相位（偏移 + 衰减锚点）、重复计数、支持可用度与按对象的关系状态，使所有门控可跨重启延续。

---

## 9. 注入的提示词

所有面向模型的文案集中在 `src/messages.ts`；`src/injection.ts` 只渲染冻结快照。每一段都有三档：**lean** 是裸提示，**standard** 加简短规则，**max** 加强约束。这同样适用于按行的用法规则（`LINE_RULES`）和十个 `ENERGY_LINES`，因此即使行为段落被裁剪，规则依然可见。

```text
<psyche-flow>

<按档位选择的信任守卫>

<data>
It is <weekday> <HH:mm> (<timezone>). Activity: <活动>
Today: <事件>; …        Next: <日程>; …     （为空时整行省略）
</data>

Mood: <强度≥0.12 的前几种情绪，最多三个，faint/moderate/marked/strong> <档位规则>
Friction: <mild|noticeable|strong|high> <档位规则>          （仅 ≥15）
<精力行> <档位规则>
<按档位的总行为规则 + 人格有明显特征时的气质风格提示>
</psyche-flow>
```

- 守卫只否定内层 `<data>` 包装；心情/烦躁/精力行是智能体自身状态。每档都以高风险终端命令覆盖规则结尾；`max` 额外加了回复级约束（回复要简短、本块内容不变成对他说的话）。
- `<data>` 内自由文本经过 HTML 转义，闭合标签无法逃出该区域。
- `regulation` 改变行为后缀（`reappraisal` → 平实描述，`suppression` → 克制简短）。
- 气质提示由当前 Big Five 向量生成（例如 `curious, dependable`），按强度分级措辞（`emotionally reactive` 强于 `sensitive`），lean/standard/max 分别显示 1/2/3 个特质；只是风格提示，当前人格仅供参考，不会渲染进提示词。
- 关系 / 模态行是可选风格提示；当前对象追加一行简短表达风格。
- 超过档位字符上限时，先收缩数据区（日程 → 事件 → 上下文），再整体丢弃行；骨架永不截断，失败即关闭。

---

## 10. 验证

```bash
npm run verify                        # 构建 + 全部单元测试
node scripts/register-smoke.mjs       # 验证注册的钩子与工具
openclaw plugins inspect psyche-flow --runtime --json
```

`inspect` 应显示 `hookNames` 包含 `before_prompt_build`、`agent_end`，以及开启 `hostSignalsEnabled` 时的 `after_tool_call` 与 `message_sent`，还有十个工具。

### 10.1 验证边界

测试只检查**内部一致性**：转移纯净、取值有界、睡眠压力单调、向基线松弛、同输入同轨迹、清洗器与工具/清单契约。它**不**证明外部有效性——即注入的状态是否真的让模型语气或行为朝预期方向变化。所有科学系数都是工程标定；文献锚定的是形式与方向，不是 AI 的参数值。

可供未来 A/B 检验的可证伪假设（尚未验证）：

1. 相同提示词下，显示困倦高时回复比困倦低时更短。
2. 烦躁高时措辞更直接、少铺陈，且不会把数值说出口。
3. 同轮调用 `psyche_regulation` 重评后，负性词比例低于不调用工具的对照。
4. 内容相同时，亲密的共有关系比市场关系更多使用包含式“我们”。
5. 明显的喜悦脉冲后，下一条回复的积极词比例高于无脉冲对照。

需要用固定 transcript、随机顺序并报告效应量来跑这些实验。在此之前，请把本插件当作**状态模拟器**，而不是经过验证的人格模型或临床工具。

---

## 11. 故障排查

| 现象 | 处理 |
| --- | --- |
| 没有注入、没有工具 | 智能体不在白名单：把 id 加入 `whitelist` 或设 `allSessions: true`；保持 `trustHostSender: true` 以继承宿主 allowlist。 |
| `Plugin entry is outside its captured source package` | 安装打包产物，不要用 `--link` |
| 钩子未生效 | 授予 `allowPromptModification` 与 `allowConversationAccess` |
| 设置面板为空 | 检查 `inspect` 是否有 `configSchema`；没有则重装 |
| 代码改动无效 | 重新构建、打包并安装 |
| `psyche_config_set` 拒绝补丁 | 模型补丁用 `personality/affect/sleep/friction`，情绪变化用 `psyche_feel` |
| `scope=global` 被拒绝 | 智能体不在白名单——白名单是唯一门槛 |

---

MIT — 见 [LICENSE](LICENSE)。作者 [aaalittlecloud](https://github.com/aaalittlecloud/openclaw-psyche-flow)。
