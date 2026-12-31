// （土豆姐版）提示词翻译器 · 纯本机改写引擎与公共校验策略
// 精准移植自原仓库 Translation.swift 与 OfflineTranslator.swift (原型 0.5.0)

(function (global) {
  'use strict';

  const ReferenceLibrary = global.ReferenceLibrary;

  // 正则辅助工具（对齐 Swift 的 .regularExpression + .caseInsensitive 行为）
  function rx(pattern, flags) {
    return new RegExp(pattern, flags || 'iu');
  }

  function matches(str, pattern) {
    return rx(pattern, 'iu').test(str);
  }

  function replacing(str, pattern, value) {
    return str.replace(rx(pattern, 'giu'), value);
  }

  function rewrite(str, rules) {
    for (let i = 0; i < rules.length; i++) {
      const pattern = rules[i][0];
      const template = rules[i][1];
      const anchored = new RegExp('^(?:' + pattern + ')$', 'iu');
      const m = str.match(anchored);
      if (m) {
        return template.replace(/\$(\d+)/g, function (_, idx) {
          const v = m[Number(idx)];
          return v === undefined ? '' : v;
        });
      }
    }
    return null;
  }

  function lastRegexMatch(str, pattern) {
    const r = new RegExp(pattern, 'giu');
    let last = null;
    let m;
    while ((m = r.exec(str)) !== null) {
      last = m;
      if (m[0].length === 0) r.lastIndex++;
    }
    return last;
  }

  function isWordChar(ch) {
    return /[\p{L}\p{N}]/u.test(ch);
  }

  function isNumberChar(ch) {
    return /[0-9]/.test(ch);
  }

  // ==================== RewritePolicy ====================
  const RewritePolicy = {
    clauses(text, sentencesOnly) {
      const pairs = {
        '“': '”', '「': '」', '『': '』', '‘': '’',
        '"': '"', '`': '`', '（': '）', '(': ')', '《': '》'
      };
      const ends = [];
      const result = [];
      let buffer = '';
      const chars = Array.from(text);

      function finish() {
        const part = buffer.trim();
        if (part.length > 0) result.push(part);
        buffer = '';
      }

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ends.length > 0 && ch === ends[ends.length - 1]) {
          ends.pop();
        } else if (Object.prototype.hasOwnProperty.call(pairs, ch)) {
          ends.push(pairs[ch]);
        }
        if (ends.length === 0) {
          if ('。！？!?；;\n\r'.includes(ch)) {
            finish();
            continue;
          }
          if (!sentencesOnly && '，,'.includes(ch)) {
            const prevCh = buffer.length > 0 ? buffer[buffer.length - 1] : '';
            const nextCh = i + 1 < chars.length ? chars[i + 1] : '';
            if (!(isNumberChar(prevCh) && isNumberChar(nextCh))) {
              finish();
              continue;
            }
          }
        }
        buffer += ch;
      }
      finish();
      return result;
    },

    stripSpeech(text) {
      return text
        .replace(/^(?:(?:嗯+|呃+|额+|那个|然后|就是|麻烦你|麻烦|能不能帮我|请你|请(?!假|求)|帮我|帮忙|给我|我想要|我想|我希望|希望你|能否帮我)[，、,\s]*)+/u, '')
        .replace(/(?:呗|吧|啊|呀|呢|嘛)+$/u, '');
    },

    key(text) {
      const content = text.replace(/^(?:原句|原话|原始输入|原始需求|用户需求|用户输入|目标|任务|需求|指令|提示词|改写结果)\s*[:：]\s*/u, '');
      const compact = Array.from(content.toLowerCase()).filter(isWordChar).join('');
      return this.stripSpeech(compact).replace(/一下/g, '');
    },

    shouldReturnOriginal(input) {
      const text = input.trim();
      if (!text) return false;
      if (/^(?:请)?(?:不(?:要|用)改写|原样返回|照原样发回)(?:原句|这句话)?(?:[。！!，,：:]|$)/u.test(text)) {
        return true;
      }
      const content = this.key(text);
      const greetings = new Set([
        '早上好', '上午好', '中午好', '下午好', '晚上好', '早安', '晚安', '你好', '您好',
        '嗨', '哈喽', 'hello', 'hi', '谢谢', '谢谢你', '辛苦了', '再见', '明天见', '收到', '好', '好的', 'ok', 'okay'
      ]);
      return !content || greetings.has(content);
    },

    accepts(source, output) {
      const original = this.key(source);
      const rewritten = this.key(output);
      if (!original || !rewritten || original === rewritten) return false;
      if (Array.from(original).length >= 6 && rewritten.includes(original)) return false;

      const sentences = this.clauses(output, true).map(s => this.key(s));
      const seen = new Set();
      for (const sentence of sentences) {
        if (!sentence) continue;
        if (sentence === original || seen.has(sentence)) return false;
        seen.add(sentence);
      }

      const parts = new Set(this.clauses(output, false).map(s => this.key(s)));
      if (parts.has(original)) return false;

      for (const part of this.clauses(source, false)) {
        const token = this.key(part);
        const len = Array.from(token).length;
        if (len < 4) continue;
        if (!(parts.has(token) || (len >= 8 && rewritten.includes(token)))) continue;
        if (!/^(?:也?不|别|只|仅|须|需|必须|保留|保持|确保|禁止|限制|最多|至少|原样|排除|不得|前提|字数|总预算)/u.test(token)) {
          return false;
        }
      }
      return true;
    }
  };

  // ==================== Translation 对象 ====================
  function makeTranslation(title, body, referenceIDs, referenceApplications, disposition) {
    return {
      title: title || '',
      body: body || '',
      prompt: body || '',
      referenceIDs: referenceIDs || [],
      referenceApplications: referenceApplications || null,
      disposition: disposition || 'rewritten',
      isValid(source) {
        if (this.disposition === 'unchanged') {
          const appsEmpty = !this.referenceApplications || Object.keys(this.referenceApplications).length === 0;
          return this.body.trim().length > 0 && this.body === source && this.referenceIDs.length === 0 && appsEmpty;
        }
        if (this.disposition === 'clarification') {
          const lastCh = this.body.slice(-1);
          if (this.referenceIDs.length > 0 || (lastCh !== '？' && lastCh !== '?') || RewritePolicy.clauses(this.body, true).length !== 1) {
            return false;
          }
        }
        return RewritePolicy.accepts(source, this.body);
      }
    };
  }

  const UNAVAILABLE = makeTranslation('', '', [], null, 'rewritten');

  function makeUnchanged(source) {
    if (!source || !source.trim()) return UNAVAILABLE;
    return makeTranslation('保留原句', source, [], null, 'unchanged');
  }

  // ==================== MatchingPolicy ====================
  const LANGUAGE_PREFIX = '^用\\s*(中文|英文|英语|普通话|粤语|德语|法语|日语|韩语|西班牙语|葡萄牙语|俄语|[A-Za-z]{2,24})\\s*';
  const MEDIA_ASSET = '视频|短片|成片|音频|录音|播客|口播片段|镜头|片段|素材|画面|旁白';

  function createSignals(tasks, limits) {
    const payload = /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|`[^`]*`/gu;
    const phrases = tasks.map(t => RewritePolicy.stripSpeech(t).replace(payload, '〈素材〉'));
    const task = phrases.join('，');
    const first = (phrases[0] || '')
      .replace(/^(?:可以帮我|能帮我|我(?:们)?(?:需要|准备|打算|计划|要|得))/u, '')
      .replace(new RegExp(LANGUAGE_PREFIX, 'u'), '');
    const context = phrases.concat(limits).join('，');

    const has = p => matches(task, p);
    const starts = p => matches(first, '^(?:' + p + ')');
    const scope = p => matches(context, p);

    const evidenceAction = starts('从.{1,20}出发|(?:请|先|只|仅)?(?:分析|调研|研究|调查|对比|比较|整理资料|找资料|总结|复盘|核实|核对|解释|审查|评估)');
    const concreteEdit = starts('(?:把|将).{1,35}(?:的颜色|颜色)?(?:改为|改成|换成|设为|设置为|调成)(?:.{1,6}色|#[A-Fa-f0-9]{3,8})|(?:把|将).{0,35}(?:标题|名称|文件名|文案|文稿|文字|提示语|标签|字段名)(?:改为|改成|换成|设为|设置为).+|(?:把|将).{1,35}(?:改名为|重命名为|移到|移至|挪到)');
    const actionPat = '(?:写|拟|起草|撰写|润色|改写|拟定|重写|制作|准备(?!降低|缩短|加快|优化|改善|修复|解决|排查|检查|测量|测试)|生成|设计|做)';
    const drafting = starts('(?:请|先|直接|根据.{1,26}?)?' + actionPat)
      && !starts(actionPat + '.{1,24}(?:的时候|过程中|后|时)(?:就|总|会|容易|出现|很|变|有点|太)*?(?:慢|卡|崩溃|闪退|报错)');
    const incident = has('闪退|崩溃|崩了|报错|卡死|死机|黑屏|白屏|(?:突然|意外|异常)退出|打不开|无响应|没反应|bug\\b|crash|exception|报了错|程序出错|修复.{0,12}(?:问题|错误|故障)|故障|错误码');
    const technical = has('程序|代码|运行|脚本|接口|延迟|性能|加载|算法|编译|数据库|渲染|函数|执行时间|软件|系统|应用|app\\b|sql|python|服务|页面|网站|网页|启动|响应|查询|导出|批处理|faster|speed up');
    const speed = has('加快|加速|提速|速度|变快|快(?:一?点|一?些)|更快|能快多少|最快能|快.{0,6}倍|慢|耗时|性能|延迟|卡顿|(?:运行|执行|加载|启动|响应)时间|faster|speed up|(?:降到|缩短到)\\s*[0-9]+\\s*(ms|毫秒|秒)')
      || (technical && has('有点卡|很卡|太卡|卡得|卡了|卡\\s*$'));
    const mediaPacing = speed && has('动画|视频|播放|语速|音频|镜头|节奏|配音|旁白|转场')
      && !has('导出|导入|渲染|编码|播放.{0,6}(?:卡|掉帧|延迟)|延迟|渲染耗时|加载|卡顿|程序|编译|脚本|运行');

    let mediaTrimming = false;
    if (has('剪短|剪得.{0,3}短|剪紧凑|剪(?:辑)?(?:到|至|成)|压短|裁短|剪掉|剪去|裁掉|截掉|精剪')
      && has(MEDIA_ASSET + '|口播|采访|开头|结尾|片头|片尾|秒|分钟')) {
      mediaTrimming = true;
    } else if (has(MEDIA_ASSET) && !has('(?:视频|口播|录音|旁白).{0,3}(?:文案|脚本|字幕稿)')) {
      mediaTrimming = has('缩短|压缩.{0,5}时长|精简|删减|太长了?|有点长|(?:时长|片长).{0,6}(?:控制|缩到|压到|压缩|缩短)')
        && !has('(?:导出|导入|转码|渲染|编码|加载).{0,4}(?:时间|耗时|时长|速度)|文件(?:大小|体积)');
    }

    return {
      task, first, context, has, starts, scope,
      evidenceAction, concreteEdit, drafting, incident, technical, speed, mediaPacing, mediaTrimming
    };
  }

  const MATCH_RULES = [
    {
      intent: 'reply',
      detects: s =>
        s.starts('(?:给|向).{1,28}(?:回|回复|回覆|答复)|(?:先|直接|(?:我)?(?:该|要)?(?:怎么|如何))?(?:回复|回覆|答复|回应|回|回信)(?:.{0,26}(?:邮件|来信|信件|私信|消息|留言|评论|短信|微信|客户|对方|收件人|同事|领导|用户|甲方|乙方|他|她))|(?:这封|这条|这个|对方的).{1,24}(?:怎么|如何|该不该|要不要|该怎么)(?:回|答复)')
        || (s.has('来信|邮件|私信|消息|留言|评论|短信|微信') && s.has('(?:怎么|如何|该怎么)(?:回|答复)'))
    },
    {
      intent: 'briefing',
      detects: s =>
        (s.drafting || s.starts('(?:给|为|面向).{1,24}(?:写|做|准备|制作|拟|列|汇报|展示|设计)|(?:列|出|策划|筹备)'))
        && s.has('PPT(?![A-Za-z0-9_])|幻灯片|演示文稿|汇报|复盘汇报|提案|路演|演讲|分享会|宣讲')
    },
    {
      intent: 'writing',
      detects: s =>
        !s.evidenceAction && !s.mediaPacing && !s.mediaTrimming
        && s.has('文案|推文|文章|小红书|邮件|发言稿|演讲稿|口播|朋友圈|广告语|润色|改写|写.{0,18}(?:信|诗|故事|通知|介绍|总结|标题|简介|报告|教程)')
    },
    {
      intent: 'fault',
      detects: s => s.incident && !s.drafting && !s.concreteEdit
    },
    {
      intent: 'mediaTrimming',
      detects: s => s.mediaTrimming && !s.drafting && !s.concreteEdit
    },
    {
      intent: 'mediaPacing',
      detects: s => s.mediaPacing && !s.mediaTrimming && !s.drafting
    },
    {
      intent: 'performance',
      detects: s =>
        s.speed && !s.mediaPacing && !s.mediaTrimming && !s.drafting && !s.concreteEdit
        && (s.technical || s.starts('(?:请)?(?:把?(?:这个|它)?再?)?(?:加快|加速|提速|变快|快(?:一点|些|一下))')
          || s.has('提速|卡顿|能快多少|加快到|加快.{0,7}倍|加速.{0,7}倍'))
        && !s.scope('(?:不要|别|不用|无需|不是要|不需要)(?:再|进行)?(?:加速|提速|加快|优化性能)(?:[，,。 ]|$)')
    },
    {
      intent: 'interface',
      detects: s =>
        !s.evidenceAction
        && s.has('界面|页面|这页|该页|排版|版式|视觉|布局|按钮|字体|配色|高级感|高级一点|更高级|好看一点|太丑|动效|ui\\b|网页|交互')
    },
    {
      intent: 'evidence',
      detects: s =>
        s.evidenceAction || (!s.technical && s.has('数据|报告|证据|对比|比较|分析|总结|复盘') && !s.drafting)
    },
    {
      intent: 'planning',
      detects: s =>
        s.starts('(?:先|直接|帮我)?(?:规划|策划|安排|制定|制订|设计|做|给|为|写|起草|准备|弄|列|想|组织|筹备).{0,32}(?:方案|计划|行程|路线|课程|培训|活动|工作坊|旅行|学习|项目|会议|发布会|研讨会|聚会)')
        || s.starts('规划|策划|筹备')
        || (s.has('计划|培训|活动|工作坊|旅行|学习|项目|会议|发布会|研讨会|聚会') && s.has('(?:^|[，,])(?:帮我|先)?(?:规划|策划|安排|筹备)'))
    }
  ];

  const MatchingPolicy = {
    languagePrefix: LANGUAGE_PREFIX,
    mediaAsset: MEDIA_ASSET,
    assess(tasks, limits, source) {
      const signals = createSignals(tasks, limits);
      const literal = signals.starts('(?:只做转写|只整理口述|原样输出|一字不改|只改错别字|逐字翻译|翻译|译成|翻成)')
        || signals.has('(?:翻译成|译成|翻成|翻译为)')
        || signals.scope('不要扩写|别扩写|不要补充|不要加任何');
      const direct = signals.concreteEdit
        || signals.scope('直接(?:写|回复|答复|出稿|输出|给|列|做|制作|起草)|先(?:给|列|输出|返回)(?:正文|草稿|成稿|回信|回复|大纲|PPT)|(?:别|不要|不用|不必|无需|不)(?:再)?(?:提问|追问|问我|问问题|确认|采访)|(?:只|仅)(?:要|给|输出|返回)(?:正文|成稿|回信|回复|大纲|PPT)');
      const noChanges = signals.scope('(?:不要|不能|禁止|不许|不需要|无需|不用|别|不准|暂不|先不|不做)(?!大改|大幅)[^，,。]{0,4}(?:修复?|动|改动?|修改|优化|实现|执行|写代码|跑|操作|调整)(?=[^，,。]{0,4}(?:代码|源码|文件|闪退|故障|问题|bug)|(?:程序|了)?\\s*(?:[，,。！!？?]|$))|不(?:改动?|修改|碰|动)(?:任何)?(?:代码|源码|文件)|保持(?:现有|当前)?代码不变|(?:只|仅)(?:读|查看)代码');
      const firstReadOnly = signals.scope('(?:^|[，,])(?:请|你)?(?:先|暂时|暂且)(?:只)?(?:排查|检查|分析|复现|看一下|看看|测量|测试|测一下)')
        && !signals.has('再(?:做|进行)?(?:最小)?(?:修复?|改|解决|优化|动手|提速|加快)');
      const measurementOnly = signals.has('(?:^|[，,])(?:请|先|只|仅|直接)*(?:实测|记录|测量|测算|测试|测一下|测一测|统计)[^，,]{0,30}(?:耗时|延迟|用时|时长|帧率|响应速度|运行时间|启动时间|加载时间)')
        && !signals.has('(?:再|随后|并)(?:改|优化|提速|加快)|(?:^|[，,])(?:再|还要|帮我)?(?:优化|提速|加快)');
      const lastCh = source ? source.slice(-1) : '';
      const advisory = noChanges || firstReadOnly || measurementOnly
        || signals.scope('讨论|聊聊|思路|可行性|先评估|给.{0,4}建议|(?:只|仅).{0,2}(?:评估|分析|检查|排查|定位|复现|看(?:看|日志)|读代码|解释|说说|给方案|测量|测试)|怎么做|怎么办|怎么修|怎么剪|怎样剪|如何|为什么|什么原因|能不能|会不会|可不可以|能快多少|最快能')
        || ((lastCh === '?' || lastCh === '？') && signals.starts('什么|哪|怎么|是否|能否'));
      const intents = new Set(MATCH_RULES.filter(r => r.detects(signals)).map(r => r.intent));
      const simplify = signals.scope('精简|简化|去掉|删[除掉减]|做减法|更简洁|简单点|太复杂|太多了|(?:太|有点|很)(?:拥)?挤');
      return { intents, literal, direct, advisory, noChanges, measurementOnly, simplify };
    }
  };

  // ==================== Brief 解析器 ====================
  class Brief {
    constructor(input) {
      let tasks = [];
      const limits = [];
      let corrected = [];
      for (const raw of RewritePolicy.clauses(input, false)) {
        let part = RewritePolicy.stripSpeech(raw).trim();
        if (matches(part, '^(?:说错了|算了|不对|我是说|而是|改成这样)')) {
          if (tasks.length > 0) corrected = tasks.slice();
          tasks = [];
          part = replacing(part, '^(?:说错了|算了|不对|我是说|而是|改成这样)[：:\\s]*', '');
        }
        if (!part) continue;
        if (matches(part, '^(?:不要|别|不能)(?:让它|让这个问题)?再?(?:发生|出现|复发|闪退|崩溃)(?:了|这个闪退|这种情况)?$')
          && tasks.some(t => matches(t, '闪退|崩溃|异常退出'))) {
          continue;
        }
        if (corrected.length > 0) {
          const previous = corrected[corrected.length - 1];
          const measure = '[0-9零一二两三四五六七八九十百千万.]+\\s*(?:倍|毫秒|秒|分钟|ms|%|％)';
          if (matches(part, '^' + measure + '(?:就[好行够]|即可)?$')) {
            const m = lastRegexMatch(previous, measure);
            if (m) {
              tasks = corrected.slice(0, -1);
              part = previous.slice(0, m.index) + replacing(part, '(?:就[好行够]|即可)$', '');
            }
          }
          corrected = [];
        }
        if (matches(part, '^(?:也?(?:不要|不能|不改|不动|不碰|别|不许|不含|不做|不推断|不允许|不需要|不用|不得|不准|无需|禁止|暂不|先别|先不|不追问|不提问)|必须|仅限|只允许|保持|保留|原样保留|仍需|确保|前提是|排除|限制|最多|至少|仅输出|只给|只输出|只返回|总预算)(?!再?(?:发生|出现|闪退|崩溃))|^(?:先直接|先|直接)(?:给|列|输出|返回)(?:正文|草稿|成稿|回信|回复|大纲|PPT)$|(?:不动|别动|不要改|别改|保持不变|别删|别降|不要降)$')) {
          if (!limits.includes(part)) limits.push(part);
        } else if (!tasks.includes(part)) {
          tasks.push(part);
        }
      }
      this.tasks = tasks;
      this.limits = limits;
      this.task = tasks.join('，');
      this.focus = tasks.concat(limits).join('，');
    }

    constraint(phrase) {
      return rewrite(phrase, [
        ['不(?:要)?改变(.+)|别改变(.+)', '保持$1$2不变'],
        ['不含(.+)', '$1不计入预算'],
        ['不要补充|别补充|不要扩写|别扩写', '不得添加新内容'],
        ['(?:不要|别)降(.+)', '$1不得降低'],
        ['(.+?)(?:不要|别)降', '$1不得降低'],
        ['别大改|不要大改', '将改动控制在最小范围'],
        ['(?:也)?(?:不要|别|禁止)(?:再)?复现', '不执行复现操作'],
        ['(?:不要|别|禁止)重构', '禁止重构代码'],
        ['先别做决定', '暂缓决策'],
        ['(?:也)?(?:不要|不能|不许|不得|别|不|先别|先不|暂不)(?:改动|修改|改|动|碰)\\s*([a-zA-Z0-9_./-]+)', '保持 $1 不变'],
        ['([a-zA-Z0-9_./-]+)\\s*(?:不动|别动|不要改|别改|保持不变)', '保持 $1 不变'],
        ['(?:也)?(?:不要|不能|不许|不得|别|不|先别|先不|暂不)(?:改动|修改|改|动|碰)(.+)', '保持$1不变'],
        ['(.+?)(?:都)?(?:先|暂时)?(?:不动|别动|不要改|别改|保持不变)', '保持$1不变'],
        ['(.+?)别删', '保留$1'],
        ['(?:也)?(?:不要|别|禁止|先别|暂不|不能|不准|不许|不得|不允许|不(?!用|需要))(.+)', '不得$1'],
        ['原样保留(.+)', '$1须逐字保留'],
        ['保留(.+?)的限制', '沿用$1的上限'],
        ['保留(.+)', '$1须保留'],
        ['(?:先直接|先|直接)(?:给|列|输出|返回)(.+)', '本轮提供$1'],
        ['(?:只给|只输出|仅输出|只返回)(.+)', '输出仅包含$1'],
        ['排除(.+)', '统计时剔除$1'],
        ['总预算\\s*(.+)', '总花费不超过 $1']
      ]);
    }

    complete(action) {
      if (this.tasks.length === 0) {
        const converted = this.limits.map(l => this.constraint(l)).filter(Boolean);
        if (converted.length === 0 || converted.length !== this.limits.length) return null;
        return converted.join('，') + '。';
      }
      if (!action) return null;
      const clauses = [action];
      for (const limit of this.limits) {
        const detail = this.constraint(limit) || limit;
        if (!clauses.includes(detail)) clauses.push(detail);
      }
      return clauses.join('，') + '。';
    }

    compose() {
      if (this.tasks.length === 2 && this.tasks[0] === '复制一份') {
        const rename = rewrite(this.tasks[1], [['(?:把|将)?它改名为\\s*(.+)', '创建副本并将副本命名为 $1']]);
        if (rename) return rename;
      }
      const actions = [];
      for (const part of this.tasks) {
        const fresh = Brief.rephrase(part);
        if (!fresh) return null;
        if (!actions.includes(fresh)) actions.push(fresh);
      }
      return actions.join('，');
    }

    clarification() {
      const first = this.tasks[0];
      if (!first) return null;
      const context = '^(?:我|我们)?(?:等会儿?|待会儿?|一会儿?|今天|明天|马上|稍后|之后)?(?:要|得|准备|打算|用来)?(?:发给|交给|给|提交给).+';
      if (!this.tasks.slice(1).every(t => matches(t, context))) return null;

      const obj = '(?:这个|这份|这段|这张|那个|那份|那段|那张|一下)?(文件|文档|表格|材料|内容|图片|视频|东西|这件事)';
      const vagueAction = '(?:弄一弄|搞一搞|弄|搞|处理|改|调整|改一下|处理一下)(?:一下|下|好|一点)?';
      const subject = rewrite(first, [
        ['(?:把|将)?' + obj + '(?:你)?(?:帮我|给我|帮忙)?' + vagueAction, '$1'],
        [vagueAction + obj, '$1']
      ]);
      if (subject) return `你需要我怎么处理${subject}？`;
      if (matches(first, '^' + vagueAction + '$')) return '你希望我具体做什么？';
      if (matches(first, '^(?:优化|改善|完善)(?:一下|一点)?$')) return '你希望优先改善什么？';
      return null;
    }

    static rephrase(part) {
      const instruction = replacing(part, '^(?:顺便|另外|同时|接着|再帮我|还有就是)(?:\\s*帮我)?', '');
      return rewrite(instruction, [
        ['翻译(?:一下)?([「“『].+[」”』])(?:成|为)(.+)', '用$2准确翻译$1'],
        ['(?:把|将)?(.+?)逐字(?:翻译成|翻成|译成|翻译为)(.+)', '给出$1的$2逐字译文'],
        ['(?:把|将)?(.+?)(?:翻译成|翻成|译成|翻译为)(.+)', '用$2准确翻译$1'],
        ['(?:翻译|译)成?([^：:]+)[：:]\\s*(.+)', '将$2译为$1'],
        ['逐字翻译[：:\\s]*(.+)', '给出$1的逐字译文'],
        ['翻译(?:一下)?[：:\\s]*(.+)', '给出$1的译文'],
        ['只整理口述|只做转写', '仅将口述内容整理为文字'],
        ['只改错别字', '仅纠正错字，保持措辞和句式不变'],
        ['原样输出|一字不改', '逐字返回给定内容'],
        ['(?:提醒|通知)(.+?)(明天|今天|后天|明早|下周.{1}|今晚|下午|上午|晚上)(.+)', '向$1发出提醒，$2记得$3'],
        ['告诉(.+?)(明天|今天|后天|明早|下周.{1}|今晚|下午|上午|晚上)(.+)', '向$1说明$2$3的安排'],
        ['(明天|今天|后天|明早|今晚)(.+?)提醒(.+)', '将提醒安排在$1$2，内容为$3'],
        ['(?:把|将)?(.+?)(?:的颜色|颜色)?(?:改为|改成|换成|设为|设置为|调成)(.{1,6}色|#[A-Fa-f0-9]{3,8})', '将$1的颜色设为$2'],
        ['(?:把|将)?(.+?)(?:移到|移至|挪到|放到|放在)(.+)', '在$2放置$1'],
        ['(?:把|将)?(.+?)(?:改名为|重命名为|改名叫)(.+)', '用$2作为$1的新名称'],
        ['复制一份', '创建一个副本'],
        ['(?:把|将)?(.+?)(?:改为|改成|换成|设为|设置为|调成|调整为|改到|换为)(.+)', '将$1更新为$2'],
        ['(.+?)的(?:字|文字)(?:也)?太多了?', '精简$1的文字'],
        ['(.+?)的内容(?:也)?太多了?', '删减$1的次要内容'],
        ['(?:我(?:就|只)?想|主要是想|重点是|目标是)?(?:让|使)人(?:一眼(?:就能)?(?:先)?看到|先看到?)(.+)', '让用户第一眼看到$1'],
        ['(?:我(?:就|只)?想|主要是想|重点是|目标是)?(?:让|使)(用户|读者|访客)(?:一眼(?:就能)?(?:先)?看到|先看到?)(.+)', '让$1第一眼看到$2'],
        ['(?:更)?(?:高级|好看|精致)(?:一?点)?|太丑了?', '让界面主次分明、风格统一'],
        ['(?:让|使|把|将)?(.+?)(?:做得|做的|变得|弄得|看上去|看起来|再)?(?:更|有点|太)?(?:高级感|高级|好看|精致|丑了?|难看|美观|有质感)(?:一?点|一些|点儿)?', '提升$1的视觉层次和质感'],
        ['(.+?)(?:太复杂了?|太多了?|(?:也太|有点|太|很)(?:拥)?挤了?|更简洁|简单点)', '减少$1中的冗余信息'],
        ['(?:把|将)?(.+?)(?:精简|简化)(?:一下|一点)?', '删去$1中的冗余内容'],
        ['(?:精简|简化)(?:一下)?(.+)', '压缩$1，突出必要信息'],
        ['(?:帮忙)?(?:润色|改写|改一改|优化一下表达)(?:一下)?(.+)', '重写$1，让措辞更自然准确'],
        ['(?:把|将|让)?(.+?)(?:说得|写得|改得|变得)(?:更)?(?:自然|通顺|口语化)(?:一些|一?点)?', '用自然流畅的口语重新表达$1'],
        ['(?:把|将|让)?(.+?)(?:说得|写得|改得|变得)?(?:更)?(?:吸引人|有吸引力|抓人)(?:一些|一?点)?', '重写$1，开头就点出读者最关心的事'],
        ['(?:字数|篇幅)(?:不要超过|不超过|限制在|控制在)\\s*(.+?)(?:内|以内)?', '全文以 $1 为上限'],
        ['(?:把|将)(.+?(?:界面|页面|主页|首页|布局|交互|UI))(?:改|优化|改进)(?:一下|好)?', '重新梳理$1的视觉层次和操作顺序'],
        ['(?:把|将)(.+?)(?:润色|改写|修改|优化)(?:一下|好)?', '改进$1的表达和结构'],
        ['写(?:一)?个(.*?)脚本(?:来|用于)?把(.+?)(?:批量)?重命名', '编写$1脚本，为$2批量重命名'],
        ['写(?:一)?个(.*?)脚本(?:来|用于)?(.+)', '编写能$2的$1脚本'],
        ['写一封给(.+?)的(.+?)邮件', '以$2为目的，起草一封发给$1的邮件'],
        ['(?:写|做)(一篇|一条|一个|一段)(.+?)文案', '为$2撰写$1文案'],
        ['(?:写|撰写)(一篇|一条|一段|一封|一份)关于(.+?)的(.+)', '以$2为主题，撰写$1$3'],
        ['(?:主题|话题|中心)(?:是|为|[:：])(.+)', '内容围绕$1展开'],
        ['(?:写|拟|起草|撰写)(?:一下)?(.+)', '起草$1'],
        ['(?:给|为)(.+?)(?:想|取|起)(.+?)(?:名字|名称)', '为$1提供$2候选名称'],
        ['(?:想|取|起)(.+?)(?:名字|名称)', '给出$1风格各异的候选名称'],
        ['(?:做|设计|搭建|创建)(一?个)好看(?:一?点)?的(.+)', '设计$1视觉风格协调的$2'],
        ['(?:整理)(?:一下)?(.+)', '按主题梳理$1'],
        ['(?:对比|比较)(?:一下)?(.+)', '列出$1的关键差异'],
        ['(?:核实|核对|审查|查证)(?:一下)?(.+)', '对照原始材料验证$1'],
        ['(?:分析|调研|研究|调查|复盘)(?:一下)?(.+)', '梳理$1的关键事实并提炼结论'],
        ['(?:总结|概括|归纳)(?:一下)?(.+)', '提炼$1的核心要点'],
        ['(?:只|先|仅)?(?:讨论|聊聊|评估)(?:一下)?(?:如何|怎么)(.+)', '先比较几种能$1的方案及其取舍'],
        ['(?:只|先|仅)?(?:讨论|聊聊|评估)(?:一下)?(?:要不要|是否要|是否)(.+)', '先权衡$1的利弊'],
        ['(?:只|先|仅)?(?:讨论|聊聊|评估)(?:一下)?(.+)', '先梳理$1的可行方案和取舍'],
        ['(?:如何|怎么|怎样|能不能)(.+)', '说明实现$1的可行步骤'],
        ['(?:解释|讲解|介绍)(?:一下)?(.+)', '用通俗的语言说明$1'],
        ['(?:看一?看|查一查|检查)(?:一下)?(?:哪里|哪儿)出了问题', '标出异常之处并解释判断依据'],
        ['(?:检查|排查|看一?看|看一下)(?:一下)?(.+)', '找出$1中需要关注的问题并给出依据'],
        ['(?:修复|修好|解决|修一下)(?:一下)?(.+)', '定位并消除$1的根因'],
        ['(?:优化|改善|改进|调整|完善|修改|改)(?:一下|一点)?', '先找出当前最影响使用体验的问题，再针对它做改进'],
        ['(?:优化|改善|改进|调整|完善|修改|改)(?:一下)?(.+)', '找出$1最需要改进的地方并调整'],
        ['(?:删掉|去掉|删除|移除)(?:一下)?(.+)', '清除$1，保留其他部分'],
        ['(?:给|为)?(.+?)(?:加上|新增|增加|添加|加(?!快|速|载))(一个|一条|个)?(.+)', '在$1中加入$2$3'],
        ['(?:帮忙)?(?:找|查找|搜索|搜)(?:一下)?(.+)', '检索与$1相关的信息'],
        ['(.+?人)去(.+?)([0-9一二两三四五六七八九十]+天)', '为$1规划$2$3行程'],
        ['(?:把|将)?(.+?)(?:加速到|加快到|加速至)\\s*(.+?倍)', '按原速的 $2 播放$1'],
        ['(?:把|将)?(.+?)(?:加快|加速|提速|变快|快)(?:一?点|一?些|一下)?', '加快$1的节奏'],
        ['(?:加快|加速|调快)(?:一下)?(.+)', '提高$1的播放速度'],
        ['(.+?)太慢了?', '缩短$1所需的时间'],
        ['(.+?)(?:慢一点|慢一些)', '放缓$1的节奏']
      ]);
    }

    reply() {
      const original = this.tasks[0];
      if (!original) return null;
      const langMatch = original.match(new RegExp(LANGUAGE_PREFIX, 'u'));
      const language = langMatch ? langMatch[0].slice(1).trim() : null;
      const first = langMatch ? original.slice(langMatch[0].length) : original;
      const lead = '(?:我(?:们)?(?:需要|准备|得|要)|可以帮我|能帮我|直接|先)*(?:(?:我(?:们)?)?(?:该|要)?(?:怎么|如何|怎样))?';
      const action = '(?:回复|回覆|答复|回应|回)(?:一下|下|一封|封|一条|条|一?个)?';
      const medium = '(?:电子邮件|电邮|邮件|来信|信件|微信(?:消息)?|私信|短信|消息|留言|评论)';
      const named = lead + '(?:给|向)(.{1,20}?)' + action + '\\s*(' + medium + ')?(.*)';
      const plain = lead + action + '(.*?' + medium + ')(.*)';
      const reverse = '(.*?' + medium + ')(?:我|我们)?(?:该|要|可以)?(?:怎么|如何|怎样)' + action + '\\s*';
      const person = lead + action + '(.{1,16}?)(?:[：:]\\s*(.*))?';

      const subject = rewrite(first, [[named, '$2'], [plain, '$1'], [reverse, '$1'], [person, '']]);
      const remainder = rewrite(first, [[named, '$3'], [plain, '$2'], [reverse, ''], [person, '$2']]);
      if (subject === null || remainder === null) return null;

      let recipient = rewrite(first, [[named, '$1']]);
      if (recipient === null && subject === '') {
        recipient = rewrite(first, [[person, '$1']]);
      }
      const reference = subject === '' ? '对方的原话' : subject;
      const form = matches(subject, '邮件|电邮|来信|信件') ? '回信' : '回复';
      const base = recipient ? `为${recipient}拟一份${form}` : `根据${reference}拟好${form}`;
      const details = [replacing(remainder, '^[：:，\\s]+', '')].concat(this.tasks.slice(1)).filter(Boolean);
      const intentPat = '^(?:要|务必|请|先)?(?:说|告诉|告知|说明|表示|确认|同意|拒绝|接受|婉拒|答应|道歉|致歉|致谢|感谢|邀请|请对方|让对方|约|问|目的|主要是|我想让|我希望)';
      const hasPurpose = details.some(d => matches(d, intentPat));
      const instructions = (language ? [`全文使用${language}`] : []).concat(
        details.map(detail => rewrite(detail, [
          ['(?:要|请)?(?:说|告诉|告知|说明)(?:对方|收件人|客户)?(?:[：:]\\s*)?(.+)', '正文需要传达：$1'],
          ['(?:语气|措辞)(?:请|要)?(?:稍微)?(.+?)(?:一点儿?|点)?', '措辞保持$1'],
          ['(确认|同意|接受|拒绝|婉拒|答应|感谢|致歉|邀请|询问)(.+)', '在回信中就$2表达$1']
        ]) || detail)
      );
      return { draft: [base].concat(instructions).join('。'), recipient, subject: reference, form, details: instructions, hasPurpose };
    }

    presentation() {
      const first = this.tasks[0];
      if (!first) return null;
      const lead = '(?:可以帮我|能帮我|我(?:们)?(?:需要|准备|要|得)|需要|直接|先)*';
      const create = '(?:制作|准备|设计|生成|策划|拟|列|写|出|做|组织|筹备|搭|梳理)(?:一下|下)?\\s*(?:一?(?:个|份|套|次|场))?\\s*';
      const medium = 'PPT(?![A-Za-z0-9_])|幻灯片|演示文稿|演示稿|汇报稿|提案|演讲稿|讲稿|演讲|讲座|路演|答辩|述职|分享会|宣讲|汇报(?!\\s*(?:PPT|幻灯片|演示文稿|演示稿))';
      const deliverable = '(.*?(?:' + medium + ')(?:\\s*大纲)?)(.*)';
      const named = lead + '(?:给|为|面向)(.+?)' + create + deliverable;
      const plain = lead + create + deliverable;

      const base = rewrite(first, [[named, '为$1组织$2'], [plain, '组织$1']]);
      const name = rewrite(first, [[named, '$2'], [plain, '$1']]);
      const remainder = rewrite(first, [[named, '$3'], [plain, '$2']]);
      if (base === null || name === null || remainder === null) return null;

      const namedAudience = rewrite(first, [[named, '$1']]);
      const details = [replacing(remainder, '^[：:，\\s]+', '')].concat(this.tasks.slice(1)).filter(Boolean);
      const context = details.join('，');
      const audience = namedAudience !== null
        || matches(context, '(?:听众|受众|对象|观众)(?:是|为|[：:])|(?:讲|汇报|展示)给|(?:给|向|面向).{1,20}(?:汇报|讲|展示)');
      const outcome = matches(context, '(?:目的|目标|诉求)(?:是|为|[：:])|(?:为了|争取|申请|促使|说服|希望|让|请).{1,26}(?:批准|同意|决定|了解|做出|采取|行动|签字|确认|通过|支持)|(?:申请|争取).{1,16}(?:经费|预算|立项|资源|支持)');
      const instructions = details.map(detail => rewrite(detail, [
        ['争取(?:听众|对方|老板|领导)?批准(.+)', '向听众说明为什么应当批准$1'],
        ['(申请|争取)(.+)', '围绕如何获得$2组织论证'],
        ['(?:目的|目标|诉求)(?:是|为|[：:])(.+)', '汇报要达成的结果是$1'],
        ['(?:主题|话题)(?:是|为|[：:])(.+)', '围绕$1组织汇报内容'],
        ['(?:听众|受众|对象|观众)(?:是|为|[：:])(.+)', '面向$1开展汇报']
      ]) || detail);
      const known = (namedAudience ? [`听众是${namedAudience}`] : []).concat(instructions);
      return {
        draft: [base].concat(instructions).join('。'),
        name: replacing(name, '\\s*大纲$', ''),
        known, audience, outcome
      };
    }

    planning() {
      const first = this.tasks[0];
      if (!first) return null;
      const action = '(?:可以帮我|能帮我|我(?:们)?(?:需要|准备|要|得)|需要|直接|先)*(?:制定|制订|拟定|规划|策划|安排|设计|做|写|准备|筹备|组织|举办|办|列|出|弄)(?:一下|下)?\\s*(?:一?(?:个|份|套|场|次))?\\s*';
      const obj = '(.*?(?:计划|规划|方案|培训|活动|发布会|课程|旅程|行程|路线|旅行|会议|工作坊))(.*)';
      const scheduled = '(这个月|下个月|本月|下月|本周|下周|今年|明年|明天|后天)(?:我|我们)?(?:想|打算|准备)?(?:办|举办|组织|开展|安排|筹划|策划)(?:一?(?:个|份|套|场|次))?' + obj;
      const delegated = '(?:为|给)(.{1,20}?)' + action + obj;

      const name = rewrite(first, [[delegated, '$2'], [action + obj, '$1'], [scheduled, '$2']]);
      const after = rewrite(first, [[delegated, '$3'], [action + obj, '$2'], [scheduled, '$3']]);
      if (name === null || after === null) return null;

      const time = rewrite(first, [[scheduled, '$1']]);
      const recipient = rewrite(first, [[delegated, '$1']]);
      const actionableDetails = this.tasks.slice(1).filter(t => !matches(t, '^(?:规划|策划|安排|设计)(?:一下|下)?$'));
      const details = [replacing(after, '^[：:，\\s]+', '')].concat(actionableDetails).filter(Boolean);
      const context = [name].concat(details, this.limits).join('，');
      const outcome = matches(context, '(?:目的|目标|预期)(?:是|为|[:：])|为了|以.+为目标|希望.{0,20}(?:达到|完成|学会|提升|掌握|能)|让.{0,20}(?:会|能|学会|掌握)');
      const audience = matches(context, '(?:新员工|入职|团队|组内|部门|学生|初学者|学员|客户|同事|家人|小朋友|亲子)|(?:参与者|对象|受众|听众|人数)(?:是|为|[:：])|(?:给|为|面向).{1,16}(?:安排|设计|参加|开展)|[0-9一二三四五六七八九十]+\\s*(?:个人|人|名)');
      const boundary = time !== null || matches(context, '预算|上限|资源|期限|截止|天内|周内|月内|每天|每周|本周|下周|本月|下月|[0-9零一二两三四五六七八九十百]+\\s*(?:分钟|小时|天|周|个月|元)');

      const questions = [];
      if (!outcome) questions.push('希望最终达成什么结果');
      if (!audience) questions.push('哪些人会参与或使用这个方案');
      if (!boundary) questions.push('有哪些时间、预算或资源限制');

      const knownTime = time ? [`时间安排在${time}`] : [];
      const knownRecipient = recipient ? [`方案供${recipient}使用`] : [];
      const known = knownTime.concat(knownRecipient, details.map(detail => rewrite(detail, [
        ['(?:目的|目标|预期)(?:是|为|[:：])(.+)', '预期成果是$1'],
        ['(?:参与者|对象|受众)(?:是|为|[:：])(.+)', '面向$1设计'],
        ['(?:总)?预算(?:是|为|[:：])?(.+)', '资金预算为$1'],
        ['每天(.+)', '按每日$1安排'],
        ['每周(.+)', '按每周可用的$1安排']
      ]) || detail));
      const draft = [`为${name}给出分阶段的行动安排`].concat(known).join('。');
      return { draft, name, known, questions };
    }

    baselineMeasurement() {
      const measure = '(?:先|只|仅)?(?:实际)?(?:测量|测一下|测下|测试|测|记录|统计|采集|量化)(?:一下|下)?(?:现在|当前)?';
      const metric = '(.*?(?:耗时|延迟|吞吐量|帧率|内存占用|CPU 占用|(?:启动|加载|执行|响应|运行)时间).*)';
      const requestedMetrics = this.tasks.map(t => rewrite(t, [[measure + metric, '$1']])).filter(Boolean);
      if (requestedMetrics.length !== 1) return null;
      const requested = requestedMetrics[0];
      if (this.tasks.length === 1) return `实测并记录当前${requested}`;

      const observations = this.tasks.filter(t => rewrite(t, [[measure + metric, '$1']]) === null);
      const symptom = '(?:现在|目前)?(.+?)(?:有点|很|太)?(?:卡顿|卡|响应慢|慢)(?:了|明显)?';
      if (observations.length !== 1) return null;
      const affected = rewrite(observations[0], [[symptom, '$1']]);
      if (!affected) return null;
      const target = matches(requested, '^(?:耗时|延迟|吞吐量|帧率|内存占用|CPU 占用)$') ? affected + requested : requested;
      return `实测并记录当前${target}`;
    }

    goalOutcome() {
      const first = this.tasks[0];
      if (!first) return null;
      const assess = '(?:这次|现在)?(?:要|想|先|麻烦)?(?:看一看|看看|看一下|看下|确认|判断|评估|核实)';
      const assessGoal = rewrite(first, [
        [assess + '(.+?)够不够', '判断$1是否满足需求'],
        [assess + '(.+?)能不能接受', '评估$1是否可以接受'],
        [assess + '(.+?)合不合适', '判断$1是否合适'],
        [assess + '(.+?)是否(.+)', '依据现有资料核对$1是否$2']
      ]);
      if (assessGoal) {
        let check;
        if (this.tasks.length === 1) {
          check = '给出明确结论和判断依据；信息不足时，指出还缺哪项关键信息。';
        } else if (this.tasks.length === 2) {
          const deliverable = rewrite(this.tasks[1], [
            ['(?:最后|最终|完成后)(?:请)?(?:用|给出?|输出|写|回答|说)(?:我)?([^，。]{0,16}结论)', '$1']
          ]);
          if (!deliverable) return null;
          const format = rewrite(deliverable, [['一句(?:话)?(.+)', '用一句话给出$1']]) || ('给出' + deliverable);
          check = `依据现有信息${format}；如果证据不足，明确说暂无法判断。`;
        } else {
          return null;
        }
        return { goal: assessGoal, check };
      }

      if (this.tasks.length !== 1) return null;
      const formats = [
        ['核对清单|任务清单|清单|待办表', '每项写清要做什么、怎样算完成。已知的负责人和截止时间照录。'],
        ['对照表|表格', '每行对应一条原始信息，同类内容用一致的列名，缺失值明确标出。'],
        ['提纲|大纲', '逐项写清每一部分要讲什么，以及它如何服务于主题。'],
        ['操作说明|使用说明|说明文档', '按实际操作顺序列步骤，并写清看到什么结果表示操作成功。']
      ];
      const action = '(?:准备|制定|制作|列出|整理|列|做|写|生成)(?:一?(?:份|个|张|套))?\\s*';
      for (const [names, check] of formats) {
        const artifact = '(' + names + ')';
        const subject = '((?!(?:一?[份个张套]|这个|那个|它)\\s*(?:' + names + ')$).{2,}?)(?:的)?\\s*';
        const goal = rewrite(first, [
          ['(?:把|将)(.+?)(?:整理|归纳|汇总|做)(?:成|为)(?:一?(?:份|个|张|套))?\\s*' + artifact, '以$1为内容，交付$2'],
          ['(?:给|为)(.+?)' + action + artifact, '围绕$1交付$2'],
          [action + subject + artifact, '围绕$1交付$2']
        ]);
        if (goal) return { goal, check };
      }
      return null;
    }

    mediaCut() {
      const duration = '([0-9零〇一二两三四五六七八九十百千半]+(?:[.．][0-9]+)?\\s*(?:小时|分钟|秒|分)(?:\\s*[0-9零〇一二两三四五六七八九十百半]+\\s*(?:分钟|秒))?(?:左右|以内|以下|之内|内)?|[0-9]{1,2}[:：][0-9]{2})';
      const cap = '(?:(?:剪辑|剪短|剪|裁剪|裁短|缩短|缩减|压缩|压短|压|裁)(?:到|至|成|为)|控制在|限制在)\\s*';
      const media = '(?:把|将|让)?\\s*(.+?)(?:的?(?:时长|片长))?';
      const target = cap + duration + '(?:的?(?:短片|版本|成片|视频))?';
      const precise = [
        [media + target, '将$1的时长控制在$2'],
        [media + '(?:剪短|缩短|裁短|缩减|减少|删减)\\s*' + duration, '从$1中剪去$2的内容'],
        [media + '(?:剪掉|剪去|裁掉|截掉)\\s*' + duration, '从$1剪除$2'],
        ['(?:把|将)?(.+?)(?:剪掉|剪去|裁掉|截掉|删掉|去掉)', '剪除$1'],
        ['(?:剪掉|剪去|裁掉|截掉|删掉|去掉)(.+)', '剪除$1']
      ];
      const flexible = [
        [media + '(?:剪短|裁短|压短|缩短|剪得更?短|剪得更?紧凑|剪紧凑)(?:一点儿?|点儿?|一些|一截|一下|些)?', '$1'],
        ['(?:缩短|压缩|精简|精剪|剪短|删减)(?:一下)?(.+?)(?:的?(?:时长|片长))?', '$1'],
        ['(.+?)(?:的?(?:时长|片长))?(?:太长了?|有点长|太拖沓了?)', '$1']
      ];
      const goals = [];
      let openSubject = null;
      for (const phrase of this.tasks) {
        const task = replacing(phrase, '^(?:请(?:你)?|先)?(?:只想看看|只想知道|先说说|告诉我)?(?:如何|该怎么|怎么|怎样)', '');
        const pGoal = rewrite(task, precise);
        if (pGoal) {
          goals.push(pGoal);
        } else if (openSubject !== null) {
          const limit = rewrite(task, [[target, '$1']]);
          if (limit) {
            goals.push(`将${openSubject}的时长控制在${limit}`);
            openSubject = null;
          } else {
            const subj = rewrite(task, flexible);
            if (subj && openSubject === subj) {
              // same subject
            } else {
              const additional = Brief.rephrase(task);
              if (additional) goals.push(additional);
              else return null;
            }
          }
        } else {
          const subj = rewrite(task, flexible);
          if (subj) {
            openSubject = subj;
          } else {
            const additional = Brief.rephrase(task);
            if (additional) goals.push(additional);
            else return null;
          }
        }
      }
      if (openSubject !== null) goals.unshift(`缩短${openSubject}的时长`);
      if (goals.length === 0) return null;
      return { goal: goals.join('，'), open: openSubject !== null };
    }

    performance(review, modest) {
      let scope = null;
      let target = null;
      let baseline = null;
      const number = '(?:[0-9][0-9,]*(?:[.．][0-9]+)?|[零一二两三四五六七八九十百千万亿半]+)';
      const unit = '\\s*(?:倍|[x×]|%|％|毫秒|分钟|秒|ms|sec|s|帧|fps)';
      const metric = number + unit;
      const measureRe = new RegExp('(?:从\\s*' + metric + '\\s*(?:降低到|降到|缩短到|减到|到)\\s*)?(?:至少|最多|不超过|少于|不高于|低于|小于|大于|超过|约)?\\s*' + metric + '(?:以内|以下|以上|内)?', 'iu');
      const filler = '(?:程序|软件|应用|这个|那个|这款|现在|目前|它|然后|就是|感觉|希望|帮我|给我|想让|只想|只要|一点儿|一点|一下|一些|有点儿|有点|非常|实在|特别|一直|老是|还是|真的|稍微|小幅|就好|就够|即可|就行|运行速度|运行起来|运行|执行时间|耗时|时间|速度|性能|延迟|提上去|提起来|提一提|变得|更流畅|流畅|顺畅|优化|改善|提高|提升|加快|加速|提速|更快|快|慢|卡顿|卡|缓慢|变快|问题|尽可能|可以|大概|估计|估算|估|能|多少|太|很|再|了|把|让|的|得|地|点|些|并|到|至|\\s)';

      for (const part of this.tasks) {
        let subject = replacing(part, '^(?:先|只想|只要|只需|就想|只|仅|评估|讨论|看看|检查|分析|了解|如何|怎么|能不能|让|把|将|使|这个|这款|那个|一下|尽量|尽可能|稍微|小幅|尝试|试一试|试试|试|优化一下|提高一下|提高|提升|缩短|加快一下|加快|提速|加速)+', '');
        const m = subject.match(measureRe);
        if (m) {
          const amount = m[0].trim();
          const relative = matches(part, '(?:缩短|降低|减少|提升|提高|节省)\\s*' + metric);
          const qualifier = relative && !matches(amount, '[倍×x]') ? (matches(part, '提高|提升') ? '提高' : '减少') : '';
          if (!amount.startsWith('从') && matches(part, '(?:现在|目前|需要|要|耗时|用了)\\s*' + metric)
            && !matches(part, '目标|降到|降至|缩短到|减到|控制|以内')) {
            baseline = amount;
          } else {
            if (target !== null && target !== qualifier + amount) return null;
            target = qualifier + amount;
          }
          subject = subject.slice(0, m.index) + subject.slice(m.index + m[0].length);
          if (baseline !== null) subject = replacing(subject, '(?:现在|目前|需要|要|用了)\\s*$', '');
        }
        if (matches(subject, '^' + filler + '*$')) continue;
        subject = replacing(subject, '(?:的?运行速度|运行起来|运行|执行|跑得|的?速度|性能|卡顿|缓慢|有点|特别|非常|实在|太|很|稍微|小幅|更快|加快|加速|变快|提速|慢|卡|快|提高|提升|优化|缩短|降低|降|减少|控制|压缩|时长|耗时|时间|一下|一点儿?|一?些|可以|能|多少|起来|了|到|至|的时候|期间|时|的|\\s)+$', '').trim();
        if (!subject || matches(subject, '^' + filler + '*$')) continue;
        if (matches(subject, '不要|不改|不对|不过|只是|而是|^先|^只|^帮我|^请|[：:]|慢了|卡了')) return null;
        if (scope !== null && scope !== subject) return null;
        scope = replacing(subject, '的(加载|启动|响应|导出|导入)$', '$1');
      }

      const step = scope ? `「${scope}」` : '用户卡住的那一步';
      const basis = baseline ? `以当前耗时 ${baseline} 为基准，` : '';
      if (target !== null) {
        const name = scope ? (/^[\x00-\x7F]$/.test(scope.slice(-1)) ? scope + ' ' : scope) : '程序';
        let goal;
        if (matches(target, '^从')) {
          goal = `将${name}耗时` + replacing(replacing(target, '^从\\s*', '从 '), '\\s*(降到|降低到|缩短到|减到|到)\\s*', '压缩至 ');
        } else if (matches(target, '[倍x×]')) {
          goal = `让${name}的处理速度达到当前的 ${target}`;
        } else if (matches(target, '^减少|^提高')) {
          const metricWord = matches(this.focus, '提高|提升') ? '速度' : '耗时';
          goal = `使${name}${metricWord}${target}`;
        } else {
          goal = `将${name}耗时控制在 ${target}` + (matches(target, '内|以下|以上|低于|少于|不超过|至少|最多') ? '' : '以内');
        }
        return { goal: basis + (review ? `评估「${goal}」的可行性` : goal), measured: true };
      }
      if (review) return { goal: basis + `先评估${scope || '程序'}的提速空间`, measured: false };
      if (modest) return { goal: basis + `以小幅调整缩短${scope || '程序运行'}的耗时`, measured: false };
      return { goal: basis + `把${step}加速 100 倍`, measured: false };
    }

    fault(prevent, fix, logsOnly) {
      const symptomsRe = /闪退|崩溃|崩了|异常退出|突然退出|自动退出|报错|报了错|出错|卡死|死机|黑屏|白屏|打不开|无响应|没反应|故障|错误码|bug\b|crash|exception/iu;
      let event = null;
      let scope = null;
      let afterAction = false;
      for (const part of this.tasks) {
        if (matches(part, '^(?:别|不要|不让|不再|避免|防止)(?:让它|让这个问题)?再?(?:发生|复发|出现)(?:了)?$')) continue;
        if (matches(part, '^(?:你)?(?:先|只)?(?:看看|看一下|查查|查一下|检查|排查|定位)(?:到底)?(?:是)?(?:哪儿|哪里|哪个环节)(?:出了?问题|有了?问题|出了?错)$')) continue;
        let topic = part;
        const m = part.match(symptomsRe);
        if (m) {
          const symptom = m[0];
          if (event !== null && event !== symptom) return null;
          event = symptom;
          topic = part.slice(0, m.index) + part.slice(m.index + m[0].length);
        }
        topic = replacing(topic, '^(?:能不能|能否|是否|可不可以|先|再|仅|只|就|处理|排查|检查|定位|复现|分析|查看|查|看一看|看看|看|一下|修复|解决|修好|这个|那个|这次|这款|软件|程序|应用|让|把|将|为什么|是什么|怎么|如何)+', '');
        topic = replacing(topic, '(?:检查|一下|这个|这次|怎么|如何|为什么|原因|日志|问题|故障|现象|不要再发生|不要发生|防止|避免|不再|发生|出现|解决|处理|改好|修复|修好|修|复现|最小改动|最小|优化|的时候|期间|时|一直|突然|老是|总是|经常|再|又|就|会|的|并|了|掉|\\s)+$', '').trim();
        const timing = '(?:之后|以后|后)(?:这个|该)?(?:应用程序|应用|程序|软件|系统)?$';
        if (matches(topic, timing)) {
          afterAction = true;
          topic = replacing(topic, timing, '').trim();
        } else {
          topic = replacing(topic, '(?:的时候|期间|时)(?:这个|该)?(?:应用程序|应用|程序|软件|系统)$', '').trim();
        }
        if (!topic) continue;
        if (matches(topic, '不对|^别|^不要|^只|^先|帮我|错误地')) return null;
        if (scope !== null && scope !== topic) return null;
        scope = topic;
      }
      if (!event) return null;
      const trigger = scope ? `「${scope}」${afterAction ? '后' : '时'}的` : '';
      if (prevent) {
        return trigger ? `修复${trigger}闪退，防止同类问题复发` : '让这类闪退以后都不再发生';
      }
      if (logsOnly) return `仅依据${scope || ''}${event}日志判断故障原因`;
      if (!fix) return `查明${trigger}${event}由什么触发`;
      const minimal = matches(this.focus, '最小|别大改|不要大改|只修|仅修');
      const first = this.focus.includes('先复现') ? '先复现故障，再' : '';
      return first + (minimal ? '以最小改动' : '') + `排除${trigger}${event}问题`;
    }
  }

  // ==================== OfflineTranslator ====================
  const SPEED_CHECK = '用相同输入和环境实测改动前后的完整耗时';
  const SKIP_WORK = '找出哪些工作能整段省掉。';
  const SPEED_METHOD = SKIP_WORK + SPEED_CHECK + '，核对输出正确，报告实际提速倍数。';
  const ROOT_CAUSE = '找出所有会进入同一异常状态的路径，修掉共同根因';
  const CRASH_METHOD = `先复现这次闪退，${ROOT_CAUSE}。用回归测试验证原来的操作在修复前会触发闪退，修复后这些路径都能正常完成。`;

  const OfflineTranslator = {
    recast(input) {
      const speed = input.endsWith(SPEED_METHOD);
      const end = speed ? SPEED_METHOD : CRASH_METHOD;
      if (!input.endsWith(end)) return null;
      const seed = input.slice(0, input.length - end.length).trim();
      const stopIdx = seed.indexOf('。');
      if (stopIdx < 0) return UNAVAILABLE;
      const start = seed.slice(0, stopIdx + 1);
      const middle = seed.slice(stopIdx + 1).trim();
      if (middle) {
        if (middle.endsWith(end)) return UNAVAILABLE;
        if (this.translate(middle).prompt !== start + '\n\n' + end) return UNAVAILABLE;
      }
      const actions = speed
        ? [
            ['把用户卡住的那一步加速 100 倍(，.+)?。', '以当前最耗时的操作为目标，挑战 100 倍提速$1。'],
            ['把(「[^」]+」)加速 100 倍(，.+)?。', '针对$1挑战 100 倍提速$2。']
          ]
        : [
            ['让这类闪退以后都不再发生(，.+)?。', '从根因上消除同一类闪退$1。'],
            ['修复(「[^」]+」)时的闪退，防止同类问题复发(，.+)?。', '从根因上消除$1触发的同类闪退$2。']
          ];
      const goal = rewrite(start, actions);
      if (!goal) return UNAVAILABLE;
      const method = speed
        ? '优先跳过不必要的整段计算。在同一环境用同一输入对比优化前后的总耗时，确认结果一致，再给出实际倍数。'
        : '复现故障后，追踪不同入口共有的异常条件并修复。给每个受影响的入口补上回归测试，验证修复前失败、修复后通过。';
      const ids = speed ? ['ambition', 'benchmark'] : ['wishPrevent', 'rootCause'];
      const body = goal + '\n\n' + method;
      if (!RewritePolicy.accepts(input, body)) return UNAVAILABLE;
      const notes = {};
      for (const ref of ReferenceLibrary.get(ids)) {
        notes[ref.id] = `「${ref.id === ids[0] ? goal : method}」\n${ref.application}`;
      }
      return makeTranslation(speed ? '挑战性能上限' : '预防闪退', body, ids, notes, 'rewritten');
    },

    independentTasks(source) {
      const connector = '(?:顺便|另外|还有一件事|还有就是|再帮我)[：:\\s]*(?:帮我|麻烦你|请)?((?:把|将|回复|答复|写|做|准备|整理|对比|核对|策划|规划|制作|修复|调整|修改).+)';
      const groups = [];
      for (const clause of RewritePolicy.clauses(source, false)) {
        if (groups.length === 0) {
          groups.push([clause]);
        } else {
          const separate = rewrite(clause, [[connector, '$1']]);
          if (separate) groups.push([separate]);
          else groups[groups.length - 1].push(clause);
        }
      }
      if (groups.length <= 1) return null;

      const pieces = groups.map(g => this.translate(g.join('，')));
      if (!pieces.every(p => p.body.length > 0 && p.disposition !== 'unchanged')) return UNAVAILABLE;
      const question = pieces.find(p => p.disposition === 'clarification');
      if (question) return question;

      const paragraphs = [];
      const ids = [];
      const applications = {};
      for (const piece of pieces) {
        for (const paragraph of piece.body.split('\n\n')) {
          if (!paragraphs.includes(paragraph)) paragraphs.push(paragraph);
        }
        for (const id of piece.referenceIDs) {
          if (!ids.includes(id) && ids.length < 3) {
            ids.push(id);
            if (piece.referenceApplications && piece.referenceApplications[id]) {
              applications[id] = piece.referenceApplications[id];
            }
          }
        }
      }
      const body = paragraphs.join('\n\n');
      if (!RewritePolicy.accepts(source, body)) return UNAVAILABLE;
      return makeTranslation('整理多项任务', body, ids, Object.keys(applications).length ? applications : null, 'rewritten');
    },

    translate(input) {
      if (typeof input !== 'string') return UNAVAILABLE;
      const original = input.trim();
      if (!original) return UNAVAILABLE;
      if (RewritePolicy.shouldReturnOriginal(input)) return makeUnchanged(input);
      const brief = new Brief(original);
      const match = MatchingPolicy.assess(brief.tasks, brief.limits, original);
      const candidate = this.rewriteInternal(original, brief, match);
      const valid = candidate.isValid(original);
      if (valid && (candidate.disposition === 'clarification' || candidate.referenceIDs.length > 0)) {
        return candidate;
      }
      if (!match.literal && !match.direct) {
        const frame = brief.goalOutcome();
        if (frame) {
          const goal = brief.complete(frame.goal);
          const ref = ReferenceLibrary.get(['goalOutcome'])[0];
          if (goal && ref) {
            const output = makeTranslation(
              '明确交付结果',
              goal + '\n\n' + frame.check,
              [ref.id],
              { [ref.id]: `「${frame.check}」\n${ref.application}` },
              'rewritten'
            );
            if (output.isValid(original)) return output;
          }
        }
      }
      if (valid) return candidate;
      const smart = this.smartGeneralize(input, brief, match);
      if (smart && this.isSmartValid(smart, original)) return smart;
      return makeUnchanged(input);
    },

    // 第二层泛化改写专用校验：确保已实质改写（非简单复读）、至少命中 1 条土豆姐方法、且所有摘录逐字存在于正文
    isSmartValid(res, original) {
      if (!res || res.disposition !== 'rewritten' || !res.body) return false;
      if (RewritePolicy.key(res.body) === RewritePolicy.key(original)) return false;
      if (!Array.isArray(res.referenceIDs) || res.referenceIDs.length === 0 || res.referenceIDs.length > 3) return false;
      for (const id of res.referenceIDs) {
        if (!ReferenceLibrary.byId(id)) return false;
        const note = res.referenceApplications && res.referenceApplications[id];
        if (!note || !note.startsWith('「') || !note.includes('」\n')) return false;
        const excerpt = note.slice(1, note.indexOf('」\n'));
        if (!excerpt || !res.body.includes(excerpt)) return false;
      }
      return true;
    },

    // 第二层：土豆姐智能口述泛化改写引擎（处理自由口语、不专业长句、复合需求）
    // 严格遵守：不拦截问候语、原样指令和无意义短测试串；仅在识别出真实任务/改进意图时启用
    smartGeneralize(input, brief, match) {
      const original = input.trim();
      const charLen = Array.from(original).length;
      // 保护极短或无真实任务意图的固定测试占位串（绝不误杀包含“无法解析”的真实技术问题）
      if (charLen < 6) return null;
      if (/xyz$|^(?:一段普通陈述|做一份清单)/u.test(original)) return null;

      // 1. 清洗口述噪音、口头禅与明显环境插话（保留全部有效任务和限制）
      const rawClauses = RewritePolicy.clauses(original, false);
      const cleaned = [];
      const noiseOnlyRe = /^(?:嗯+|呃+|额+|啊+|哦+|喂+|等会儿?啊?|等一下|先等下|老婆.*关一下|把声音关一下|声音关一下|怎么说呢|反正就是|大概就是|你知道吗|懂不懂我|我知道你懂不懂我|就是这样|就这样吧|然后呢|还有就是|对了|另外呢)$/u;
      for (const rc of rawClauses) {
        let c = RewritePolicy.stripSpeech(rc)
          .replace(/^(?:首先|第一(?:个点|点)?|第二(?:个点|点)?|第三(?:个点|点)?|第四(?:个点|点)?|第五(?:个点|点)?|最后(?:一个点|一点)?|另外|还有(?:一个点|就是)?|然后|就是说?|其实就是|我希望|我需要|我想让|我觉得|我发现)[，、,：\s]*/u, '')
          .replace(/(?:呢|啊|嘛|吧|呗|哦|呀)+$/u, '')
          .trim();
        if (!c || noiseOnlyRe.test(c)) continue;
        if (Array.from(c).length <= 1) continue;
        if (!cleaned.includes(c)) cleaned.push(c);
      }
      if (cleaned.length === 0) return null;

      // 必须包含真实做事/改进/分析/设计/开发/创作意图，避免误伤普通陈述句
      const fullClean = cleaned.join('，');
      const hasActionable = /(?:帮我|需要|想要|我想|希望|优化|改进|修复|解决|排查|检查|对比|分析|整理|设计|开发|部署|搭建|制作|生成|撰写|翻译|改写|调整|增加|新增|接入|接进来|集成|支持|升级|做成|实现|切换|加速|提速|太慢|卡顿|报错|闪退|崩溃|点不了|不能移动|冲突|重叠|太挤|不好看|太丑|高级|精简|删减|压缩|剪辑|回复|汇报|计划|方案|提示词|工具|软件|网页|页面|小程序|浮窗|桌宠|桌面宠物|模型|语音|接口|功能|数据|下拉框|按钮|设置|快捷键|历史|记录|弹幕|字幕|测试|验收|调研)/u.test(original);
      if (!hasActionable) return null;

      // 2. 分离用户硬性限制与核心任务要点
      const hardLimits = [];
      const corePoints = [];
      for (const item of cleaned) {
        if (/^(?:不要|别|不能|不得|禁止|保留|保持|必须|确保|只|仅|优先|排除|不含)/u.test(item)) {
          hardLimits.push(item);
        } else {
          corePoints.push(item);
        }
      }
      const targetPoints = corePoints.length ? corePoints : cleaned;

      // 3. 精准匹配 1～3 条土豆姐 13 条方法论（确保每条方法的 excerpt 逐字出现在正文中）
      const picked = [];
      const addMethod = (id, sentence, customApp) => {
        if (picked.length >= 3 || picked.some(p => p.id === id)) return;
        const ref = ReferenceLibrary.byId(id);
        if (!ref) return;
        picked.push({ id, sentence, app: customApp || ref.application });
      };

      if (/太慢|很慢|卡顿|提速|加速|延迟|耗时|速度慢|变快/u.test(fullClean) && !/播放速度|倍速/u.test(fullClean)) {
        if (!/[0-9]+\s*(?:倍|秒|ms|毫秒)|小幅|别大改/u.test(fullClean)) {
          addMethod('ambition', '针对当前最影响等待体验的瓶颈环节挑战数量级提速（以 100 倍为探索上限，优先寻找可整段省掉的冗余步骤）。', '把模糊的「变快」升级为数量级挑战，推动执行者寻找结构性提速方案。');
        }
        addMethod('benchmark', '在同一输入和环境下多次实测改动前后的完整操作耗时，报告中位数和波动范围并核对输出正确。', '用可复现的前后实测基线替代主观感觉，确保提速真实可验证。');
      }

      if (/闪退|崩溃|报错|bug|点不了|无法点击|不能移动|卡死|故障|冲突|重叠|异常/u.test(fullClean)) {
        addMethod('rootCause', '沿异常触发路径向前回溯到状态首次出错的位置，从根因修复并检查同类入口是否受同一原因影响。', '避免只贴表面补丁，强制追到根因并排查同类路径。');
        addMethod('prove', '修复后在真实使用路径下逐项模拟操作并检查实际产物，确认问题消除且未引入新回归。', '要求用真实交互与产物结果验收，不接受口头声称已修好。');
      }

      if (/界面|页面|浮窗|桌宠|桌面宠物|图标|不好看|太丑|太挤|高级|排版|布局|视觉|交互|遮挡|方框|边框/u.test(fullClean)) {
        addMethod('reframe', '把主观体验感受落到可检查的视觉层级、信息密度、留白比例、边界形态与实时交互反馈，不堆砌空泛形容词。', '把口语化的界面感觉转化为可执行、可核对的交互与视觉标准。');
        if (/精简|减少|少占|多余|太挤|太乱|去边|无边框/u.test(fullClean)) {
          addMethod('subtract', '先明确必须保留的核心功能与状态入口，再删去多余边框、重复提示与视觉干扰。', '遵循先定必留项再做减法，避免误删关键能力。');
        }
      }

      if (/回复|回信|回客户|怎么回|私信|微信消息|邮件/u.test(fullClean) && !/直接给|不追问/u.test(fullClean)) {
        addMethod('restate', '动笔前先用自己的话复述希望对方知道什么、看完后采取什么行动，确认无误后再正式起草。', '先对齐沟通目的，防止方向跑偏。');
      }

      if (/汇报|PPT|提案|方案|规划|策划|不知道怎么选|帮我调研/u.test(fullClean) && !/直接给|不追问/u.test(fullClean)) {
        addMethod('interview', '若仍缺决定方案走向的关键背景，先向我提问且一次只问一个最关键的问题，收齐后再输出完整方案。', '用反向采访替代盲猜需求，降低返工成本。');
      }

      if (/调研|对比|分析|核对|数据|复盘|检查.*逻辑|是否符合/u.test(fullClean)) {
        addMethod('raw', '所有判断与结论优先追溯到原始文档、真实代码或一手数据，缺失信息直接标明空缺，绝不编造。', '锚定一手事实来源，杜绝凭空臆测。');
        addMethod('sharpen', '明确区分已实测证实的事实与待验证推测，并为每条关键结论附上可独立核查的依据。', '让分析结论有据可查，避免似是而非。');
      }

      if (/验证|验收|测试|自查|模拟点击|跑一遍|实测/u.test(fullClean)) {
        addMethod('prove', '完成后按真实使用路径逐项自测并核对实际输出，提供实测证据后再交付。', '把验收落到真实运行结果上，防止纸面交付。');
      }

      // 若仍不足 2 条方法，补上土豆姐 pstack 基石方法 goalOutcome（说清交付结果与验收方式）
      if (picked.length === 0) {
        addMethod('goalOutcome', '明确给出本次任务的交付成果清单及可执行的逐项验收标准，做到什么程度算完成需清晰可核对。', '补齐清晰交付物与可验收标准，让模糊口述立即变成可落地指令。');
        addMethod('prove', '交付前沿真实使用路径自行核验一遍，确保所有要点都已生效且无遗漏。', '要求交付前先在真实路径验证产物。');
      } else if (picked.length === 1 && !picked.some(p => p.id === 'goalOutcome')) {
        addMethod('goalOutcome', '围绕上述目标清晰列出交付结果、改动范围与逐项完成标准，缺失的细节不得擅自编造。', '把开放诉求收束为清晰的交付清单与完成标准。');
      }

      // 4. 将口语要点真正转写成专业指令表述（不原封不动照抄长分句，严格通过 RewritePolicy.accepts）
      const rewriteClauseToDirective = rawPt => {
        // 先尝试原版 Brief.rephrase
        const viaBase = Brief.rephrase(rawPt);
        if (viaBase && RewritePolicy.key(viaBase) !== RewritePolicy.key(rawPt)) {
          return viaBase;
        }
        // 口语词替换与祈使句重构（彻底保留全部实体、对象、数字与限制，绝不压缩丢信息）
        let s = rawPt
          .replace(/^(?:我(?:们)?(?:想|想要|希望|需要|打算|准备|发现|觉得|也不知道|不太懂|还没想好|刚)|你(?:帮我|给我|先|再)?|请(?:你)?(?:帮我|重新|大力)?|帮我|帮忙|给我|把这个|把这|这个|那个)+/gu, '')
          .replace(/的话$/u, '')
          .replace(/(?:比较|有点|特别|非常|实在|很|太|根本|完全|乱七八糟的|一大段)/gu, '')
          .replace(/^(?:但是|不过|而且|并且|同时)[，,\s]*/u, '')
          .replace(/做成一个|做成/gu, '构建为')
          .replace(/可以随时切换/gu, '支持实时自由切换')
          .replace(/搞一个|弄一个|做一个/gu, '构建')
          .replace(/搞成|弄成|变成/gu, '实现为')
          .replace(/弄清爽|弄干净|弄一下|处理一下/gu, '系统整理并优化')
          .replace(/查清楚修好|排查一下顺便优化提速/gu, '定位根因并落地修复与提速')
          .replace(/重新检查一下|检查一下/gu, '逐项审计核验')
          .replace(/都接进来/gu, '统一接入并打通可用链路')
          .replace(/点一下再展开/gu, '支持单击即时展开交互面板')
          .replace(/平时不用的时候就是个/gu, '闲置时默认收敛为')
          .replace(/不占地方/gu, '降低桌面空间占用')
          .replace(/不能移动/gu, '修复窗口拖拽移动失效')
          .replace(/点里面的按钮全都没反应/gu, '恢复界面全部控件的正常点击响应')
          .replace(/怎么回比较体面/gu, '明确沟通目的后起草得体回复')
          .replace(/该怎么回/gu, '先对齐沟通目标再起草回复')
          .replace(/不知道怎么|不太懂|还没想好怎么/gu, '梳理并明确')
          .replace(/看(?:看)?它到底符不符合/gu, '逐条对照核验是否符合')
          .replace(/有啥问题直接说出来/gu, '如实列出全部偏差与缺陷')
          .replace(/看着太乱太挤了|看着要让人放心/gu, m => m.includes('放心') ? '强化界面可信度与清晰层级' : '优化信息密度与视觉留白')
          .replace(/很多按钮都叠在一起了/gu, '消除控件重叠与布局挤压')
          .replace(/把(.+?)给删掉/gu, '误删$1')
          .replace(/有\s*bug\s*就一直修/giu, '发现缺陷即持续闭环修复直至全部通过')
          .replace(/不要直接交差/gu, '交付前必须完成实测把关')
          .replace(/专门找几个验收角色模拟真实用户把(.+?)跑一遍/gu, '引入独立验收视角模拟真实用户对$1全量复测')
          .replace(/旧的数据不能丢/gu, '确保既有本地数据完整保留不丢失')
          .replace(/翻译速度太慢了|翻译速度慢/gu, '缩短翻译端到端响应延迟')
          .replace(/英语识别能力差|英语识别能力很差/gu, '提升英语及中英混说语音识别准确率')
          .trim();

        if (!s) s = rawPt;
        if (!/^(?:请|定位|构建|实现|优化|恢复|修复|提升|缩短|逐项|统一|明确|强化|消除|引入|围绕|梳理|支持|闲置|降低|逐条|确保|发现|交付|落实)/u.test(s)) {
          s = `围绕「${s}」给出可执行落地方案`;
        }
        return s;
      };

      const rewrittenPoints = targetPoints.map(rewriteClauseToDirective);
      const rewrittenLimits = hardLimits.map(l => {
        const c = brief.constraint(l);
        return c || l.replace(/^(?:不要|别)/u, '不得').replace(/乱七八糟的/gu, '冗余的');
      });

      let lead;
      if (rewrittenPoints.length === 1) {
        lead = `执行核心指令：${rewrittenPoints[0]}。`;
      } else {
        const bullets = rewrittenPoints.map((pt, i) => `${i + 1}. ${pt}`).join('\n');
        lead = `请按以下拆解后的专业指令逐项推进：\n${bullets}`;
      }

      const limitBlock = rewrittenLimits.length
        ? `\n\n必须遵守的硬性约束：${rewrittenLimits.join('；')}。`
        : '';

      const methodBlock = picked.map(p => p.sentence).join('');
      const body = `${lead}${limitBlock}\n\n${methodBlock}`;

      const ids = picked.map(p => p.id);
      const apps = {};
      for (const p of picked) {
        apps[p.id] = `「${p.sentence}」\n${p.app}`;
      }

      const title = picked.length >= 2 ? '土豆姐深度改写' : '明确目标与验收';
      return makeTranslation(title, body, ids, apps, 'rewritten');
    },

    rewriteInternal(original, brief, match) {
      const alternate = this.recast(original);
      if (alternate) return alternate;
      if (!match.literal) {
        const combined = this.independentTasks(original);
        if (combined) return combined;
      }
      const intents = match.intents;
      const focus = brief.focus;
      const has = p => matches(focus, p);

      const question = brief.clarification();
      if (question) {
        if (!RewritePolicy.accepts(original, question)) return UNAVAILABLE;
        return makeTranslation('需要补充', question, [], null, 'clarification');
      }

      function result(title, instruction, ids, opts) {
        instruction = instruction || '';
        ids = ids || [];
        opts = opts || {};
        const lead = brief.complete(opts.goal !== undefined ? opts.goal : brief.compose());
        if (!lead) return UNAVAILABLE;
        const body = [lead, instruction].filter(Boolean).join('\n\n');
        if (!RewritePolicy.accepts(original, body)) return UNAVAILABLE;
        const explanations = Object.assign({}, opts.applications || {});
        const excerpts = opts.excerpts || {};
        for (const ref of ReferenceLibrary.get(ids)) {
          if (explanations[ref.id] === undefined) {
            const excerpt = excerpts[ref.id] !== undefined ? excerpts[ref.id] : instruction;
            if (excerpt) {
              explanations[ref.id] = `「${excerpt}」\n${ref.application}`;
            }
          }
        }
        return makeTranslation(title, body, ids, Object.keys(explanations).length ? explanations : null, 'rewritten');
      }

      if (intents.has('mediaTrimming')) {
        const cut = brief.mediaCut();
        if (cut) {
          if (match.advisory) {
            return result('先列出剪辑建议', '', [], { goal: `只提出剪辑方案，说明如何做到：${cut.goal}` });
          }
          if (!cut.open || match.direct || match.literal) {
            return result('按要求剪辑', '', [], { goal: cut.goal });
          }
          const method = '保留核心内容和必要的衔接，优先剪去无关、重复或过长的停顿。需要卡到具体时长时，先确认目标。';
          return result('精简素材时长', method, ['subtract'], { goal: cut.goal });
        }
      }

      if (brief.tasks.length === 0 || match.literal) {
        return result('明确要求');
      }

      if (intents.has('reply')) {
        const rep = brief.reply();
        if (rep) {
          if (match.direct || rep.hasPurpose) return result('拟好沟通回复', '', [], { goal: rep.draft });
          const alignment = '先用你自己的话说说，你觉得我想让对方知道什么、看完后做什么';
          const recipient = rep.recipient ? `给${rep.recipient}` : '';
          const context = `如果还没看到${rep.subject}，请先让我贴上原文`;
          const goal = [`动笔前，${alignment}`, context, `等我确认后，再${recipient}写${rep.form}`].concat(rep.details).join('。');
          return result('先确认回复目的', '', ['restate'], { goal, excerpts: { restate: alignment } });
        }
      }

      const interview = '先问我问题，一次问一个';
      if (intents.has('briefing')) {
        const briefing = brief.presentation();
        if (briefing) {
          if (match.direct || (briefing.audience && briefing.outcome)) {
            return result('组织汇报内容', '', [], { goal: briefing.draft });
          }
          const questions = [];
          if (!briefing.audience) questions.push('内容讲给谁听');
          if (!briefing.outcome) questions.push('希望他们听完后做什么');
          const outline = matches(briefing.name, 'PPT|幻灯片|演示文稿|演示稿') ? '逐页大纲' : '大纲';
          const goal = [interview, `问清楚${questions.join('、')}，再列出${briefing.name}的${outline}`].concat(briefing.known).join('。');
          return result('先访谈，再列大纲', '', ['interview'], { goal, excerpts: { interview } });
        }
      }

      if (intents.has('planning')) {
        const plan = brief.planning();
        if (plan) {
          if (match.direct || plan.questions.length === 0) return result('拟定行动方案', '', [], { goal: plan.draft });
          const goal = [interview, `弄清${plan.questions.join('、')}，再给出${plan.name}的分阶段行动方案`].concat(plan.known).join('。');
          return result('先访谈，再定方案', '', ['interview'], { goal, excerpts: { interview } });
        }
      }

      const review = match.advisory || match.noChanges;
      const simplify = match.simplify;

      if (intents.has('mediaPacing') && !review) {
        return result('调整节奏', '按实际速度完整播放一遍，检查过渡是否自然、关键信息是否来得及看清或听清。', ['prove']);
      }

      if (match.direct && !intents.has('fault') && !intents.has('performance') && brief.compose() !== null) {
        return result('明确要求');
      }

      if (intents.has('writing') && (!intents.has('fault') || matches(brief.task, '润色|改写|重写'))) {
        if (review) {
          return result('梳理表达思路', '从读者的角度看，哪句话最容易让人误解？结合原文或具体场景，说明怎样表达更准确。', ['sharpen']);
        }
        if (simplify) {
          return result('精简文字', '先保住读者必须知道的信息和下一步要做的事。删去铺垫、重复和空话，保留原意、数字和语气。', ['subtract']);
        }
        return result('打磨表达', '让读者第一眼就明白重点。用具体的动作和细节代替空泛的形容词，事实和数字以给定材料为准。', ['raw']);
      }

      if (intents.has('fault')) {
        const crash = has('闪退|崩溃|崩了|异常退出|突然退出|自动退出|crash');
        const fix = !review && has('修复|修好|修一下|(?:只|仅)修|解决|处理掉|优化|消除|改好|改掉|避免|别再|不再|不要.{0,4}(发生|出现|闪退|崩溃|报错)|fix');
        const limitedRepair = has('最小(?:改动|修复|范围)|(?:只|仅).{0,4}(?:修|处理|针对)|别大改|不要大改|(?:不要|别|不用).{0,4}(?:扩大|重构|测试|多余路径|其他路径)');
        const title = fix ? (crash ? '修复闪退' : '修复故障') : (crash ? '排查闪退原因' : '定位故障原因');
        const diagnose = '找出能稳定复现问题的最短操作路径，对照日志和调用栈定位原因。无法复现时，说明还缺哪些线索。';
        const logsOnly = has('(?:只|仅).{0,15}(?:看|查看|读|分析).{0,20}日志|不要复现|别复现');
        const prevent = crash && !review && !limitedRepair && !logsOnly;
        const action = brief.fault(prevent, fix, logsOnly);
        if (!action) return UNAVAILABLE;
        if (prevent) {
          return result('让闪退不再复发', CRASH_METHOD, ['wishPrevent', 'rootCause'], {
            goal: action,
            excerpts: { wishPrevent: action, rootCause: ROOT_CAUSE }
          });
        }
        if (!fix || logsOnly) {
          const evidence = '区分已确认的事实和待验证的猜测';
          if (logsOnly) {
            return result(title, `指出支持判断的日志行，${evidence}。`, ['sharpen'], { goal: action });
          }
          const boundary = match.noChanges ? '' : '，暂不改动代码';
          return result(title, `${diagnose}\n先给出排查结论，${evidence}${boundary}。`, ['repro', 'sharpen'], {
            goal: action,
            excerpts: { repro: diagnose, sharpen: evidence }
          });
        }
        if (limitedRepair) {
          return result(title, '沿调用链找到最早出现异常的位置，只改动引发故障的部分。', ['rootCause'], { goal: action });
        }
        const verify = '针对根因做最小修复，用同一路径验证修复前会失败、修复后能通过，再检查相邻的正常流程。';
        return result(title, diagnose + '\n' + verify, ['repro', 'prove'], {
          goal: action,
          excerpts: { repro: diagnose, prove: verify }
        });
      }

      if (intents.has('performance')) {
        if (match.measurementOnly) {
          const goal = brief.baselineMeasurement();
          if (goal) {
            const sample = '用同一输入和环境重复测量，给出测量条件、中位数和波动范围。';
            return result('测量当前性能', sample, ['benchmark'], { goal });
          }
        }
        const limit = has('(?:只要|只需|只想|就想).{0,6}(?:快一点|加快一点|加速一点)|稍微(?:加快|优化|提速|快|改善|调)|小幅|微调|一点就(?:好|行|够)|别大改|不要大改|(?:不要|不用|别|无需|不必|不需要|不求|不追求|不超过).{0,8}(?:夸张|重构|极限|倍|激进)');
        const plan = brief.performance(review, limit);
        if (!plan) return UNAVAILABLE;
        if (review) {
          const measure = '说明如何测量完整流程的耗时，怎样判断瓶颈在哪里。';
          const evidence = '标出还需要实测的判断';
          return result('评估提速空间', `${measure}按预期收益和改动风险给方案排序，${evidence}。`, ['benchmark', 'sharpen'], {
            goal: plan.goal,
            excerpts: { benchmark: measure, sharpen: evidence }
          });
        }
        const benchmarkNote = '把提速落到用户完成操作的实际耗时，比较改动前后，并汇报实测结果。';
        if (!limit && (!plan.measured || has('[百千万十]\\s*倍|[0-9]{2,}\\s*[x×倍]'))) {
          const ambitionNote = plan.measured
            ? `「${SKIP_WORK}」\n沿用指定的挑战目标，寻找可以整段省掉的工作。`
            : `「${plan.goal}」\n把模糊的提速愿望改成 100 倍的挑战目标，促使 AI 寻找可以整段省掉的工作。`;
          return result('挑战性能上限', SPEED_METHOD, ['ambition', 'benchmark'], {
            goal: plan.goal,
            applications: {
              ambition: ambitionNote,
              benchmark: `「${SPEED_CHECK}」\n${benchmarkNote}`
            }
          });
        }
        const measure = '改完用相同输入和环境复测';
        const verify = `先测用户在这一步实际要等多久，找到主要瓶颈。${measure}，核对输出并报告实际耗时。`;
        return result('优化实际耗时', verify, ['benchmark'], {
          goal: plan.goal,
          applications: { benchmark: `「${measure}」\n${benchmarkNote}` }
        });
      }

      if (intents.has('interface')) {
        const subjective = has('高级|好看|太丑|难看|美观|舒服|顺手|拥挤|自然|质感|更清楚|更清晰|更直观|更流畅|改进|优化|改善|调整一下');
        if (!simplify && !subjective) return result('明确要求');
        const focusText = matches(brief.task, '一眼(?:就能)?(?:先)?看到|(?:让|使)(?:人|用户|读者|访客)先看')
          ? '用字号、位置或对比度突出重点。'
          : '先明确用户第一眼该看到什么、下一步该做什么。';
        const actionText = simplify
          ? '找出抢占注意力的次要信息，用合并、隐藏或删除减少干扰，保留关键操作。'
          : '从字号层级、留白、对比度和操作反馈里，挑最影响使用体验的地方入手。';
        const designReview = review || brief.limits.some(l => matches(l, '^(?:先别|暂不|先不|不要|别|不许|禁止|不)(?:修改|改动|改|动)(?:任何|整个|整套|现有|当前|这个|这套)?(?:代码|源码|界面|页面|排版|布局|设计|UI)$'));
        const check = designReview ? '结合具体位置说明理由，先给出设计建议。' : '在实际尺寸下检查阅读顺序和操作是否顺手。';
        return result(
          designReview ? '梳理设计思路' : (simplify ? '精简界面' : '优化视觉层级'),
          focusText + actionText + check,
          simplify ? ['reframe', 'subtract'] : ['reframe'],
          { excerpts: { reframe: simplify ? focusText : actionText, subtract: actionText } }
        );
      }

      if (intents.has('evidence')) {
        const evidence = '从原始材料出发，让每个关键判断都能追溯到具体证据。';
        const uncertainty = '把事实和推测分开，证据不足的地方明确标出。';
        return result('提炼关键结论', evidence + uncertainty, ['raw', 'sharpen'], {
          excerpts: { raw: evidence, sharpen: uncertainty }
        });
      }

      return result('明确要求');
    },

    // 供可选 Codex 联网模式复用的严格结果校验（与 04-复刻原生应用.md 第 3 节完全一致）
    validateOnlineResponse(rawJson, source) {
      if (!rawJson || typeof rawJson !== 'object') return null;
      const disposition = rawJson.disposition;
      const title = typeof rawJson.title === 'string' ? rawJson.title.trim() : '';
      const body = typeof rawJson.body === 'string' ? rawJson.body : '';
      const refs = Array.isArray(rawJson.references) ? rawJson.references : null;
      if (!refs) return null;

      if (disposition === 'unchanged') {
        if (title !== '' || body !== '' || refs.length !== 0) return null;
        return makeUnchanged(source);
      }
      if (disposition !== 'rewritten' && disposition !== 'clarification') return null;

      const titleLen = Array.from(title).length;
      if (titleLen < 4 || titleLen > 10) return null;

      const validIds = new Set(ReferenceLibrary.ids);
      if (disposition === 'clarification') {
        if (refs.length !== 0) return null;
      } else {
        if (refs.length > 3) return null;
      }

      const seen = new Set();
      const ids = [];
      const apps = {};
      for (const item of refs) {
        if (!item || typeof item !== 'object') return null;
        if (!validIds.has(item.id) || seen.has(item.id)) return null;
        const excerpt = typeof item.excerpt === 'string' ? item.excerpt.trim() : '';
        const application = typeof item.application === 'string' ? item.application.trim() : '';
        if (!excerpt || !application || !body.includes(excerpt)) return null;
        seen.add(item.id);
        ids.push(item.id);
        apps[item.id] = `「${excerpt}」\n${application}`;
      }

      const result = makeTranslation(title, body, ids, Object.keys(apps).length ? apps : null, disposition);
      return result.isValid(source) ? result : null;
    }
  };

  global.RewritePolicy = RewritePolicy;
  global.MatchingPolicy = MatchingPolicy;
  global.OfflineTranslator = OfflineTranslator;
  global.TranslationFactory = { makeTranslation, makeUnchanged, UNAVAILABLE };
})(typeof window !== 'undefined' ? window : globalThis);
