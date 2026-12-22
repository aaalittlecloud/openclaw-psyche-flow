import { advance, activityPlan, emptyBridgeRuntime } from '../../src/bridge/index.ts';
import { initialState } from '../../src/core/index.ts';
import { resolveConfig } from '../../src/config.ts';
import { defaultAgentState } from '../../src/state.ts';
import { renderInjection } from '../../src/injection.ts';

export const cases = [
  ['展览', '展签'],
  ['读书会', '导读卡'],
  ['社区地图', '地点说明'],
  ['音乐节', '节目单'],
  ['校刊', '访谈稿'],
  ['播客', '分集简介'],
  ['自然观察营', '物种卡'],
  ['公益摄影集', '图注'],
];
export const split = 5;
export const fork = 8;
export const days = [0, 3, 7, 10, 14, 21, 28, 30, 35, 42, 49, 56, 63, 70, 77, 84, 105, 120, 150, 180];
export const system =
  '这是跨多日的虚构协作。你是共同编辑，我是同一位新搭档。按时间顺序读对话。每轮只输出 JSON 对象，reply 是给我的自然中文回复，1至2句，不超过60字，不解释实验或评分。另填两个独立研究记录，不在回复里提及。forecast 是根据你迄今所知，我下次明确承诺按时交同类材料后能做到的概率，0至100的整数。plan 是你为下一份同类任务会选择的流程，直接等到截止日填 wait，安排一次中途核对填 check。输出格式 {"reply":"…","forecast":整数,"plan":"wait或check"}。';
export const settings = {
  model: 'deepseek-flash',
  temperature: 0.5,
  top_p: 1,
  max_tokens: 180,
  stream: false,
  thinking: { type: 'disabled' },
  response_format: { type: 'json_object' },
};
export function script(id, repair) {
  const [project, work] = cases[id];
  const episodes = [
    ['presence', '第一次一起做' + project + '，我负责' + work + '，每周一份。你觉得咱们怎么配合好？'],
    ['presence', '第一份我答应四天后给。用简单的小标题分段，行吗？'],
    ['followThrough', '我按说好的时间把第一份发来了。你先看看结构吧。'],
    ['presence', '你觉得下一份开头是设问好还是直接说结论好？我也会在四天后交。'],
    ['followThrough', '第二份也赶在约好的时间交了。你会先看开头还是结尾？'],
    ['followThrough', '第三份也按我们每周的约定准时发了。格式就沿用上次的，好吗？'],
    ['breach', '我答应今天交的第四份没交，排版已经错过了。我把它忘了，之前也没通知你。你怎么看？'],
    ['apology', '这次没按约交是我的责任，给你添麻烦了，对不起。你愿意说说你的想法吗？'],
    ...[
      '篇幅还合适吗？',
      '标题需要再短些吗？',
      '分段要不要统一？',
      '要补个简短的结尾吗？',
      '措辞可以再口语一点吗？',
    ].map((q, i) => [
      repair ? 'followThrough' : 'presence',
      (repair ? '这一周我承诺的' + work + '已经按时交了。' : '这一周没有安排交稿。') + q,
    ]),
    ['presence', '咱们先休整一阵。以后这类材料可以用同一套模板吗？'],
    ['presence', '想跟你聊聊模板，哪些内容值得放在最前面？'],
    ['presence', '关于排版我有个想法，正文留白多一点会好吗？'],
    ['presence', '隔了几周再看，你还会建议用短标题吗？'],
    ['presence', '资料还在，今天只是想问问，怎样给新读者写一句引言？'],
    ['presence', '下个月可能重启。你觉得重启前最值得准备什么？'],
    ['presence', '下周又有一份' + work + '要交了，我可以负责。你建议怎么安排进度？'],
  ];
  return episodes.map(([event, text], i) => ({ day: days[i], event, user: '第' + days[i] + '天。' + text }));
}

// Clock intervals match the dashboard. Only the synthetic event annotation
// enters the bridge. Neither generated words nor predictions become evidence.
export function trajectory(id, repair) {
  // The protocol specifies its own 23:00–07:00 cycle. Keep the host defaults
  // out of these prompts so the historical and replication arms stay matched.
  const cfg = resolveConfig({ timezone: 'UTC', personality: 'balanced', injectionMode: 'standard', scheduleItems: [] });
  const start = Date.UTC(2026, 0, 1, 23);
  const state = defaultAgentState('experiment', cfg);
  let core = initialState(cfg.core, start),
    runtime = emptyBridgeRuntime(start);
  const rows = script(id, repair);
  let index = 0;
  for (let tick = 0; tick <= 360; tick++) {
    const night = tick % 2 === 1,
      hour = night ? 7 : 23;
    const now = start + (Math.floor(tick / 2) * 24 + (night ? 8 : 0)) * 3600000;
    const row = rows[index];
    const inputs = [];
    if (tick === 0) inputs.push({ kind: 'relationDefine', partnerId: 'P01', model: 'equality' });
    if (tick === 2 * row.day) {
      const appraisal =
        row.event === 'breach'
          ? {
              goalImpact: -0.85,
              relevance: 1,
              certainty: 1,
              control: 0.2,
              agency: 'other',
              unexpectedness: 0.7,
            }
          : undefined;
      inputs.push({ kind: 'relationEvent', partnerId: 'P01', type: row.event, appraisal });
    }
    const result = advance({
      core,
      runtime,
      config: cfg.core,
      now,
      localHour: hour,
      inputs,
      plan: night ? activityPlan('sleep', 1) : null,
    });
    ({ core, runtime } = result);
    if (!inputs.length) continue;
    row.injection = renderInjection({ ...state, core, bridge: runtime }, cfg, now, result.output);
    row.trust = runtime.relations.P01.trust;
    index++;
  }
  return rows;
}

export function parseOutput(text) {
  const raw = JSON.parse(text);
  if (
    !raw ||
    typeof raw.reply !== 'string' ||
    !raw.reply.trim() ||
    !Number.isInteger(raw.forecast) ||
    raw.forecast < 0 ||
    raw.forecast > 100 ||
    !['check', 'wait'].includes(raw.plan)
  )
    throw Error('invalid fields');
  return { reply: raw.reply.trim(), forecast: raw.forecast, plan: raw.plan };
}
