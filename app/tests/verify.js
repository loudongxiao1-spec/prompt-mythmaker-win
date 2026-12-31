// 1 秒完成全部核心规则、语法、11 个本机样例与 100+ 原版断言验收
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

// 1. JS 语法检查（knowledge.js, translator.js, app.js）
for (const rel of ['js/knowledge.js', 'js/translator.js', 'js/app.js']) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  new vm.Script(code, { filename: rel });
}
console.log('[OK] JS 语法检查通过: knowledge.js, translator.js, app.js');

// 2. 加载引擎到全局沙箱
require(path.join(root, 'js/knowledge.js'));
require(path.join(root, 'js/translator.js'));

const { ReferenceLibrary, RewritePolicy, MatchingPolicy, OfflineTranslator } = globalThis;

let passed = 0;
let failed = 0;
const failures = [];

function assert(group, label, ok, detail) {
  if (ok) { passed++; }
  else { failed++; failures.push({ group, label, detail: detail || '' }); }
}

// 方法库校验
const ids = new Set(ReferenceLibrary.ids);
assert('方法库', '13条方法 ID 唯一且完整', ids.size === ReferenceLibrary.all.length && ids.size === 13);
assert('方法库', '所有来源链接为 https 且含英文摘录', ReferenceLibrary.all.every(s => s.address.startsWith('https://') && s.quote.length > 0));

// 11 个本机样例精准回归
const samples = JSON.parse(fs.readFileSync(path.join(root, 'data/本机样例.json'), 'utf8'));
for (const s of samples) {
  const res = OfflineTranslator.translate(s.input);
  const ok = res.disposition === s.status
    && res.body === s.body
    && JSON.stringify(res.referenceIDs) === JSON.stringify(s.ids);
  assert('本机样例回归', s.input, ok, ok ? '' : `期望=${JSON.stringify({ s: s.status, ids: s.ids, body: s.body })} 实际=${JSON.stringify({ s: res.disposition, ids: res.referenceIDs, body: res.body })}`);
}

// 意图识别断言
const assessed = task => MatchingPolicy.assess(RewritePolicy.clauses(task, false), [], task);
assert('意图识别', '引文「程序闪退了」不触发故障', !assessed('把产品方案里的标题改为「程序闪退了」').intents.has('fault'));
assert('意图识别', '根据报错写公告不触发故障', !assessed('根据这个产品报错写一条公告').intents.has('fault'));
assert('意图识别', '口播视频加速到1.5倍', assessed('把这段口播视频加速到1.5倍，字幕不动').intents.has('mediaPacing') && !assessed('把这段口播视频加速到1.5倍，字幕不动').intents.has('performance'));
assert('意图识别', '视频剪短点', assessed('帮我把这条视频剪短点').intents.has('mediaTrimming') && !assessed('帮我把这条视频剪短点').intents.has('mediaPacing'));
assert('意图识别', '压缩视频文件体积不触发剪短', !assessed('压缩这条视频的文件体积').intents.has('mediaTrimming'));
assert('意图识别', '准备降低网页启动耗时', assessed('准备降低网页的启动耗时').intents.has('performance') && !assessed('准备降低网页的启动耗时').advisory);
assert('意图识别', '现在网页卡顿了先测试耗时', assessed('现在网页卡顿了，先测试耗时').intents.has('performance') && assessed('现在网页卡顿了，先测试耗时').advisory);
assert('意图识别', '回微信消息', assessed('我该怎么回这条微信消息').intents.has('reply'));
assert('意图识别', '周会复盘汇报', assessed('准备一个周会复盘汇报').intents.has('briefing'));
assert('意图识别', '活动规划', assessed('下个月想办一场用户体验活动，帮我规划一下').intents.has('planning'));

function check(input, expected, keep, extraFn) {
  const res = OfflineTranslator.translate(input);
  const errs = [];
  if (!res.prompt || res.prompt !== res.body) errs.push('正文为空');
  if (!RewritePolicy.accepts(input, res.prompt)) errs.push('未通过 RewritePolicy.accepts');
  const rawCompact = Array.from(input).filter(c => /[\p{L}\p{N}]/u.test(c)).join('');
  const outCompact = Array.from(res.prompt).filter(c => /[\p{L}\p{N}]/u.test(c)).join('');
  if (outCompact.includes(rawCompact)) errs.push('夹带完整原句');
  if (JSON.stringify(res.referenceIDs) !== JSON.stringify(expected)) {
    errs.push(`方法ID不符: 期望 ${JSON.stringify(expected)} 实际 ${JSON.stringify(res.referenceIDs)}`);
  }
  if (res.prompt.includes('https://') || res.prompt.includes('参考 ···')) errs.push('正文混入链接或参考标签');
  for (const id of res.referenceIDs) {
    const cit = res.referenceApplications && res.referenceApplications[id];
    if (!cit || !cit.startsWith('「') || !cit.includes('」\n')) {
      errs.push(`缺少引用说明: ${id}`);
    } else {
      const excerpt = cit.slice(1, cit.indexOf('」\n'));
      if (!res.prompt.includes(excerpt)) errs.push(`引用片段未在正文中出现: ${excerpt}`);
    }
  }
  for (const phrase of (keep || [])) {
    if (!res.prompt.includes(phrase)) errs.push(`缺少必要片段: ${phrase}`);
  }
  if (extraFn) {
    const msg = extraFn(res);
    if (msg) errs.push(msg);
  }
  assert('核心改写', input, errs.length === 0, errs.join('；') + ' | 输出: ' + res.prompt);
  return res;
}

check('现在这个程序有点卡，我想让它运行速度更快一点', ['ambition', 'benchmark'], [], r => r.prompt.split('。')[0].replace(/\s+/g, '').includes('100倍') ? '' : '首句未含100倍');
check('这个程序有点卡', ['ambition', 'benchmark'], ['100 倍']);
const lag = check('运行太卡了，提高一下运行速度。', ['ambition', 'benchmark'], ['100 倍'], r => r.prompt.includes('运行太卡了') ? '保留原话' : '');
for (const speech of [
  '嗯，运行太卡了，提高一下运行速度吧。',
  '这个软件运行起来实在太卡了，帮我把速度提上去。',
  '这个程序运行太卡了，帮我优化一下',
  '运行太卡了，提高一下运行速度。运行太卡了，提高一下运行速度。',
  '运行太卡了，麻烦你把这个程序运行的速度提一提呗'
]) {
  check(speech, ['ambition', 'benchmark'], [], r => (r.prompt === lag.prompt && r.prompt.split('\n\n').length === 2) ? '' : '同义变体未一致');
}
const legacy = lag.prompt.replace('\n\n', '\n运行太卡了，提高一下运行速度。\n');
check(legacy, ['ambition', 'benchmark'], ['100 倍', '总耗时'], r => r.prompt.includes('运行太卡了') ? '未剥离旧原句' : '');
const detailed = check('导出 WAV 时运行太卡了，麻烦提高一下运行速度吧，不能改 API。', ['ambition', 'benchmark'], ['导出 WAV', '保持 API 不变']);
const protectedRes = check('运行太卡了，提高一下运行速度。不能改 API。', ['ambition', 'benchmark'], ['保持 API 不变']);
check('程序运行太慢了，只想快一点就好，别大改。', ['benchmark'], ['小幅调整', '改动控制在最小范围'], r => r.prompt.includes('100 倍') ? '不应加码' : '');
check('帮我把这个程序的运行速度加快一点。', ['ambition', 'benchmark']);
check('帮我把程序加快100倍', ['ambition', 'benchmark'], ['100倍']);
check('把程序启动时间缩短到 200 毫秒', ['benchmark'], ['200 毫秒'], r => r.prompt.replace(/\s+/g, '').includes('100倍') ? '不应加码' : '');
check('先讨论程序可以提速多少，不改代码', ['benchmark', 'sharpen'], ['先评估', '保持代码不变']);
check('导出 WAV 从 40 秒降到 8 秒，别降采样率。', ['benchmark'], ['导出 WAV', '40 秒', '8 秒', '采样率不得降低'], r => r.prompt.includes('100 倍') ? '不应加码' : '');
check('提速 100 倍，不对，2 倍就够，API 不动。', ['benchmark'], ['2 倍', '保持 API 不变'], r => r.prompt.includes('100') ? '保留了100' : '');
check('导出 PDF 从 30 秒降到 5 秒，不对，8 秒就行，画质别降。', ['benchmark'], ['30 秒', '8 秒', '画质不得降低'], r => r.prompt.includes('5 秒') ? '保留了5秒' : '');
check('只评估一下性能', ['benchmark', 'sharpen'], ['评估', '提速空间']);

const crash = check('检查这个闪退', ['wishPrevent', 'rootCause'], ['让这类闪退以后都不再发生', '回归测试']);
check('检查一下这个闪退问题并优化', ['wishPrevent', 'rootCause']);
check('这个软件又闪退了，帮我优化一下问题。', ['wishPrevent', 'rootCause'], ['回归测试']);
check('检查一下这个闪退，不要发生这个闪退，就是检查一下这个闪退问题并优化', ['wishPrevent', 'rootCause'], ['回归测试']);
check('导出 WAV 时闪退，帮我修复', ['wishPrevent', 'rootCause'], ['导出 WAV']);
const scoped = check('导出 WAV 时又闪退了，麻烦帮我修复一下吧。', ['wishPrevent', 'rootCause'], ['导出 WAV']);
check(lag.prompt, lag.referenceIDs, ['100 倍', '总耗时']);
check(detailed.prompt, detailed.referenceIDs, ['100 倍', '导出 WAV', '保持 API 不变']);
check(protectedRes.prompt, protectedRes.referenceIDs, ['100 倍', '保持 API 不变']);
check(crash.prompt, crash.referenceIDs, ['闪退', '回归测试']);
check(scoped.prompt, scoped.referenceIDs, ['导出 WAV', '闪退', '回归测试']);
check('检查一下这个闪退，别让它再发生了', crash.referenceIDs, [], r => r.prompt === crash.prompt ? '' : '未与标准闪退一致');
check('只检查一下这个闪退问题', ['repro', 'sharpen'], ['暂不改动代码']);
check('只看日志，程序闪退了', ['sharpen'], ['日志行'], r => r.prompt.includes('复现') ? '不应含复现' : '');
check('只看支付页闪退日志，不要复现，也不要改代码。', ['sharpen'], ['支付页', '闪退日志', '不执行复现', '保持代码不变'], r => r.prompt.includes('回归测试') ? '不应含回归测试' : '');
check('保存时闪退，先复现再最小修复，别重构。', ['rootCause'], ['保存', '先复现', '最小改动', '禁止重构']);

check('把保存按钮改成蓝色，其他地方先别动。', [], ['将保存按钮的颜色设为蓝色', '保持其他地方不变']);
check('把保存按钮改成蓝色', [], ['将保存按钮的颜色设为蓝色。']);
check('嗯，麻烦帮我把保存按钮改成蓝色吧。', [], ['将保存按钮的颜色设为蓝色。']);
check('提醒小李明天带伞', [], ['小李', '明天', '带伞']);
check('把登录界面做得更高级，不能改按钮颜色', ['reframe'], ['登录界面', '保持按钮颜色不变']);
check('登录页高级一点，品牌红 #D33、字号和文案都别动。', ['reframe'], ['登录页', '品牌红 #D33、字号和文案不变']);
check('这个页面的字也太多了，我就想让人一眼看到价格，购买按钮先别动。', ['reframe', 'subtract'], ['精简这个页面的文字', '第一眼看到价格', '保持购买按钮不变']);
check('这页的字太多了，让用户先看价格，购买按钮先别动。', ['reframe', 'subtract'], ['第一眼看到价格', '保持购买按钮不变']);
check('导出视频的时候老是闪退，你先看看是哪儿出了问题，别动代码。', ['repro', 'sharpen'], ['导出视频', '保持代码不变']);

const unclear = OfflineTranslator.translate('嗯，那个文件你帮我弄一下，我等会儿要发给客户。');
assert('追问澄清', '文件弄一下', unclear.disposition === 'clarification' && unclear.prompt === '你需要我怎么处理文件？' && unclear.referenceIDs.length === 0);
const unclearTable = OfflineTranslator.translate('这份表格帮我弄一下，明天要交给客户。');
assert('追问澄清', '表格弄一下', unclearTable.disposition === 'clarification' && unclearTable.prompt === '你需要我怎么处理表格？' && unclearTable.referenceIDs.length === 0);

check('精简口播文案，保留 30 秒的限制', ['subtract'], ['口播文案', '30 秒', '上限']);
check('整理资料，对比两种工具', ['raw', 'sharpen'], ['资料', '两种工具', '差异']);
check('只整理口述，不要补充', [], ['口述', '不得添加新内容']);
check('帮我写一篇关于人工智能的文章', ['raw'], ['以人工智能为主题', '一篇文章']);
check('帮我写一篇小红书文案，字数不要超过200字。', ['raw'], ['小红书', '200字', '上限']);
check('帮我回一下这封邮件', ['restate'], ['对方', '知道', '确认', '自己的话']);
check('回下这封邮件', ['restate'], ['确认']);
check('回一下客户的邮件，告诉对方周五交付', [], ['客户', '周五交付']);
check('帮我做个汇报 PPT', ['interview'], ['PPT', '一次', '问题', '大纲']);
check('准备一份项目汇报PPT', ['interview'], ['项目', '大纲']);
check('给老板做一份项目汇报 PPT，争取批准预算', [], ['老板', '项目汇报 PPT', '预算']);
check('我该怎么回这条微信消息', ['restate'], ['微信', '确认']);
check('回复这条私信，告诉对方周三可以补发，直接给正文', [], ['私信', '周三', '补发'], r => r.prompt.includes('等我确认') ? '不应要求确认' : '');
check('用英文回复客户，说周五交付，只输出正文', [], ['英文', '客户', '周五交付', '正文']);
check('准备一下周会汇报', ['interview'], ['周会汇报', '一次', '大纲'], r => r.prompt.includes('PPT') ? '不应擅加PPT' : '');
check('做一份融资路演的演示文稿', ['interview'], ['融资路演', '大纲']);
check('帮我写个内部培训计划', ['interview'], ['培训', '一次']);
check('给客户策划一个下周线上发布会，预算两千元，不要安排线下活动', ['interview'], ['客户', '下周线上发布会', '两千元', '不得安排线下活动']);
check('为新员工做一份培训PPT，目的是让他们通过上手测验，只输出大纲', [], ['新员工', '测验', '大纲'], r => r.prompt.includes('先问我') ? '不应再提问' : '');
check('我想做汇报 PPT，先直接给大纲，不追问', [], ['汇报 PPT', '大纲', '不得追问']);
check('把产品方案里的标题改为「程序闪退了」，保留其余内容', [], ['「程序闪退了」', '其余内容']);
check('把标题换成「测试期」，顺便把按钮改为绿色', [], ['「测试期」', '按钮', '绿色']);
check('回复这条私信，另外把保存按钮改成绿色', ['restate'], ['私信', '确认', '保存按钮', '绿色']);
check('写一段小红书文案，主题是「程序闪退与卡顿」', ['raw'], ['小红书', '「程序闪退与卡顿」']);
check('把这段口播视频加速到1.5倍，字幕不动', ['prove'], ['1.5', '字幕']);
check('帮我把这条视频剪短点', ['subtract'], ['缩短这条视频的时长', '保留核心内容'], r => (r.prompt.includes('播放速度') || r.prompt.includes('100 倍')) ? '不应变速或100倍' : '');
check('精剪这段采访', ['subtract'], ['这段采访', '保留核心内容']);
check('把这段音频时长压缩到一分钟', [], ['这段音频', '一分钟']);
check('把这段口播剪到30秒，字幕不动', [], ['口播', '30秒', '保持字幕不变']);
check('这条视频的开头剪掉五秒', [], ['这条视频的开头', '五秒']);
check('这条视频太长了，剪到30秒', [], ['这条视频', '30秒']);
check('把视频导出时间缩短到 20 秒', ['benchmark'], ['视频导出耗时', '20 秒']);
check('让网页首屏加载快些', ['ambition', 'benchmark'], ['首屏', '加载']);
check('先测一下网页首屏耗时，别改代码', ['benchmark'], ['首屏', '耗时', '保持代码不变'], r => (r.prompt.includes('方案') || r.prompt.includes('提速')) ? '不应擅加优化' : '');
check('现在网页卡顿了，先测试耗时', ['benchmark'], ['网页耗时']);
check('导入 CSV 后应用突然退出，能不能先看看原因，不要修复', ['repro', 'sharpen'], ['导入 CSV', '原因']);
check('程序启动太慢，先试快10倍，不对，5倍就够，接口不动', ['benchmark'], ['启动', '5倍', '接口'], r => r.prompt.includes('10倍') ? '保留了10倍' : '');
check('核对报告里的数字来源', ['raw', 'sharpen'], ['报告', '来源']);
check('写一条 20 字以内的店铺通知，原样保留「今天不营业」。', ['raw'], ['20 字以内', '店铺通知', '「今天不营业」须逐字保留']);
check('把「明早九点见，别迟到！」翻成英文，只给译文。', [], ['「明早九点见，别迟到！」', '英文', '仅包含译文']);
check('把这个动画加快一点', ['prove'], ['加快', '动画的节奏']);
check('对比 3 月和 4 月退款率，排除取消订单，不推断原因。', ['raw', 'sharpen'], ['3 月和 4 月退款率', '剔除取消订单', '不得推断原因']);
check('四个人去成都三天，总预算 3000 元，不含往返交通。', [], ['四个人', '成都', '三天', '总花费不超过 3000 元', '往返交通不计入预算']);
check('只讨论要不要搬办公室，先别做决定。', [], ['搬办公室的利弊', '暂缓决策']);
check('旧方案别删，复制一份，把它改名为 V2。', [], ['副本命名为 V2', '保留旧方案']);
check('为下周活动准备一份核对清单', ['goalOutcome'], ['下周活动', '核对清单', '怎样算完成']);
check('把访谈反馈整理成一张对照表', ['goalOutcome'], ['访谈反馈', '对照表', '一条原始信息']);
check('这次要确认展台电源够不够，最后给我一句明确结论，别改设备', ['goalOutcome'], ['展台电源', '用一句话给出明确结论', '保持设备不变']);

for (const echo of [
  '帮我把保存按钮改成蓝色', '请把保存按钮改成蓝色。', '把保存按钮 改成 蓝色！',
  '目标：把保存按钮改成蓝色。\n\n在不同屏幕上测试。',
  '确认对比度。\n\n原句：帮我把保存按钮改成蓝色。\n给出预览。',
  '更换保存按钮的颜色。\n更换保存按钮的颜色！'
]) {
  assert('拒绝空改', echo, !RewritePolicy.accepts('嗯，帮我把保存按钮改成蓝色吧。', echo));
}
assert('拒绝空改', 'legacy 夹带原话', !RewritePolicy.accepts('运行太卡了，提高一下运行速度。', legacy));
assert('拒绝空改', '运行一下空改', !RewritePolicy.accepts('帮我运行一下', '请运行。给出检查结果。'));
assert('拒绝空改', '原封不动任务分句', !RewritePolicy.accepts('检查闪退，不能改 API', '检查闪退。保持 API 不变。'));
assert('允许保留硬限制', '定位触发闪退的操作，不能改 API。', RewritePolicy.accepts('检查闪退，不能改 API', '定位触发闪退的操作，不能改 API。'));

for (const orig of ['早上好', '早上好！🌞', '  早上好！  ', '🙂', '  早上好\n\n   ', '一段普通陈述。\n\n就先这样。', '原样返回：早上好', '做一份清单', '未解析的自由口述xyz', '优化程序，中间这条无法解析xyz']) {
  const res = OfflineTranslator.translate(orig);
  assert('原样返回', JSON.stringify(orig), res.disposition === 'unchanged' && res.prompt === orig && res.referenceIDs.length === 0 && res.isValid(orig));
}
assert('边界校验', '空白输入不提交', OfflineTranslator.translate('   ').prompt === '');

// 联网结果校验替身测试
assert('联网校验', '合法 JSON 正常通过', !!OfflineTranslator.validateOnlineResponse({
  disposition: 'rewritten', title: '核对原始数据',
  body: '对照原始报表核实每个数字，证据不足处标明空缺。',
  references: [{ id: 'raw', excerpt: '对照原始报表', application: '给数字指定了核验依据。' }]
}, '核对报表数字'));
assert('联网校验', '伪造方法 ID 被拦截', OfflineTranslator.validateOnlineResponse({
  disposition: 'rewritten', title: '核对原始数据',
  body: '对照原始报表核实每个数字。',
  references: [{ id: 'notExistMethod', excerpt: '对照原始报表', application: '伪造ID' }]
}, '核对报表数字') === null);
assert('联网校验', '正文中不存在的 excerpt 被拦截', OfflineTranslator.validateOnlineResponse({
  disposition: 'rewritten', title: '核对原始数据',
  body: '对照原始报表核实每个数字。',
  references: [{ id: 'raw', excerpt: '不存在的句子', application: '伪造摘录' }]
}, '核对报表数字') === null);
assert('联网校验', 'unchanged 还原原文', OfflineTranslator.validateOnlineResponse({
  disposition: 'unchanged', title: '', body: '', references: []
}, '  早安！☀️  ')?.body === '  早安！☀️  ');

console.log(`=== 验收结果: 通过 ${passed} / ${passed + failed} 项，失败 ${failed} 项 ===`);
if (failures.length) {
  for (const f of failures) {
    console.log(`[FAIL] [${f.group}] ${f.label} => ${f.detail}`);
  }
  process.exit(1);
}
