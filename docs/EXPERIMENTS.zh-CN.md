# 验证与实验

[English](EXPERIMENTS.md) · [使用指南](../README.zh-CN.md) · [实验图表](https://aaalittlecloud.github.io/openclaw-psyche-flow/lab-zh.html#research)

**先看结论**　宿主测试检查状态是否重复注入。盲评检查人们可能更喜欢哪种回复。两者分开报告，当前证据不足以断言陪伴对话更自然。

## 运行检查

在源码目录执行 `npm ci` 安装锁定的依赖。下列检查无需模型密钥。

| 命令 | 检查内容 |
| --- | --- |
| `npm run verify` | 构建插件和展示页，检查类型，运行单元测试 |
| `node scripts/register-smoke.mjs` | 在模拟宿主中检查钩子、工具和命令注册 |
| `npm run test:host` | 将打包产物加载到本地 OpenClaw，检查同一会话的三轮模型请求 |

### 长会话中的状态快照

在 OpenClaw 2026.12.17 嵌入模式下启用[分离模式](REFERENCE.zh-CN.md#1-配置)。本机模拟端点接收 OpenAI 兼容的 Chat Completions 请求。每轮使用不同的时区，便于检查快照是否更新。带标记的用户消息用于确认对话历史连续。

| 轮次 | 可见用户轮数 | 快照时区 | 静态规则 | 系统状态块 | 其他消息中的状态块 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | UTC | 1 | 1 | 0 |
| 2 | 2 | Asia/Shanghai | 1 | 1 | 0 |
| 3 | 3 | Europe/Paris | 1 | 1 | 0 |

脚本通过 `tar` 解包 `npm pack` 产物，在 `reports/local-host-*/` 下保存独立配置和 `block-counts.json`。检查范围限于本机嵌入模式，不涵盖安装命令、网关或远程提供方。

## 如何看待实验结果

- **回复偏好**　25 个场景中，提示调整后的净偏好为 +0.095，95% 区间为 [−0.045, +0.230]。不能据此断言减少了套话。
- **关系模拟**　留出数据中，拟合参数的平均绝对误差为 7.46 个百分点，高于常数基线的 6.16。保留原有工程参数。

盲评隐藏版本标签，让评阅者独立比较 A、B 两段回复。插件不会收集用户评分。图表只读取随网页发布的汇总数字。

[实验归档与复算脚本](https://github.com/aaalittlecloud/openclaw-psyche-flow/tree/f478fca9099859faf1d4c0744465eca327e69961/experiments) 与 [完整方法](https://github.com/aaalittlecloud/openclaw-psyche-flow/blob/f478fca9099859faf1d4c0744465eca327e69961/docs/EXPERIMENTS.zh-CN.md) 固定在 `f478fca`。复算请在该版本按各实验的 README 操作。
