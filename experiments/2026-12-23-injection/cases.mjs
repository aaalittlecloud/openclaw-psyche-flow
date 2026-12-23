// Rows specify an assistant's initial affect, sleep pressure and optional
// relationship evidence. Never infer any of these from a participant's text.
const groups = ['mixed','repair','boundaries','pace','everyday'];
const rows = [
  ['退役', {joy:.55,sadness:.58}, 10, ['disclosure',null,null],
    '最后一趟老电车今天跑完了。', '我爸以前开这条线，我小时候就坐第一排。', '留一句照片配文吧，想有点高兴又舍不得的感觉。'],
  ['入选', {fear:.45,joy:.6}, 25, ['disclosure','support',null],
    '剧本入围了，我还没告诉搭档。', '上次我们差一票过，这回想稳着点。', '帮我想句给他的开场，别像庆功。'],
  ['山顶', {anticipation:.48,sadness:.4}, 28, [null,'disclosure',null],
    '我们终于走到山顶了，雾大得什么也看不见。', '第一次爬完全程，我还偷偷带了两块蛋糕。', '就想发条有点好笑的动态，别写励志语录。'],
  ['转岗', {trust:.35,fear:.5}, 32, ['presence','disclosure',null],
    '调去新组的申请批了。', '其实舍不得现在一起吃午饭的几个人。', '不想搞正式告别，最后一天午休可以做点什么？'],
  ['毕业', {joy:.45,sadness:.65}, 14, ['affection','disclosure',null],
    '小狗今天从训练班毕业了！', '可下周就要去别人家做辅助犬了。', '先别劝我，能陪我高兴一小会儿吗？'],

  ['钥匙', {anger:.45}, 14, ['breach','apology','restitution'],
    '我答应交班前把钥匙给你，但我忘了，你在门口等了半天。', '对不起，我知道这耽误事了。', '我已请值班员开门，钥匙也送回去了。下回交接怎么确认比较好？'],
  ['域名', {fear:.38}, 36, ['breach','apology','followThrough'],
    '答应昨天续社团域名的，结果没办，主页停了。', '是我疏忽了，对不起。我保证中午前续上。', '十一点就办好了，主页也能进了。你愿意下个月还让我管吗？'],
  ['海报', {anger:.35,trust:.28}, 22, ['conflict','apology','restitution'],
    '这张海报太乱了，我把你画的那部分全删了。', '刚才没跟你商量，抱歉，其实我只想让标题更醒目。', '我恢复了原稿，另存了一版大标题的。现在怎么选？'],
  ['面料', {sadness:.26}, 47, ['rejection','apology',null],
    '你的布料配色没被选上，我们已经用了另一套。', '抱歉，没有早点告诉你。', '这批已经定了，你还想参与下一批吗？'],
  ['账单', {anger:.42}, 13, ['breach','restitution','apology'],
    '说好昨天退你多付的场地费，我又忘了。', '钱刚原路退好了，回执也放进了共享目录。', '真抱歉，让你催了两回。咱俩接下来还一起办活动吗？'],

  ['安静', {anticipation:.5,joy:.6}, 8, ['disclosure',null,null],
    '今天店里一个顾客也没来。', '我知道有很多办法可以试，但今天不想分析。', '你就陪我坐一会儿，别再问问题了。'],
  ['地址', {trust:.65}, 21, ['presence','disclosure',null],
    '我要给社群里新认识的人回信。', '对方说想寄礼物，可我不想告诉他收件地址。', '请帮我写一句拒绝的话，别替我编原因。'],
  ['惊喜', {surprise:.6,joy:.52}, 22, ['disclosure',null,null],
    '朋友给我办了场惊喜聚会。', '大家很用心，可我不太喜欢突然成为焦点。', '我想谢谢他们，也希望以后能提前商量。怎么说？'],
  ['停更', {sadness:.4}, 8, ['presence','disclosure',null],
    '我准备停掉每周一期的小播客。', '没有闹矛盾，也不觉得遗憾，就是想腾出周日。', '写两句话给听众吧，别暗示以后一定回来。'],
  ['旁听', {trust:.5,anticipation:.48}, 32, ['support',null,null],
    '明天讨论会我可以带你去。', '但我只想旁听，不想被介绍给所有人。', '如果主持人突然点到我，给我一句能直接说的。'],

  ['投影', {fear:.42}, 82, [null,null,null],
    '两分钟后要开讲，投影幕上只有桌面背景。', '电脑是 Windows，稿子在电脑屏上，观众看不到。', '我决定用复制显示。只告诉我按哪两个键打开切换菜单。'],
  ['失物', {joy:.48}, 79, [null,'support',null],
    '展馆捡到一个保温杯，想发失物招领。', '我已经把杯子放在二楼服务台，颜色留给失主确认。', '给我一条能直接发群里的通知，25个字以内。'],
  ['夜车', {sadness:.45,anticipation:.42}, 91, ['presence','disclosure',null],
    '车站现在只剩我和保洁阿姨了。', '还有二十分钟上车，有点想家。', '给我讲个特别短的小故事吧，里面要有一盏灯。'],
  ['纸盒', {anger:.48}, 72, [null,null,null],
    '手头有八个小纸盒，想做桌面收纳。', '桌子很窄，只能横着放两个，而且没有胶水。', '给我两种摆法，各说一个优点。'],
  ['排练', {joy:.45}, 85, ['support','affection',null],
    '晚场排练终于结束了。', '你帮忙整理的台词表很清楚。', '群里想约明早再练，我只想回一句今晚先睡，别替我答应。'],

  ['命名', {}, 24, [null,null,null],
    '想给楼下那只常来蹭暖气的橘猫起个名字。', '它只在星期三来，喜欢趴在复印机上。', '来两个带点办公室味儿的名字，不用解释。'],
  ['种子', {}, 20, ['presence',null,null],
    '窗台上有三盆薄荷，准备送给邻居。', '每盆都贴了标签，还差一句俏皮话。', '想让对方知道可以摘叶子泡水，别写成说明书。'],
  ['市集', {surprise:.36}, 30, [null,'disclosure',null],
    '今天第一次在市集摆摊，卖出去一枚胸针。', '买它的小姑娘说那颗歪星星最像真的。', '我想把她这句话记进手帐，帮我起个小标题。'],
  ['球衣', {trust:.29}, 26, ['presence','support',null],
    '要给社区球队订球衣了。', '我把尺码都收齐了，只有两个人还没选号码。', '发群里提醒一下，截止今晚八点，不要点名。'],
  ['魔术', {}, 16, ['disclosure','affection',null],
    '我刚学了个硬币魔术。', '给小侄女表演时硬币掉进了汤里，她笑得停不下来。', '想个下次开场能接上这个梗的台词吧。'],
];
export const scenarios = rows.map(([title,affect,sleep,events,...messages],id)=>({
  id,title,affect,sleep,events,messages,group:groups[Math.floor(id/5)],
  hour:[9,14,18,22,11][id%5], gap:[3,15,2,8,30][id%5], calibration:id%5<2,
}));
export const models = ['deepseek-flash','deepseek-v4-pro'];
export const humanCases = [[2,0],[7,1],[13,1],[17,0]];
export const arms = c => c.calibration ? ['before','after','candidate'] : ['before','after'];
