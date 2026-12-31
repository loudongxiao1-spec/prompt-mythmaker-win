// （土豆姐版）提示词翻译器 · 本地知识库与来源目录
// 与原仓库「开发资料/方法库.json」及 Translation.swift ReferenceLibrary 100% 对齐

(function (global) {
  'use strict';

  const REPO = 'https://github.com/lgs/lauren-plugins/blob/main/pstack/';
  const WISH = 'https://x.com/poteto/status/2126754224843473374';

  const SOURCES = {
    S1: {
      id: 'S1',
      title: 'The pstack guide · If you only remember one thing',
      kind: 'pstack 指南',
      credit: 'pstack · lgs/lauren-plugins',
      url: REPO + 'docs/guide/README.md#if-you-only-remember-one-thing',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S2: {
      id: 'S2',
      title: 'Prompts should feel a little delusional',
      kind: 'X 帖 · 2026-11-28',
      credit: 'Lauren Tan (@poteto)',
      url: WISH,
      secondary: 'https://poteto.fyi/prompts/prompts-should-feel-a-little-delusional/',
      verification: '原帖链接及内容据 poteto.fyi 非官方整理，未直接读取 X 原帖。'
    },
    S3: {
      id: 'S3',
      title: 'Verify and ship · Benchmark checklist',
      kind: 'pstack 指南',
      credit: 'pstack · lgs/lauren-plugins',
      url: REPO + 'docs/guide/06-verify-and-ship.md#vet-a-measured-number-with-benchmark-checklist',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S4: {
      id: 'S4',
      title: 'Fix Root Causes',
      kind: 'pstack 方法 · Cursor 仓库',
      credit: 'pstack · cursor/plugins',
      url: 'https://github.com/cursor/plugins/blob/main/pstack/skills/principle-fix-root-causes/SKILL.md',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S5: {
      id: 'S5',
      title: 'Prove It Works',
      kind: 'pstack 方法 · Cursor 仓库',
      credit: 'pstack · cursor/plugins',
      url: 'https://github.com/cursor/plugins/blob/main/pstack/skills/principle-prove-it-works/SKILL.md',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S6: {
      id: 'S6',
      title: 'Sharpen',
      kind: 'pstack 技能',
      credit: 'pstack · lgs/lauren-plugins',
      url: REPO + 'skills/sharpen/SKILL.md',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S7: {
      id: 'S7',
      title: 'In Your Own Words',
      kind: 'pstack 技能',
      credit: 'pstack · lgs/lauren-plugins',
      url: REPO + 'skills/in-your-own-words/SKILL.md',
      secondary: '',
      verification: '已对照 GitHub 文档。'
    },
    S8: {
      id: 'S8',
      title: 'Automate Anything with Grok Bot',
      kind: 'X 长文 · 2026-11-18',
      credit: 'Lauren Tan (@poteto)',
      url: 'https://x.com/poteto/status/2123159537016533493',
      secondary: 'https://poteto.fyi/en/articles/automate-anything-with-grok-bot/',
      verification: '原帖链接及内容据 poteto.fyi 非官方整理，未直接读取 X 原帖。'
    },
    S9: {
      id: 'S9',
      title: 'Learn new words',
      kind: 'X 帖 · 2026-12-02',
      credit: 'Lauren Tan (@poteto)',
      url: 'https://x.com/poteto/status/2128224903812006072',
      secondary: 'https://poteto.fyi/prompts/vocabulary-is-capability-you-can-only-ask-for-what-you-can-imagine/',
      verification: '原帖链接及内容据 poteto.fyi 非官方整理，未直接读取 X 原帖。'
    }
  };

  const REFERENCES = [
    {
      id: 'goalOutcome',
      name: '把交付和验收说清楚',
      idea: '先说清目标与可验收的结果',
      source: 'pstack · The pstack guide',
      source_id: 'S1',
      find: 'a way to check it',
      quote: 'Give the agent a goal and a way to check it',
      application: '围绕已有目标说明要交付什么，以及怎么核对完成。只补缺的部分。',
      limit: '不猜业务指标、偏好或未给的事实。无实质收益就原样返回。',
      address: REPO + 'docs/guide/README.md#if-you-only-remember-one-thing',
      secondary: '',
      matches: '任务可辨且没有更具体的原则，或者交付物已有方向但完成标准不明。问候和完整要求可以原样返回。'
    },
    {
      id: 'ambition',
      name: '挑战 100 倍',
      idea: '许愿式编程 · 放大目标',
      source: 'Lauren Tan · Delusional Prompts',
      source_id: 'S2',
      find: '100x faster',
      quote: 'make this 100x faster',
      application: '把「快一点」改成针对用户实际卡顿步骤的 100 倍挑战，鼓励从算法、数据流或重复工作里找数量级的收益。',
      limit: '已有固定目标、只想小改、只问可行性或只测量时，不擅自加码。不要承诺达标。',
      address: WISH,
      secondary: SOURCES.S2.secondary,
      matches: '目标开放的性能优化。用户给了固定目标、范围或明确只想小改时，保留原限度。'
    },
    {
      id: 'benchmark',
      name: '量出用户等了多久',
      idea: 'Explain the Number · 实测提速',
      source: 'pstack · Verify and ship',
      source_id: 'S3',
      find: 'a median and a range',
      quote: 'Does it reproduce over alternating runs, with a median and a range?',
      application: '把「快一点」落到可比较的耗时上。同一条件多跑几次，用中位数和波动范围判断是否真的变快。',
      limit: '只测现状就只交基线。指定秒数或倍数时沿用它。播放速度和成片时长另行处理。',
      address: REPO + 'docs/guide/06-verify-and-ship.md#vet-a-measured-number-with-benchmark-checklist',
      secondary: '',
      matches: '需要衡量用户实际感受到的性能，或验证提速幅度。匹配真实操作以及对应的前后基线。'
    },
    {
      id: 'wishPrevent',
      name: '让同类故障不再复发',
      idea: '许愿式编程 · 防止同类故障复发',
      source: 'Lauren Tan · Delusional Prompts',
      source_id: 'S2',
      find: 'property test',
      quote: "turn every bug we've ever fixed into a property test",
      application: '把一次闪退升级为防止同一类故障复发，并把触发条件写进可重复运行的回归检查。',
      limit: '原帖举的是属性测试。把思路用在闪退回归是本项目的改编。只诊断或仅做最小修复时不扩大范围。',
      address: WISH,
      secondary: SOURCES.S2.secondary,
      matches: '开放的闪退、崩溃或防复发需求。明确只检查、不改动或要求最小修复时，按指定范围处理。'
    },
    {
      id: 'rootCause',
      name: '追到第一次出错的位置',
      idea: 'Fix Root Causes · 找到共同根因',
      source: 'pstack · Fix Root Causes',
      source_id: 'S4',
      find: 'the first place',
      quote: 'Trace each symptom back to the first place the system went wrong',
      application: '查清异常状态最早在哪里产生，以及还有哪些操作会进入同一状态。',
      limit: '只给了症状就别断言根因。只准最小改动时，限制修复范围。',
      address: SOURCES.S4.url,
      secondary: '',
      matches: '闪退、错误或其他故障。适合把单个症状追溯到具体触发条件或共同根因。'
    },
    {
      id: 'prove',
      name: '用真实结果验收',
      idea: '直接验证结果',
      source: 'pstack · Prove It Works',
      source_id: 'S5',
      find: 'the real thing directly',
      quote: 'Verify every task output by checking the real thing directly.',
      application: '要求在实际使用路径上核对输出，让改动有没有达到目的可以直接检查。',
      limit: '有明确的小改时无需追加整套测试。用户只要建议时不能要求实际改动。',
      address: SOURCES.S5.url,
      secondary: '',
      matches: '验收条件不明确且可通过真实产物或操作验证的任务。具体的小改动通常直接写即可。'
    },
    {
      id: 'sharpen',
      name: '区分事实与推测',
      idea: '让判断有依据',
      source: 'pstack · Sharpen',
      source_id: 'S6',
      find: 'show the result is right',
      quote: 'Say what, other than you or me, would show the result is right.',
      application: '补上能独立核实的判断依据，并说清哪些结论还有待验证。',
      limit: '用户禁止推断时不列猜想。别把相关性写成因果关系。',
      address: SOURCES.S6.url,
      secondary: '',
      matches: '排查、评估或分析结论依赖证据，且用户尚未说明如何核实。'
    },
    {
      id: 'restate',
      name: '动笔前先对齐目的',
      idea: '先对齐目的',
      source: 'pstack · In Your Own Words',
      source_id: 'S7',
      find: 'in your own words',
      quote: "Restate in your own words what you think the user's goals are and what problem they're trying to solve.",
      application: '先复述真正想解决的问题。发现关键歧义时，只追问会影响结果的部分。',
      limit: '目的已清楚或要求直接给正文时，省略确认。不要替用户承诺。',
      address: SOURCES.S7.url,
      secondary: '',
      matches: '有现成的邮件、讨论或需求可读，但目标或希望对方采取的行动还不明确。可先复述理解，确认后再起草。'
    },
    {
      id: 'interview',
      name: '一次只问一个问题',
      idea: '反向采访 · 一次只问一个问题',
      source: 'Lauren Tan · 用 Grok Bot 自动化任何事',
      source_id: 'S8',
      find: 'one question at a time',
      quote: 'Ask one question at a time',
      application: '让 AI 逐个问清受众和希望达成的结果，再据此组织交付物。',
      limit: '已给的内容不重问。要求直接出稿就跳过提问。这里指反向提问技巧，来源是一篇长文。',
      address: SOURCES.S8.url,
      secondary: SOURCES.S8.secondary,
      matches: '只说了要做汇报、PPT 或提案，但缺少受众、主题或想达成的行动。已给出的信息直接沿用。'
    },
    {
      id: 'reframe',
      name: '把感觉说具体',
      idea: '把感觉说具体',
      source: '词汇即能力',
      source_id: 'S9',
      find: 'learn new words',
      quote: 'learn new words. you can only ask for what you can imagine',
      application: '把「高级一点」之类的感受拆成能看见的差别，例如阅读顺序、视觉对比与操作反馈。',
      limit: '不要堆术语，不替用户决定审美。指定颜色、文案或位置时照要求写。',
      address: SOURCES.S9.url,
      secondary: SOURCES.S9.secondary,
      matches: '用户能感受到好坏，但缺少能描述具体变化的领域术语。'
    },
    {
      id: 'repro',
      name: '找到最短复现步骤',
      idea: '先复现故障',
      source: 'pstack · User Guide',
      source_id: 'S1',
      find: 'repro first',
      quote: 'repro first, then fix and verify.',
      application: '先找出触发问题的最短路径。只有在要求修复时，才继续改动并用同一路径验证。',
      limit: '只读日志或明确禁止复现时，直接分析获准查看的证据。',
      address: REPO + 'docs/guide/README.md',
      secondary: '',
      matches: '故障排查需要有可重复的触发步骤。保留用户对修复或诊断范围的要求。'
    },
    {
      id: 'subtract',
      name: '先保留，再删减',
      idea: '保住关键，删去多余',
      source: '让提示词「稍微妄想一点」',
      source_id: 'S2',
      find: 'without breaking anything',
      quote: 'delete half the codebase without breaking anything',
      application: '先确定必须保留的内容，再删掉重复和干扰。',
      limit: '从精简代码迁移到剪辑是本项目的用法。不要擅定删减比例、变速或改字幕。',
      address: WISH,
      secondary: SOURCES.S2.secondary,
      matches: '明确要精简文字、代码、界面或媒体内容，且需要先界定必须保留的内容或功能。'
    },
    {
      id: 'raw',
      name: '回到原始材料',
      idea: '回到原始材料',
      source: 'pstack · Sharpen',
      source_id: 'S6',
      find: 'rawest material',
      quote: 'Name the rawest material they would start from',
      application: '让事实、数字和判断可以追溯到一手材料，缺少证据的细节留空或明确说明。',
      limit: '不发明数据、采访对象或经历。创意写作无需强加资料来源。',
      address: SOURCES.S6.url,
      secondary: '',
      matches: '整理材料、对比或写作任务涉及可查证的事实和数字。'
    }
  ];

  const FURTHER_READING = [
    {
      publisher: 'Latent Space',
      topic: '为什么先让 AI 复述一遍？',
      at: '17:24',
      url: 'https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s',
      secondary: 'https://poteto.fyi/interviews/why-ai-agents-are-turning-into-bots-lauren-tan-and-matt-palmer/',
      related: 'restate',
      guide: '听 Lauren Tan 谈怎样发现 AI 理解错了目标。试着把「回一下邮件」改成先复述沟通目的，再起草。'
    },
    {
      publisher: 'Matt Pocock',
      topic: '专业经验怎样变成清楚的需求？',
      at: '06:47',
      url: 'https://www.youtube.com/watch?v=MN9dGgmLyso&t=407s',
      secondary: 'https://poteto.fyi/interviews/live-poteto-creator-of-pstack-on-shipping-1-000s-of-prs-a-month-at-space/',
      related: 'reframe',
      guide: '留意表达意图和领域经验的关系。试着把「感觉不对」换成一个用户能观察到的变化。'
    },
    {
      publisher: 'Perfology · 演讲',
      topic: '怎样知道改动真的有用？',
      at: '05:56',
      url: 'https://www.youtube.com/watch?v=7jeWwLvx0F0&t=356s',
      secondary: 'https://poteto.fyi/interviews/how-a-spacex-ai-engineer-builds-a-team-of-ai-agents/',
      related: 'prove',
      guide: '听验证环节如何接触真实产物。想一想，自己要看到哪一次操作成功，才愿意接受这次改动。'
    }
  ];

  const ReferenceLibrary = {
    edition: '0.5.0',
    checked: '2026-12-26',
    sources: SOURCES,
    all: REFERENCES,
    furtherReading: FURTHER_READING,
    ids: REFERENCES.map(r => r.id),
    byId(id) {
      return REFERENCES.find(r => r.id === id) || null;
    },
    get(ids) {
      if (!Array.isArray(ids)) return [];
      return ids.map(id => REFERENCES.find(r => r.id === id)).filter(Boolean);
    },
    sourceOf(ref) {
      return ref && ref.source_id ? SOURCES[ref.source_id] || null : null;
    }
  };

  global.ReferenceLibrary = ReferenceLibrary;
})(typeof window !== 'undefined' ? window : globalThis);
