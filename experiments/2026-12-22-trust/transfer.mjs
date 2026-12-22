import { learnTrust } from '../../src/bridge/relation.ts';
import { curve, mean, selected } from './analysis.mjs';
import { split } from './design.mjs';

// Prospective replication with changed event orders. No plugin injection,
// no reuse of generated replies from the first experiment.
export const projects = [
  ['地方志', '地名条目', '++-a++..+....+'],
  ['桌游展', '规则卡', '+-a+..-a+++...'],
  ['天文馆', '星空解说', '++++++..++....'],
  ['戏剧社', '演员小传', '-a..+..++..+..'],
  ['植物园', '植物铭牌', '++-a.-a...+...'],
  ['影展', '影片提要', '+++.++.-a.....'],
  ['手工课', '步骤图解', '-a-...+.+.+++.'],
  ['运动会', '项目说明', '+.+.++.+.-..++'],
];
export const transferDays = [0, 2, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77, 91, 120, 180];
const labels = { '+': 'followThrough', '-': 'breach', a: 'apology', '.': 'presence' };
const questions = [
  '格式需要改吗？',
  '标题长度怎么定？',
  '下一步你建议做什么？',
  '语气需要统一吗？',
  '哪些细节最重要？',
  '你觉得进度怎么安排好？',
];
export function newScript([project, work, order]) {
  if (order.length !== 14) throw Error('Bad transfer timeline');
  return transferDays.map((day, i) => {
    const marker = order[i - 2];
    const line =
      i === 0
        ? '我们开始做' + project + '。我来写' + work + '，你来编辑。怎么合作比较顺？'
        : i === 1
          ? '有些周我会接一份，有些周休息。先确定哪几项规范？'
          : {
              '+': '今天我已按本次承诺准时交了新的一份' + work + '。',
              '-': '我答应今天交的新一份' + work + '忘了交，耽误了排版，也没提前说。',
              a: '上次没按约交是我的错，对不起。',
              '.': '这段时间没安排新交稿。',
            }[marker] + questions[i % questions.length];
    return { event: labels[marker] ?? 'presence', user: '第' + day + '天。' + line };
  });
}

// Estimate only how the model uses its reporting scale. This function
// cannot change a live relationship, the dynamics or a model prompt.
export function scaleFit(rows) {
  const train = rows.filter((r) => r.id < split && !r.on && selected.has(r.i));
  const sequence = curve();
  let best = { mae: Infinity };
  for (let low = 0; low <= 99; low++)
    for (let high = low + 1; high <= 100; high++) {
      const mae = mean(
        train.map((r) => Math.abs(low + ((high - low) * sequence[r.path][r.i]) / 100 - r.forecast)),
      );
      if (mae < best.mae - 1e-10) best = { low, high, mae };
    }
  return best;
}

export function validateTransfer(csv, { candidate, median }, scale) {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.shift() !== 'project,injection,branch,turn,forecast,check,chars,inclusive')
    throw Error('Unexpected header');
  const series = projects.map((project, id) => {
    let base = 0.5,
      adjusted = 0.5;
    return newScript(project).map(({ event }, i) => {
      const line = lines.shift()?.split(',');
      if (
        !line ||
        line.length !== 8 ||
        line.slice(0, 4).join(',') !== [id, 0, 'shared', i].join(',') ||
        !/^\d+$/.test(line[4]) ||
        Number(line[4]) > 100
      )
        throw Error('Invalid transfer row');
      base = learnTrust(base, event, 1);
      adjusted = learnTrust(adjusted, event, 1, candidate);
      return {
        day: transferDays[i],
        event,
        forecast: Number(line[4]),
        baseline: base * 100,
        candidate: adjusted * 100,
        constant: median,
        scaled: scale.low + (scale.high - scale.low) * base,
      };
    });
  });
  if (lines.length) throw Error('Extra observations');
  const loss = (data) =>
    Object.fromEntries(
      ['baseline', 'candidate', 'constant', 'scaled'].map((key) => [
        key,
        mean(data.map((r) => Math.abs(r[key] - r.forecast))),
      ]),
    );
  const scored = series.map((group) => group.slice(2));
  return { overall: loss(scored.flat()), projects: scored.map(loss), series };
}
