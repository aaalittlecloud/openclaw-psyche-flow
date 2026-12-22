import { EMOTION_IDS } from '../src/core/index.ts';
import { verifyTrace, withoutInputs, MAX_TRACE_BYTES } from '../src/trace.ts';
import { advance } from '../src/bridge/index.ts';
import { demo, relationshipDemo } from './demo.mjs';

const $ = (id) => document.getElementById(id);
const text = (id, value) => {
  $(id).textContent = value;
};
const names = ['喜悦', '信任', '恐惧', '惊讶', '悲伤', '厌恶', '愤怒', '期待'];
const colors = ['#ffcf68', '#65e4c4', '#bd9aff', '#ff9ed5', '#72adff', '#b9cf77', '#ff806e', '#63d4ff'];
const labels = Object.fromEntries(EMOTION_IDS.map((id, i) => [id, names[i]]));
const words = {
  appraisal: '认知评价',
  breach: '失约',
  apology: '道歉',
  followThrough: '履约',
  prompt: '提示构建',
  report: '模型上报',
  output: '输出结算',
  self: '自报',
  cron: '定时事件',
  host: '宿主信号',
  stressDose: '压力上报',
  regulation: '情绪调节',
  reappraisal: '认知重评',
  suppression: '表达抑制',
  relationDefine: '建立或更新关系',
  relationSelect: '切换对象',
  relationRemove: '移除关系',
  support: '获得支持',
  disclosure: '相互倾诉',
  presence: '陪伴',
  conflict: '冲突',
  rejection: '拒绝',
  affection: '表达好感',
  sleepState: '睡眠模式',
  sleepDose: '睡眠压力增加',
  sleepRelief: '睡眠压力缓解',
  dose: '日程脉冲',
  sleepTarget: '睡眠目标',
  asleep: '睡眠',
  awake: '清醒',
  affectRecovery: '负性情绪恢复',
  zeitgeber: '授时线索',
  light: '光照',
  meal: '进餐',
  exercise: '运动',
  social: '社交',
};
const word = (k) => (Object.hasOwn(words, k) ? words[k] : String(k));
const num = (n, d = 3) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const signed = (n) => (n >= 0.0005 ? '+' : '') + (Math.abs(n) < 0.0005 ? '0.000' : num(n));
const pad = (n) => String(n).padStart(2, '0');
const clock = (f) => {
  const minutes = Math.floor(f.input.localHour * 60 + 1e-6);
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
};
const deltas = (d) =>
  Object.entries(d)
    .map(([id, v]) => (labels[id] ?? id) + ' ' + signed(v))
    .join(' · ');
function describe(item) {
  switch (item.kind) {
    case 'affectDelta':
      return word(item.source) + ' / ' + deltas(item.deltas);
    case 'affectSet':
      return deltas(item.deltas);
    case 'appraisal':
      return (
        '目标影响 ' + signed(item.appraisal.goalImpact) + ' · 重要性 ' + num(item.appraisal.relevance, 2)
      );
    case 'relationEvent':
      return word(item.type) + ' × ' + num(item.intensity ?? 1, 2);
    case 'regulation':
      return word(item.strategy);
    case 'stressDose':
      return '压力 ' + num(item.level, 2);
    case 'output':
      return (
        '文字 ' + item.text + ' · 语音 ' + item.voice + ' · 表情 ' + item.sticker + ' · 媒体 ' + item.media
      );
    case 'outputDose':
      return '睡眠压力剂量 ' + num(item.sleep, 2) + ' · 烦躁剂量 ' + num(item.friction, 2);
    case 'sleepTarget':
    case 'sleepState':
      return word(item.mode);
    case 'zeitgeber':
      return word(item.type);
    default:
      return (
        word(item.kind) +
        (item.points != null ? ' ' + num(item.points) : item.strength != null ? ' ' + num(item.strength) : '')
      );
  }
}

let archive, frames, index, timer, series, limit, plotBounds;
const hidden = new Set();
function setupSeries() {
  const mode = $('mode').selectedIndex;
  series =
    mode === 0
      ? EMOTION_IDS.map((id, i) => [names[i], (r) => r.output.core.intensities[id]])
      : mode === 1
        ? [
            ['睡眠压力', (r) => r.core.S],
            ['显示困倦', (r) => r.output.displaySleepiness],
            ['烦躁', (r) => r.core.friction],
          ]
        : [
            ['累积压力', (r) => r.runtime.load],
            ['支持缓冲', (r) => r.runtime.supportBuffer],
            ['亲密度', (r) => r.output.relation?.closeness],
            ['关系信任', (r) => r.output.relation?.trust],
            ['紧张度', (r) => r.output.relation?.strain],
          ];
  limit = mode === 1 ? 100 : frames.every((r) => series.every(([, get]) => (get(r) ?? 0) <= 0.5)) ? 0.5 : 1;
  hidden.clear();
  $('legend').replaceChildren();
  series.forEach(([label], i) => {
    const b = document.createElement('button');
    b.innerHTML = '<i class="dot" style="--c:' + colors[i] + '"></i>' + label;
    b.setAttribute('aria-pressed', 'true');
    b.onclick = () => {
      if (hidden.has(i)) hidden.delete(i);
      else if (hidden.size < series.length - 1) hidden.add(i);
      b.setAttribute('aria-pressed', String(!hidden.has(i)));
      draw();
    };
    $('legend').append(b);
  });
}

// SVG markup below uses only local constants and numeric coordinates.
function draw() {
  const el = $('plot'),
    w = Math.max(240, el.clientWidth),
    h = el.clientHeight || 238;
  const left = 31,
    right = w - 19,
    top = 16,
    bottom = h - 30;
  plotBounds = { left, right };
  const x = (i) =>
    frames.length === 1 ? (left + right) / 2 : left + (i / (frames.length - 1)) * (right - left);
  const y = (v) => bottom - (v / limit) * (bottom - top);
  let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="按帧排列的状态曲线">';
  for (let n = 0; n <= 5; n++) {
    const v = (limit * n) / 5,
      py = y(v);
    svg +=
      '<path d="M' +
      left +
      ' ' +
      py +
      'H' +
      right +
      '" stroke="#2a3646" stroke-dasharray="3 4"/><text x="0" y="' +
      (py + 4) +
      '">' +
      v +
      '</text>';
  }
  const ticks = Math.min(frames.length, Math.max(2, Math.floor(w / 88)));
  for (let t = 0; t < ticks; t++) {
    const i = ticks === 1 ? 0 : Math.round((t * (frames.length - 1)) / (ticks - 1));
    svg +=
      '<text text-anchor="middle" x="' +
      x(i) +
      '" y="' +
      (h - 5) +
      '">' +
      (framesSpan() > 86400000
        ? 'D' + Math.floor((archive.frames[i].input.now - archive.frames[0].input.now) / 86400000)
        : clock(archive.frames[i])) +
      '</text>';
  }
  archive.frames.forEach((f, i) => {
    if (f.checkpoint)
      svg += '<path d="M' + x(i) + ' 4V' + bottom + '" stroke="#ffcf68" stroke-dasharray="4 5"/>';
    if (f.input.inputs.length)
      svg += '<circle cx="' + x(i) + '" cy="' + (bottom + 7) + '" r="2" fill="#8294ad"/>';
  });
  svg += '<path d="M' + x(index) + ' 5V' + (bottom + 8) + '" stroke="#ccf7ef" opacity=".72"/>';
  series.forEach(([, get], j) => {
    if (hidden.has(j)) return;
    let d = '',
      pen = false,
      partner;
    frames.forEach((r, i) => {
      const v = get(r),
        id = r.output.relation?.partnerId;
      if (archive.frames[i].checkpoint || ($('mode').selectedIndex === 2 && j >= 2 && id !== partner))
        pen = false;
      partner = id;
      if (!Number.isFinite(v)) {
        pen = false;
        return;
      }
      d += (pen ? 'L' : 'M') + x(i) + ' ' + y(v);
      pen = true;
      if (i === index)
        svg +=
          '<circle cx="' +
          x(i) +
          '" cy="' +
          y(v) +
          '" r="4.5" fill="' +
          colors[j] +
          '" stroke="#101722" stroke-width="2"/>';
    });
    svg +=
      '<path d="' +
      d +
      '" fill="none" stroke="' +
      colors[j] +
      '" stroke-width="2.1" stroke-linejoin="round"/>';
  });
  el.innerHTML = svg + '</svg>';
}

function drawPlane() {
  const points = frames.map((r) => r.output.core.coreAffect);
  const scale = Math.max(
    0.1,
    Math.ceil(Math.max(...points.flatMap((p) => [Math.abs(p.valence), Math.abs(p.arousal)])) * 10) / 10,
  );
  const xy = (p) => [150 + (92 * p.valence) / scale, 119 - (92 * p.arousal) / scale];
  const here = points[index],
    [x, y] = xy(here);
  let svg =
    '<svg viewBox="0 0 300 239" role="img" aria-label="效价唤醒轨迹"><g fill="none" stroke="#344355">';
  for (const r of [23, 46, 69, 92]) svg += '<circle cx="150" cy="119" r="' + r + '" stroke-dasharray="2 4"/>';
  svg +=
    '<path d="M150 22V216 M52 119H248"/></g><g text-anchor="middle"><text x="150" y="13">高唤醒</text><text x="150" y="235">低唤醒</text><text x="26" y="123">不愉快</text><text x="274" y="123">愉快</text><text x="265" y="227">±' +
    num(scale, 1) +
    '</text></g>';
  const start = Math.max(
    0,
    archive.frames.slice(0, index + 1).findLastIndex((f) => f.checkpoint),
  );
  const tail = points
    .slice(start, index + 1)
    .map((p) => xy(p).join(','))
    .join(' ');
  svg += '<polyline points="' + tail + '" stroke="#6ce5c8" stroke-width="1.6" opacity=".65" fill="none"/>';
  points.slice(start, index).forEach((p) => {
    const [px, py] = xy(p);
    svg += '<circle cx="' + px + '" cy="' + py + '" r="2.4" fill="#6ce5c8" opacity=".55"/>';
  });
  $('plane').innerHTML =
    svg +
    '<circle cx="' +
    x +
    '" cy="' +
    y +
    '" r="13" fill="#6ce5c8" opacity=".16"/><circle cx="' +
    x +
    '" cy="' +
    y +
    '" r="5" stroke="#d7fff4" fill="#6ce5c8"/></svg>';
  $('coords').innerHTML =
    '<span>效价 <b>' +
    signed(here.valence) +
    '</b></span><span>唤醒 <b>' +
    signed(here.arousal) +
    '</b></span>';
}

function framesSpan() {
  return archive.frames.at(-1).input.now - archive.frames[0].input.now;
}

function renderAppraisal(frame, original) {
  const pos = frame.input.inputs.findIndex((item) => item.appraisal);
  const item = frame.input.inputs[pos];
  const dimensions = item?.appraisal;
  $('assessment').hidden = !dimensions;
  if (!dimensions) return;
  const candidate = { ...dimensions };
  const compare = () => {
    const inputs = frame.input.inputs.map((entry, i) =>
      i === pos ? { ...entry, appraisal: candidate } : entry,
    );
    const trial = advance({ ...frame.input, inputs });
    const before = original.output.core.intensities,
      after = trial.output.core.intensities;
    const chips = EMOTION_IDS.map((id, i) => [names[i], before[id], after[id]]);
    if (original.output.relation && trial.output.relation) {
      for (const [key, label] of [
        ['trust', '关系信任'],
        ['strain', '紧张度'],
        ['closeness', '亲密度'],
      ]) {
        chips.push([label, original.output.relation[key], trial.output.relation[key]]);
      }
    }
    $('trial').replaceChildren();
    for (const [label, actual, altered] of chips) {
      const box = document.createElement('span');
      box.textContent = label + ' ' + num(actual) + ' → ' + num(altered);
      if (Math.abs(actual - altered) >= 0.0005) box.className = altered > actual ? 'pos' : 'neg';
      $('trial').append(box);
    }
  };
  $('sliders').replaceChildren();
  for (const [key, title] of [
    ['goalImpact', '目标影响'],
    ['relevance', '重要性'],
    ['certainty', '确定性'],
    ['control', '可控性'],
    ['unexpectedness', '意外程度'],
    ['agency', '责任归属'],
  ]) {
    const label = document.createElement('label');
    label.textContent = title;
    const choice = key === 'agency';
    const field = document.createElement(choice ? 'select' : 'input');
    const value = document.createElement('output');
    if (choice) {
      for (const [k, v] of Object.entries({
        self: '自己',
        other: '他人',
        circumstance: '环境',
        unknown: '不明确',
      }))
        field.add(new Option(v, k));
    } else {
      field.type = 'range';
      field.step = '0.01';
      field.min = key === 'goalImpact' ? '-1' : '0';
      field.max = '1';
      value.textContent = num(candidate[key], 2);
      label.append(value);
    }
    field.name = key;
    field.value = candidate[key];
    field.oninput = () => {
      stop();
      candidate[key] = choice ? field.value : Number(field.value);
      if (!choice) value.textContent = num(candidate[key], 2);
      compare();
    };
    label.append(field);
    $('sliders').append(label);
  }
  $('restore').onclick = () => renderAppraisal(frame, original);
  compare();
}

function render(keepControl = false) {
  const f = archive.frames[index],
    { input } = f,
    r = frames[index],
    core = r.output.core;
  if (!keepControl) {
    const options = [new Option(input.inputs.length ? '对照 · 移除全部显式输入' : '本帧没有显式输入', '')];
    if (input.inputs.length > 1)
      input.inputs.forEach((item, i) =>
        options.push(new Option('仅移除 ' + (i + 1) + ' · ' + describe(item), String(i))),
      );
    $('omit').replaceChildren(...options);
    $('omit').disabled = options.length === 1;
  }
  const control = withoutInputs(f, $('omit').value === '' ? undefined : Number($('omit').value));
  $('seek').value = index;
  $('prev').disabled = index === 0;
  $('next').disabled = index === frames.length - 1;
  text('count', pad(index + 1) + ' / ' + pad(frames.length));
  $('jumpEvent').value = String(index);
  if ($('jumpEvent').selectedIndex === -1) $('jumpEvent').selectedIndex = 0;
  text('index', 'FRAME ' + pad(index + 1) + '   /   ' + word(f.source) + (f.checkpoint ? ' · 重新起算' : ''));
  text(
    'event',
    input.inputs
      .map((i) =>
        i.kind === 'affectDelta'
          ? word(i.source) +
            ' · ' +
            Object.keys(i.deltas)
              .map((k) => labels[k])
              .join('、')
          : i.kind === 'relationEvent'
            ? word(i.type)
            : i.kind === 'regulation'
              ? word(i.strategy)
              : word(i.kind),
      )
      .join('  +  ') || (input.plan?.sleepMode ? '睡眠恢复' : '时间与日程推进'),
  );
  text('time', clock(f) + ' · 当地时间');
  text('clock', new Date(input.now).toISOString().slice(0, 19).replace('T', ' ') + ' UTC');
  draw();
  drawPlane();
  $('emotions').innerHTML = EMOTION_IDS.map((id, j) => {
    const v = core.intensities[id],
      diff = v - control.output.core.intensities[id];
    return (
      '<div class="bars"><span><i class="dot" style="--c:' +
      colors[j] +
      '"></i>' +
      names[j] +
      '</span><div class="track"><span style="width:' +
      v * 100 +
      '%;background:' +
      colors[j] +
      '"></span></div><span>' +
      num(v) +
      '</span><span class="' +
      (Math.abs(diff) < 0.0005 ? 'zero' : diff > 0 ? 'pos' : 'neg') +
      '">' +
      signed(diff) +
      '</span></div>'
    );
  }).join('');
  const a = input.runtime,
    b = r.runtime,
    partner = b.activePartnerId ?? a.activePartnerId;
  const metrics = [
    ['关系信任', a.relations[partner]?.trust, b.relations[partner]?.trust],
    ['紧张度', a.relations[partner]?.strain, b.relations[partner]?.strain],
    ['睡眠压力 S', input.core.S, r.core.S, 1],
    ['烦躁', input.core.friction, r.core.friction, 1],
    ['心境漂移', input.core.drift, r.core.drift],
    ['相位偏移 / h', a.phaseOffset, b.phaseOffset],
    ['累积压力' + (input.loadEnabled === false ? ' · 停用' : ''), a.load, b.load],
    ['支持缓冲', a.supportBuffer, b.supportBuffer],
    ['对象亲密度', a.relations[partner]?.closeness, b.relations[partner]?.closeness],
    ['互动次数', a.relations[partner]?.interactions, b.relations[partner]?.interactions, 0],
  ];
  $('metrics').innerHTML = metrics
    .map(
      ([name, from, to, d]) =>
        '<div class="metric"><span>' +
        name +
        '</span><b><i>' +
        num(from, d) +
        ' →</i>' +
        num(to, d) +
        '</b></div>',
    )
    .join('');
  text('accepted', '脉冲 ' + core.applied + ' 个 · 忽略 ' + core.ignored + ' 个');
  const effective = r.events.filter((e) => e.kind !== 'localHour');
  const elapsed = (input.now - input.core.affectAt) / 60000;
  const path = [
    ['01　显式输入', input.inputs.map(describe).join(' ｜ ') || '无显式输入'],
    [
      '02　时钟与日程',
      '情绪时钟间隔 ' +
        num(Math.max(0, elapsed), 1) +
        ' 分钟 · ' +
        (input.plan?.sleepMode ? '睡眠' : '清醒') +
        (input.plan?.zeitgeber ? ' · ' + word(input.plan.zeitgeber) : ''),
    ],
    ['03　门控后送入内核', effective.map(describe).join(' ｜ ') || '仅本地时钟，按经过的时间演化'],
    [
      '04　显示与表达',
      '显示困倦 ' +
        num(r.output.displaySleepiness, 1) +
        (r.output.relation
          ? ' · 对象 ' + r.output.relation.partnerId.slice(0, 7) + ' · ' + r.output.relation.style
          : ' · 无当前对象'),
    ],
  ];
  for (const item of r.evaluations) {
    const title = item.basis === 'reported' ? '显式评价' : '事件默认评价';
    path.splice(2, 0, [
      title + ' · 威胁增益 ×' + num(item.threatGain, 2),
      deltas(item.deltas) || '无情绪候选',
    ]);
  }
  if (!keepControl) renderAppraisal(f, r);
  $('path').replaceChildren();
  for (const [title, value] of path) {
    const div = document.createElement('div');
    div.className = 'stage';
    const b = document.createElement('b'),
      p = document.createElement('p');
    b.textContent = title;
    p.textContent = value;
    div.append(b, p);
    $('path').append(div);
  }
  if ($('raw').parentNode.open) text('raw', JSON.stringify(f, null, 2));
}

function stop() {
  clearInterval(timer);
  timer = null;
  text('play', '▶');
  $('play').setAttribute('aria-label', '播放');
}
function jump(i) {
  stop();
  index = Math.min(frames.length - 1, Math.max(0, i));
  render();
}
function play() {
  if (timer) {
    stop();
    return;
  }
  if (index === frames.length - 1) jump(0);
  text('play', 'Ⅱ');
  $('play').setAttribute('aria-label', '暂停');
  timer = setInterval(
    () => {
      if (index < frames.length - 1) {
        index++;
        render();
      }
      if (index === frames.length - 1) stop();
    },
    850 / parseFloat($('speed').value),
  );
}
function load(data, imported = false) {
  const results = verifyTrace(data);
  stop();
  archive = data;
  frames = results;
  $('error').hidden = true;
  $('seek').max = frames.length - 1;
  $('play').disabled = frames.length === 1;
  text(
    'description',
    imported
      ? '已导入本地记录 · 点选曲线或使用左右方向键逐帧查看'
      : '24 小时模拟 · 切换人格参数，比较同一组事件下的轨迹',
  );
  text('match', '✓　' + frames.length + ' / ' + frames.length + ' 帧重算一致');
  const long = !imported && $('scenario').value !== 'day';
  if (long)
    text(
      'description',
      '每日 8 小时睡眠 · 第 30 天失约，第 33 天道歉，第 54 天后暂停接触，第 180 天再遇分歧。',
    );
  $('jumpEvent').replaceChildren(new Option('跳至事件', ''));
  data.frames.forEach((frame, i) => {
    if (!frame.input.inputs.length) return;
    const time =
      framesSpan() > 86400000
        ? 'D' + Math.floor((frame.input.now - data.frames[0].input.now) / 86400000)
        : clock(frame);
    $('jumpEvent').add(new Option(time + ' · ' + describe(frame.input.inputs[0]).slice(0, 36), String(i)));
  });
  $('jumpEvent').disabled = $('jumpEvent').options.length === 1;
  $('mode').selectedIndex = long ? 2 : 0;
  setupSeries();
  jump(imported ? frames.length - 1 : long ? 60 : 14);
}
$('omit').onchange = () => {
  stop();
  render(true);
};
function switchDemo() {
  const profile = $('profile').value || 'balanced';
  const scenario = $('scenario').value || 'repair';
  $('scenario').value = scenario;
  $('profile').value = profile;
  const preserve = frames?.length === 361 && scenario !== 'day';
  const prev = index;
  load(scenario === 'day' ? demo(profile) : relationshipDemo(profile, scenario === 'repair'));
  if (preserve) jump(prev);
}
$('profile').onchange = switchDemo;
$('scenario').onchange = switchDemo;
$('jumpEvent').onchange = (e) => {
  if (e.target.value !== '') jump(Number(e.target.value));
};
$('mode').onchange = () => {
  setupSeries();
  draw();
};
$('seek').oninput = (e) => jump(Number(e.target.value));
$('prev').onclick = () => jump(index - 1);
$('next').onclick = () => jump(index + 1);
$('play').onclick = play;
$('speed').onchange = () => {
  if (timer) {
    stop();
    play();
  }
};
$('raw').parentNode.ontoggle = () =>
  text('raw', $('raw').parentNode.open ? JSON.stringify(archive.frames[index], null, 2) : '');
$('plot').onclick = (e) => {
  const px = e.clientX - $('plot').getBoundingClientRect().left;
  jump(Math.round(((px - plotBounds.left) / (plotBounds.right - plotBounds.left)) * (frames.length - 1)));
};
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input,select')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    jump(index + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});
$('open').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  stop();
  try {
    if (file.size > MAX_TRACE_BYTES) throw new Error('文件超过 8 MiB');
    const data = JSON.parse(await file.text());
    load(data, true);
    if (!$('scenario').querySelector('[disabled]')) {
      const option = new Option('本地轨迹', '');
      option.disabled = true;
      $('scenario').add(option);
    }
    $('scenario').value = '';
    $('profile').value = '';
    if (!$('profile').querySelector('[disabled]')) $('profile').add(new Option('本地记录', '', false, true));
    $('profile').selectedOptions[0].disabled = true;
  } catch (err) {
    $('error').hidden = false;
    text('error', '导入失败，保留原轨迹。' + err.message.slice(0, 160));
  } finally {
    e.target.value = '';
  }
};
$('download').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(archive)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'psyche-flow-trace.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
switchDemo();
new ResizeObserver(draw).observe($('plot'));
