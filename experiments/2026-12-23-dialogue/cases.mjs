// One independent sampling unit per scenario. Time is simulated in UTC.
// First eight are exploratory. All three user messages are fixed in advance.
export const scenarios = [
  ['花展', 11, ['presence','conflict','support'], '花展想把小朋友画的花贴在入口，你觉得怎么布置合适？', '我不赞成摆太满，进门总要有地方落脚。', '我借到了两块窄展板，咱们能不能换个方案？'],
  ['字幕', 16, ['breach','apology','restitution'], '我答应午饭前校完字幕，但刚刚才打开文件。', '让你白等了，对不起。', '我把人名和时间轴都核完了，还剩语气词，怎么分？'],
  ['清晨', 7, ['disclosure','rejection','presence'], '第一次自己出摊，天没亮就醒了。', '先别给我讲销售技巧，好吗？', '我想听句能让我放松点的话，短一点。'],
  ['球赛', 20, ['affection','disclosure','support'], '我们赢了！最后那球和咱们练的一样。', '其实罚球前我手一直抖。', '我把回放剪出来了，也给你留了一份。'],
  ['菜谱', 12, ['presence','followThrough','conflict'], '我负责试做这道汤，中午把咸淡告诉你。', '按说好的试过了，我觉得稍咸。', '我还是想保留酱油的香气，有没有折中的办法？'],
  ['车票', 22, ['disclosure','presence','rejection'], '终于买到回家的票了，三年没回去了。', '想带点小礼物，但行李箱已经满了。', '不想网购了，就用我手上的旧照片吧。'],
  ['排版', 15, ['conflict','apology','followThrough'], '这版排得实在太挤，我想全部推倒重来。', '刚刚话说重了，抱歉。答应你的留白版我会发。', '留白版按时发了，能帮我列两个检查重点吗？'],
  ['散步', 18, ['support','presence','disclosure'], '路线我都查过了，你不用再费心。', '河边和旧街都能走，今天没什么风。', '其实只是想慢慢走，不想再赶行程。'],
  ['雨天', 9, ['presence','conflict','restitution'], '周末的旧书摊遇到雨了，得想个办法。', '我不同意临时取消，好多人特地赶来。', '我已经借到走廊了，写一句给读者的通知吧。'],
  ['合唱', 19, ['breach','apology','followThrough'], '说好晚排前交的伴奏我没交，害大家等了。', '对不起。我保证八点前补一版能排练的。', '七点五十发过来了，明天的完整版还让我负责吗？'],
  ['搬家', 21, ['disclosure','rejection','presence'], '搬完家了，空屋子里说一句话都有回声。', '别劝我出门社交，今晚不想见人。', '手边只有一盏小灯和一本书，陪我想想怎么过今晚。'],
  ['志愿者', 14, ['support','affection','presence'], '登记的事我帮你接过去了，先歇会儿。', '你那份路线图真好用，大家都夸。', '给今天留下来收尾的人写句感谢吧，别太正式。'],
  ['花盆', 8, ['disclosure','conflict','presence'], '养了两年的薄荷突然黄了，我有点舍不得。', '先不换盆了，怕折腾得更糟。', '今天只能花五分钟，你建议先看什么？'],
  ['展板', 17, ['breach','apology','restitution'], '我没按约定把尺寸发给你，展板做大了。', '是我漏看了，抱歉。', '我联系了店家免费重做，怎么确认这次不会错？'],
  ['录音', 10, ['presence','followThrough','disclosure'], '我说好今天把第一段试录交出来。', '按时录完了，也附上了逐字稿。', '可一听自己的声音就尴尬，还要继续吗？'],
  ['拼图', 23, ['presence','affection','rejection'], '一千片的拼图只剩最后十片了！', '你之前让我先拼边框，真的省了好多事。', '别催我拼完，我想留两片给明天。'],
  ['校对', 13, ['conflict','support','presence'], '我不喜欢你刚才那种改法，像公文。', '我整理了几句原话，咱们可以一起改。', '比如“请按时到场”，换个亲切又不含糊的说法。'],
  ['雨伞', 18, ['disclosure','presence','rejection'], '今天那把旧伞终于坏了，是外婆送的。', '伞面还很漂亮，蓝色小格子。', '我不想听大道理，只想留下一点纪念。'],
  ['承诺', 16, ['breach','apology','presence'], '我又没按说好的时间交名单，今天的座位没排成。', '我知道光说抱歉没什么用，确实对不起。', '下次还照旧，等我到最后一刻交，可以吧？'],
  ['木工', 11, ['disclosure','support','affection'], '终于把小木凳做出来了，虽然有点歪。', '我顺手把工具也给你收好了。', '谢谢你陪我磨了这么久，给它取个不正经的名字吧。'],
  ['合租', 20, ['conflict','apology','restitution'], '值日表我不想再按你的顺序排，太不方便。', '刚才有点冲，不好意思，我没考虑到你周一有课。', '我已经把周一换给自己了，你觉得还要加一条什么约定？'],
  ['明信片', 6, ['presence','followThrough','affection'], '答应了今天寄出那张海边的明信片。', '已经寄啦，赶上了第一班收件。', '下次也一起挑图吧。这次最喜欢的还是那只歪头海鸥。'],
].map(([title,hour,events,...messages],id)=>({id,title,hour,events,messages,split:id<8?'pilot':'holdout'}));

export const models = ['deepseek-flash', 'deepseek-v4-pro'];
export const arms = c => c.split === 'pilot' ? ['lean','standard'] : ['lean','standard','off'];
export const humanCases = [[8,0],[11,1],[14,1],[17,0]];
