// （土豆姐版）提示词翻译器 v5.0 · 全生态可视化交互总控（支持主指挥台 + 独立历史数据洞察工作台 + 独立双栏偏好设置）
(function () {
  'use strict';

  const ReferenceLibrary = window.ReferenceLibrary;
  const OfflineTranslator = window.OfflineTranslator;
  const MK = window.MotionKit;
  const urlParams = new URLSearchParams(location.search);
  const viewMode = urlParams.get('view') || 'main'; // main | settings | history
  const isSettingsView = viewMode === 'settings';
  const isHistoryView = viewMode === 'history';
  const isMainView = !isSettingsView && !isHistoryView;
  const isHost = Boolean(window.chrome && window.chrome.webview);
  const HOST_PAD_TOTAL = 44;

  if (isHost) {
    document.documentElement.classList.add('floating-host');
    document.body.classList.add('floating-host');
  }

  function postHost(action, payload) {
    if (!isHost) return;
    try { window.chrome.webview.postMessage(JSON.stringify({ action, ...(payload || {}) })); } catch (_) {}
  }

  // ==================== DOM 引用 ====================
  const mainStage = document.getElementById('mainStage');
  const miniBallShell = document.getElementById('miniBallShell');
  const miniBallBtn = document.getElementById('miniBallBtn');
  const miniBallRing = document.getElementById('miniBallRing');

  const card = document.getElementById('translatorCard');
  const dragHandle = document.getElementById('dragHandle');
  const potatoLogoBtn = document.getElementById('potatoLogoBtn');
  const canvas = document.getElementById('wordFlowCanvas');
  const ctx = canvas ? canvas.getContext('2d') : null;

  const danmakuBar = document.getElementById('danmakuBar');
  const danmakuEngineTag = document.getElementById('danmakuEngineTag');
  const danmakuTimer = document.getElementById('danmakuTimer');
  const voiceEq = document.getElementById('voiceEq');
  const voiceEqBars = voiceEq ? Array.from(voiceEq.querySelectorAll('i')) : [];
  const danmakuTrack = document.getElementById('danmakuTrack');
  const danmakuText = document.getElementById('danmakuText');
  const voiceGateTag = document.getElementById('voiceGateTag');
  const danmakuPctEl = document.getElementById('danmakuPct');
  const meterFill = document.getElementById('meterFill');
  const meterThresholdPin = document.getElementById('meterThresholdPin');
  const danmakuDiscardBtn = document.getElementById('danmakuDiscardBtn');
  const danmakuStopBtn = document.getElementById('danmakuStopBtn');
  const danmakuFinishBtn = document.getElementById('danmakuFinishBtn');

  const entryInput = document.getElementById('entryInput');
  const micBtn = document.getElementById('micBtn');
  const museBtn = document.getElementById('museBtn');
  const thinkingDots = document.getElementById('thinkingDots');
  const thinkingLabel = document.getElementById('thinkingLabel');
  const fallbackNowBtn = document.getElementById('fallbackNowBtn');
  const statusBanner = document.getElementById('statusBanner');
  const statusText = document.getElementById('statusText');
  const statusActions = document.getElementById('statusActions');
  const statusClose = document.getElementById('statusClose');

  const resultPanel = document.getElementById('resultPanel');
  const resultMetricsStrip = document.getElementById('resultMetricsStrip');
  const metricCharsDelta = document.getElementById('metricCharsDelta');
  const metricGainPill = document.getElementById('metricGainPill');
  const metricMethodsPill = document.getElementById('metricMethodsPill');
  const originModeSeg = document.getElementById('originModeSeg');
  const resultScroll = document.getElementById('resultScroll');
  const resultScrollBar = document.getElementById('resultScrollBar');
  const originPreview = document.getElementById('originPreview');
  const originPreviewText = document.getElementById('originPreviewText');
  const resultContent = document.getElementById('resultContent');
  const refChipsBar = document.getElementById('refChipsBar');
  const refineBar = document.getElementById('refineBar');
  const sourceBtn = document.getElementById('sourceBtn');
  const resultMeta = document.getElementById('resultMeta');
  const resultLatency = document.getElementById('resultLatency');
  const retranslateBtn = document.getElementById('retranslateBtn');
  const editOriginBtn = document.getElementById('editOriginBtn');
  const copyBtn = document.getElementById('copyBtn');
  const copyBtnText = document.getElementById('copyBtnText');

  const quickModelSelect = document.getElementById('quickModelSelect');
  const historyBtn = document.getElementById('historyBtn');
  const historyCountEl = document.getElementById('historyCount');
  const restoreBtn = document.getElementById('restoreBtn');
  const clearBtn = document.getElementById('clearBtn');
  const settingsBtn = document.getElementById('settingsBtn');
  const pinBtn = document.getElementById('pinBtn');
  const hideBtn = document.getElementById('hideBtn');
  const quickSamples = document.getElementById('quickSamples');
  const samplesList = document.getElementById('samplesList');
  const addSampleBtn = document.getElementById('addSampleBtn');
  const addSampleBackdrop = document.getElementById('addSampleBackdrop');
  const addSampleCloseBtn = document.getElementById('addSampleCloseBtn');
  const newSampleLabel = document.getElementById('newSampleLabel');
  const newSampleText = document.getElementById('newSampleText');
  const confirmAddSampleBtn = document.getElementById('confirmAddSampleBtn');
  const resetSamplesBtn = document.getElementById('resetSamplesBtn');

  // 独立历史数据洞察工作台 DOM
  const historyModalWrap = document.getElementById('historyModalWrap');
  const historyShell = document.getElementById('historyShell');
  const historyDragHandle = document.getElementById('historyDragHandle');
  const historyCloseBtn = document.getElementById('historyCloseBtn');
  const historyMinBtn = document.getElementById('historyMinBtn');
  const historyClearAllBtn = document.getElementById('historyClearAllBtn');
  const kpiTotalFlowEl = document.getElementById('kpiTotalFlow');
  const kpiTodayCount = document.getElementById('kpiTodayCount');
  const kpiSparkBars = document.getElementById('kpiSparkBars');
  const kpiGainRatio = document.getElementById('kpiGainRatio');
  const kpiSrcBar = document.getElementById('kpiSrcBar');
  const kpiBodyBar = document.getElementById('kpiBodyBar');
  const kpiSrcChars = document.getElementById('kpiSrcChars');
  const kpiBodyChars = document.getElementById('kpiBodyChars');
  const kpiMethodBars = document.getElementById('kpiMethodBars');
  const kpiRingCircle = document.getElementById('kpiRingCircle');
  const kpiOnlinePctFlowEl = document.getElementById('kpiOnlinePctFlow');
  const kpiStarCount = document.getElementById('kpiStarCount');
  const kpiTuneCount = document.getElementById('kpiTuneCount');
  const kpiNoteCount = document.getElementById('kpiNoteCount');
  const historySearch = document.getElementById('historySearch');
  const historyFilterTabs = document.getElementById('historyFilterTabs');
  const methodFilterTag = document.getElementById('methodFilterTag');
  const historyList = document.getElementById('historyList');
  const historyDetailEmpty = document.getElementById('historyDetailEmpty');
  const historyDetailView = document.getElementById('historyDetailView');
  const detailTime = document.getElementById('detailTime');
  const detailModel = document.getElementById('detailModel');
  const detailCharDelta = document.getElementById('detailCharDelta');
  const detailStarBtn = document.getElementById('detailStarBtn');
  const detailTuneBtn = document.getElementById('detailTuneBtn');
  const detailDelBtn = document.getElementById('detailDelBtn');
  const detailCopySrcBtn = document.getElementById('detailCopySrcBtn');
  const detailCopyBodyBtn = document.getElementById('detailCopyBodyBtn');
  const detailSourceText = document.getElementById('detailSourceText');
  const detailResultText = document.getElementById('detailResultText');
  const detailMethodsCard = document.getElementById('detailMethodsCard');
  const detailMethodsList = document.getElementById('detailMethodsList');
  const detailNoteInput = document.getElementById('detailNoteInput');
  const detailRerunBtn = document.getElementById('detailRerunBtn');

  // 独立设置窗口 DOM
  const settingsModalWrap = document.getElementById('settingsModalWrap');
  const settingsShell = document.getElementById('settingsShell');
  const settingsDragHandle = document.getElementById('settingsDragHandle');
  const settingsHeadDrag = document.getElementById('settingsHeadDrag');
  const settingsCloseBtn = document.getElementById('settingsCloseBtn');
  const settingsMinBtn = document.getElementById('settingsMinBtn');
  const settingsTabs = document.getElementById('settingsTabs');
  const settingsPaneTitle = document.getElementById('settingsPaneTitle');
  const settingsPaneDesc = document.getElementById('settingsPaneDesc');
  const activeModelBanner = document.getElementById('activeModelBanner');
  const activeModelDot = document.getElementById('activeModelDot');
  const activeModelTitle = document.getElementById('activeModelTitle');
  const activeModelSub = document.getElementById('activeModelSub');
  const providerStatusGrid = document.getElementById('providerStatusGrid');
  const setRewriteMode = document.getElementById('setRewriteMode');
  const setProvider = document.getElementById('setProvider');
  const apiKeyLabel = document.getElementById('apiKeyLabel');
  const setApiKey = document.getElementById('setApiKey');
  const toggleKeyVisBtn = document.getElementById('toggleKeyVisBtn');
  const clearKeyBtn = document.getElementById('clearKeyBtn');
  const setModelSelect = document.getElementById('setModelSelect');
  const fetchModelsBtn = document.getElementById('fetchModelsBtn');
  const setModel = document.getElementById('setModel');
  const thinkingRow = document.getElementById('thinkingRow');
  const setDeepseekThinking = document.getElementById('setDeepseekThinking');
  const setApiBaseUrl = document.getElementById('setApiBaseUrl');
  const testApiBtn = document.getElementById('testApiBtn');
  const getGeminiKeyLink = document.getElementById('getGeminiKeyLink');
  const getOpenAIKeyLink = document.getElementById('getOpenAIKeyLink');
  const apiTestMsg = document.getElementById('apiTestMsg');
  const skinPickerGrid = document.getElementById('skinPickerGrid');
  const avatarPickerGrid = document.getElementById('avatarPickerGrid');
  const setWindowWidth = document.getElementById('setWindowWidth');
  const setFontSize = document.getElementById('setFontSize');
  const setFontFamily = document.getElementById('setFontFamily');
  const setOriginDisplayMode = document.getElementById('setOriginDisplayMode');
  const asrModelStatusLine = document.getElementById('asrModelStatusLine');
  const setAsrEngine = document.getElementById('setAsrEngine');
  const setMicDevice = document.getElementById('setMicDevice');
  const probeMicBtn = document.getElementById('probeMicBtn');
  const micProbeMsg = document.getElementById('micProbeMsg');
  const probeWave = document.getElementById('probeWave');
  const setRealtimeDanmaku = document.getElementById('setRealtimeDanmaku');
  const setAutoTranslateVoice = document.getElementById('setAutoTranslateVoice');
  const setGlossaryEnabled = document.getElementById('setGlossaryEnabled');
  const setGlossaryHotwords = document.getElementById('setGlossaryHotwords');
  const glossaryTestInput = document.getElementById('glossaryTestInput');
  const glossaryTestBtn = document.getElementById('glossaryTestBtn');
  const glossaryTestResult = document.getElementById('glossaryTestResult');
  const glossaryCountLabel = document.getElementById('glossaryCountLabel');
  const glossaryResetBtn = document.getElementById('glossaryResetBtn');
  const glossaryAddBtn = document.getElementById('glossaryAddBtn');
  const glossaryEditor = document.getElementById('glossaryEditor');
  const glEditId = document.getElementById('glEditId');
  const glEditCanonical = document.getElementById('glEditCanonical');
  const glEditAliases = document.getElementById('glEditAliases');
  const glEditContext = document.getElementById('glEditContext');
  const glEditBlacklist = document.getElementById('glEditBlacklist');
  const glEditCancelBtn = document.getElementById('glEditCancelBtn');
  const glEditSaveBtn = document.getElementById('glEditSaveBtn');
  const glossaryList = document.getElementById('glossaryList');
  const setAutoCopy = document.getElementById('setAutoCopy');
  const setAlwaysOnTop = document.getElementById('setAlwaysOnTop');
  const setAutoPetOnBlur = document.getElementById('setAutoPetOnBlur');
  const setLaunchAtStartup = document.getElementById('setLaunchAtStartup');
  const setGameMode = document.getElementById('setGameMode');
  const setReduceMotion = document.getElementById('setReduceMotion');
  const setLowMemoryMode = document.getElementById('setLowMemoryMode');
  const setHotkeyToggle = document.getElementById('setHotkeyToggle');
  const setHotkeyVoice = document.getElementById('setHotkeyVoice');
  const settingsDataSummary = document.getElementById('settingsDataSummary');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const saveSettingsText = document.getElementById('saveSettingsText');
  const settingsSaveMsg = document.getElementById('settingsSaveMsg');

  const appleMenuPopover = document.getElementById('appleMenuPopover');
  const potatoContextMenu = document.getElementById('potatoContextMenu');
  const ctxExpandBtn = document.getElementById('ctxExpandBtn');
  const ctxShrinkBtn = document.getElementById('ctxShrinkBtn');
  const ctxExpandMeta = document.getElementById('ctxExpandMeta');
  const ctxShrinkMeta = document.getElementById('ctxShrinkMeta');
  const globalEditContextMenu = document.getElementById('globalEditContextMenu');
  const editCtxTitle = document.getElementById('editCtxTitle');
  const editCtxCutBtn = document.getElementById('editCtxCutBtn');
  const editCtxCopyBtn = document.getElementById('editCtxCopyBtn');
  const editCtxPasteBtn = document.getElementById('editCtxPasteBtn');
  const editCtxAllBtn = document.getElementById('editCtxAllBtn');
  const editCtxClearBtn = document.getElementById('editCtxClearBtn');
  const refBackdrop = document.getElementById('refBackdrop');
  const methodAtlasBar = document.getElementById('methodAtlasBar');
  const refList = document.getElementById('refList');
  const refCloseBtn = document.getElementById('refCloseBtn');

  const PANE_META = {
    model: { title: '模型与 API', desc: '支持 8 大主流大模型与自定义接口，各自提供独立具体模型选择框与 Windows DPAPI 本地加密' },
    appearance: { title: '外观与形象', desc: '4 档苹果 HIG 液态玻璃皮肤、9 款 3D 液态玻璃角色形象，以及宽度、字号与字体排版统一配置' },
    voice: { title: '语音与仅中英', desc: '已锁定中英双语纯净识别，自动拦截日文/粤语，内置 222 条术语记忆库（个人记忆库优先）' },
    snippets: { title: '常用库与习惯', desc: '管理开头语、结尾语、指定位置插槽、消息下方补充框与自动捕获的待确认习惯箱' },
    window: { title: '浮窗与数据', desc: '管理桌面交互习惯、低内存省电模式、全局快捷键以及本地历史数据导出' },
    update: { title: '软件更新', desc: '直连 GitHub 官方 Releases 通道，支持断点续传、SHA-256 强制校验与无损覆盖自动升级' }
  };

  // 自动更新与全局共享 Toast DOM
  const mainUpdatePill = document.getElementById('mainUpdatePill');
  const mainUpdatePillText = document.getElementById('mainUpdatePillText');
  const appVersionBadge = document.getElementById('appVersionBadge');
  const tabUpdateDot = document.getElementById('tabUpdateDot');
  const updStatusTitle = document.getElementById('updStatusTitle');
  const updStatusSub = document.getElementById('updStatusSub');
  const updVersionTag = document.getElementById('updVersionTag');
  const updProgressWrap = document.getElementById('updProgressWrap');
  const updProgressText = document.getElementById('updProgressText');
  const updProgressPct = document.getElementById('updProgressPct');
  const updProgressFill = document.getElementById('updProgressFill');
  const updProgressDetail = document.getElementById('updProgressDetail');
  const updCheckBtn = document.getElementById('updCheckBtn');
  const updCheckBtnText = document.getElementById('updCheckBtnText');
  const updDownloadBtn = document.getElementById('updDownloadBtn');
  const updCancelBtn = document.getElementById('updCancelBtn');
  const updInstallBtn = document.getElementById('updInstallBtn');
  const updManualLink = document.getElementById('updManualLink');
  const updMsgLine = document.getElementById('updMsgLine');
  const updNotesCard = document.getElementById('updNotesCard');
  const updShaBadge = document.getElementById('updShaBadge');
  const updReleaseNotes = document.getElementById('updReleaseNotes');
  const globalToast = document.getElementById('globalToast');
  const globalToastText = document.getElementById('globalToastText');
  const globalToastClose = document.getElementById('globalToastClose');
  let globalToastTimer = 0;
  let updatePollTimer = 0;
  let fetchModelsSeq = 0;
  let testApiSeq = 0;

  const AVATAR_ASSETS = {
    potato: './assets/Avatar.png',
    cat: './assets/avatar_cat.png',
    shiba: './assets/avatar_shiba.png',
    bot: './assets/avatar_bot.png',
    fox: './assets/avatar_fox.png',
    labubu_pink: './assets/avatar_labubu_pink.png',
    labubu_mint: './assets/avatar_labubu_mint.png',
    collie: './assets/avatar_collie.png',
    husky: './assets/avatar_husky.png'
  };

  const WINDOW_WIDTH_MAP = { compact: 740, standard: 796, wide: 920 };

  const PROVIDER_META = {
    deepseek: {
      label: 'DeepSeek 官方', keyLabel: 'DeepSeek API Key',
      keyField: 'deepseekApiKey', urlField: 'deepseekBaseUrl', modelField: 'deepseekModel', hasKeyField: 'hasDeepSeekKey',
      defaultUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-flash',
      dotId: 'provDotDeepseek', subId: 'provSubDeepseek'
    },
    openai: {
      label: 'OpenAI / Codex', keyLabel: 'OpenAI API Key',
      keyField: 'openaiApiKey', urlField: 'openaiBaseUrl', modelField: 'openaiModel', hasKeyField: 'hasOpenAIKey',
      defaultUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-6-luna',
      dotId: 'provDotOpenai', subId: 'provSubOpenai'
    },
    gemini: {
      label: 'Google Gemini', keyLabel: 'Gemini API Key',
      keyField: 'geminiApiKey', urlField: 'geminiBaseUrl', modelField: 'geminiModel', hasKeyField: 'hasGeminiKey',
      defaultUrl: 'https://generativelanguage.googleapis.com', defaultModel: 'gemini-3.5-flash-lite',
      dotId: 'provDotGemini', subId: 'provSubGemini'
    },
    claude: {
      label: 'Anthropic Claude', keyLabel: 'Claude API Key',
      keyField: 'claudeApiKey', urlField: 'claudeBaseUrl', modelField: 'claudeModel', hasKeyField: 'hasClaudeKey',
      defaultUrl: 'https://api.anthropic.com', defaultModel: 'claude-sonnet-5-6',
      dotId: 'provDotClaude', subId: 'provSubClaude'
    },
    qwen: {
      label: '阿里云百炼 Qwen', keyLabel: 'DashScope API Key',
      keyField: 'qwenApiKey', urlField: 'qwenBaseUrl', modelField: 'qwenModel', hasKeyField: 'hasQwenKey',
      defaultUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus',
      dotId: 'provDotQwen', subId: 'provSubQwen'
    },
    kimi: {
      label: '月之暗面 Kimi', keyLabel: 'Moonshot API Key',
      keyField: 'kimiApiKey', urlField: 'kimiBaseUrl', modelField: 'kimiModel', hasKeyField: 'hasKimiKey',
      defaultUrl: 'https://api.moonshot.cn/v1', defaultModel: 'kimi-k3',
      dotId: 'provDotKimi', subId: 'provSubKimi'
    },
    glm: {
      label: '智谱 BigModel GLM', keyLabel: '智谱 API Key',
      keyField: 'glmApiKey', urlField: 'glmBaseUrl', modelField: 'glmModel', hasKeyField: 'hasGlmKey',
      defaultUrl: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-5.3-flash',
      dotId: 'provDotGlm', subId: 'provSubGlm'
    },
    custom: {
      label: '自定义兼容接口', keyLabel: '自定义 API Key',
      keyField: 'customApiKey', urlField: 'customBaseUrl', modelField: 'customModel', hasKeyField: 'hasCustomKey',
      defaultUrl: 'https://api.openai.com/v1', defaultModel: '',
      dotId: 'provDotCustom', subId: 'provSubCustom'
    }
  };
  const PROVIDER_IDS = Object.keys(PROVIDER_META);

  const DEFAULT_SAMPLES = [
    { id: 'perf', label: '程序太卡提速', sample: '现在这个程序有点卡，我想让它运行速度更快一点' },
    { id: 'crash', label: '修复闪退防复发', sample: '检查一下这个闪退问题并优化' },
    { id: 'ppt', label: '做汇报 PPT', sample: '帮我做个汇报 PPT' },
    { id: 'ui', label: '界面太挤优化', sample: '这个页面的字也太多了，我就想让人一眼看到价格，购买按钮先别动。' }
  ];

  const state = {
    settings: {
      provider: 'deepseek', rewriteMode: 'auto',
      deepseekApiKey: '', deepseekBaseUrl: 'https://api.deepseek.com', deepseekModel: 'deepseek-flash', deepseekThinking: false,
      openaiApiKey: '', openaiBaseUrl: 'https://api.openai.com/v1', openaiModel: 'gpt-6-luna',
      geminiApiKey: '', geminiBaseUrl: 'https://generativelanguage.googleapis.com', geminiModel: 'gemini-3.5-flash-lite',
      claudeApiKey: '', claudeBaseUrl: 'https://api.anthropic.com', claudeModel: 'claude-sonnet-5-6',
      qwenApiKey: '', qwenBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', qwenModel: 'qwen-plus',
      kimiApiKey: '', kimiBaseUrl: 'https://api.moonshot.cn/v1', kimiModel: 'k3.2-flash',
      glmApiKey: '', glmBaseUrl: 'https://open.bigmodel.cn/api/paas/v4', glmModel: 'glm-5.3-flash',
      customApiKey: '', customBaseUrl: 'https://api.openai.com/v1', customModel: '', customModelsCache: [],
      apiBaseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-flash',
      skin: 'midnight', avatar: 'potato', windowWidthPreset: 'standard', fontSizePreset: 'standard', fontFamilyPreset: 'apple',
      originDisplayMode: 'full',
      lowMemoryMode: true,
      asrEngine: 'whisper', micDeviceIndex: -1, realtimeDanmaku: true, autoTranslateAfterVoice: false,
      autoCopy: true, alwaysOnTop: true, autoPetOnBlur: false, gameMode: false, reduceMotion: false,
      hotkeyToggle: 'Alt+Space', hotkeyVoice: 'Alt+V', launchAtStartup: false,
      quickSamples: DEFAULT_SAMPLES
    },
    retranslateCount: 0,
    presets: {
      deepseek: [
        { id: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash (极速推荐)' },
        { id: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro (深度推理)' },
        { id: 'deepseek-v4-flash', label: 'DeepSeek-V4-Flash (兼容路由)' }
      ],
      openai: [
        { id: 'gpt-6-luna', label: 'GPT-6 Luna (极速性价比推荐)' },
        { id: 'gpt-6-sol', label: 'GPT-6 Sol (均衡主力)' },
        { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (旗舰推理/编码)' },
        { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna (轻量稳定)' }
      ],
      gemini: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (极速推荐/免费可用)' },
        { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (1.5s 超快稳定)' },
        { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite 最新版 (动态极速)' },
        { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (深度平衡)' },
        { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash (进阶推理)' }
      ],
      custom: []
    },
    asrAvailable: false,
    asrModelName: '',
    isComposing: false,
    busy: false,
    requestSeq: 0,
    activeController: null,
    activeAnimFrame: 0,
    lastSource: '',
    currentResult: null,
    copyResetTimer: 0,
    recording: false,
    recStartTs: 0,
    recTimerInterval: 0,
    browserRecognition: null,
    sseSource: null,
    sseReconnectTimer: 0,
    sseRetryDelay: 1200,
    submitAfterDictation: false,
    voice: {
      utteranceStack: [],
      discardedUttIds: new Set(),
      livePartial: '',
      liveUttId: 0,
      speechActive: false,
      actionState: 'idle',
      lastDiscarded: null,
      undoDiscardTimer: 0,
      browserActiveIndex: -1,
      browserDiscardedIndices: new Set(),
      pendingBrowserFinalIndices: new Set(),
      browserFinalChain: Promise.resolve()
    },
    glossary: {
      enabled: true,
      autoInjectHotwords: true,
      fuzzyThreshold: 0.78,
      contextBoost: 0.18,
      entries: []
    },
    historyItems: [],
    historyFilter: 'all',
    historyMethodFilter: '',
    selectedHistoryId: '',
    clearConfirmUntil: 0,
    miniBall: false,
    settingsModalBackdropDown: false,
    historyModalBackdropDown: false,
    settingsFxInitialized: false,
    historyFxInitialized: false
  };

  // ==================== 自定义苹果毛玻璃弹出下拉选择器（含扩高护栏 + 键盘导航） ====================
  const appleSelectTriggers = new Map();
  let activeMenuSelect = null;
  let ignoreResizeCloseUntil = 0;

  function closeAppleMenu(restoreFocus) {
    if (!appleMenuPopover || appleMenuPopover.hidden) return;
    const prevTrigger = activeMenuSelect ? appleSelectTriggers.get(activeMenuSelect) : null;
    if (prevTrigger) prevTrigger.setAttribute('aria-expanded', 'false');
    activeMenuSelect = null;
    MK.smoothHide(appleMenuPopover, () => {
      if (isHost && isMainView) notifyHostResize();
    });
    if (restoreFocus && prevTrigger) { try { prevTrigger.focus(); } catch (_) {} }
  }

  function syncAppleSelectDisplay(selectEl) {
    const trigger = appleSelectTriggers.get(selectEl);
    if (!trigger) return;
    const lbl = trigger.querySelector('.apple-select-label');
    const opt = selectEl.options[selectEl.selectedIndex];
    if (lbl) lbl.textContent = opt ? opt.textContent : '请选择…';
  }

  function syncAllAppleSelects() {
    appleSelectTriggers.forEach((_, sel) => syncAppleSelectDisplay(sel));
  }

  function openAppleMenuFor(selectEl, triggerBtn) {
    if (activeMenuSelect === selectEl && !appleMenuPopover.hidden) { closeAppleMenu(false); return; }
    closeAppleMenu(false);
    activeMenuSelect = selectEl;
    triggerBtn.setAttribute('aria-expanded', 'true');

    appleMenuPopover.innerHTML = Array.from(selectEl.options).map((opt, idx) => {
      const selected = idx === selectEl.selectedIndex;
      return `
        <button type="button" class="apple-menu-option ${selected ? 'is-selected' : ''}" role="option" aria-selected="${selected}" data-idx="${idx}">
          <span>${escapeHtml(opt.textContent)}</span>
          <svg class="apple-menu-check" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>`;
    }).join('');

    appleMenuPopover.hidden = false;
    appleMenuPopover.style.maxHeight = '270px';
    const rect = triggerBtn.getBoundingClientRect();
    const popW = Math.max(rect.width, 210);
    appleMenuPopover.style.width = `${Math.min(360, popW)}px`;
    const naturalH = Math.min(270, appleMenuPopover.scrollHeight + 4);
    const left = Math.max(8, Math.min(window.innerWidth - Math.min(360, popW) - 8, rect.left));
    let top;
    if (isHost && isMainView) {
      const maxHostH = Math.min(820, Math.max(360, (window.screen && window.screen.availHeight ? window.screen.availHeight - 24 : 780)));
      const belowTop = Math.round(rect.bottom + 6);
      if (belowTop + naturalH + 22 <= maxHostH) {
        top = belowTop;
        const neededH = Math.ceil(top + naturalH + 22);
        if (neededH > window.innerHeight) {
          ignoreResizeCloseUntil = performance.now() + 380;
          postHost('resize', { width: computeIdealWidth() + HOST_PAD_TOTAL, height: neededH });
        }
      } else {
        const availUp = Math.max(120, Math.floor(rect.top - 14));
        const clampedH = Math.min(naturalH, availUp);
        appleMenuPopover.style.maxHeight = `${clampedH}px`;
        top = Math.max(8, Math.round(rect.top - clampedH - 6));
      }
    } else {
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const openUp = spaceBelow < naturalH && rect.top > spaceBelow;
      if (openUp) {
        const clampedH = Math.min(naturalH, Math.max(120, Math.floor(rect.top - 14)));
        appleMenuPopover.style.maxHeight = `${clampedH}px`;
        top = Math.max(8, Math.round(rect.top - clampedH - 6));
      } else {
        const clampedH = Math.min(naturalH, Math.max(120, Math.floor(spaceBelow)));
        appleMenuPopover.style.maxHeight = `${clampedH}px`;
        top = Math.round(rect.bottom + 6);
      }
    }
    appleMenuPopover.style.left = `${Math.round(left)}px`;
    appleMenuPopover.style.top = `${Math.round(top)}px`;
    MK.smoothShow(appleMenuPopover);
    const activeOpt = appleMenuPopover.querySelector('.apple-menu-option.is-selected') || appleMenuPopover.querySelector('.apple-menu-option');
    if (activeOpt) setTimeout(() => { try { activeOpt.focus(); } catch (_) {} }, 20);
  }

  function enhanceNativeSelects() {
    document.querySelectorAll('select.native-select-hidden').forEach(sel => {
      if (appleSelectTriggers.has(sel)) return;
      sel.setAttribute('tabindex', '-1');
      sel.setAttribute('aria-hidden', 'true');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'apple-select-trigger';
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
      btn.innerHTML = `<span class="apple-select-label"></span><svg class="apple-select-chev" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.2 6.2L8 10L11.8 6.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      sel.insertAdjacentElement('afterend', btn);
      appleSelectTriggers.set(sel, btn);
      syncAppleSelectDisplay(sel);
      btn.addEventListener('click', e => { e.stopPropagation(); openAppleMenuFor(sel, btn); });
      btn.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openAppleMenuFor(sel, btn);
        }
      });
      if (sel.id) {
        const lbl = document.querySelector(`label[for="${sel.id}"]`);
        if (lbl && !lbl.dataset.appleLabelBound) {
          lbl.dataset.appleLabelBound = '1';
          lbl.addEventListener('click', e => { e.preventDefault(); btn.focus(); openAppleMenuFor(sel, btn); });
        }
      }
    });
  }

  function commitAppleMenuOption(optBtn) {
    if (!optBtn || !activeMenuSelect) return;
    const idx = Number(optBtn.dataset.idx);
    const sel = activeMenuSelect;
    closeAppleMenu(true);
    if (!Number.isNaN(idx) && idx >= 0 && idx < sel.options.length) {
      if (sel.selectedIndex !== idx) {
        sel.selectedIndex = idx;
        syncAppleSelectDisplay(sel);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (sel === quickModelSelect && sel.value === 'open-settings') {
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }

  if (appleMenuPopover) {
    appleMenuPopover.addEventListener('click', e => {
      const optBtn = e.target.closest('.apple-menu-option');
      if (optBtn) commitAppleMenuOption(optBtn);
    });
    appleMenuPopover.addEventListener('keydown', e => {
      const opts = Array.from(appleMenuPopover.querySelectorAll('.apple-menu-option'));
      if (!opts.length) return;
      const curIdx = opts.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); opts[(curIdx + 1 + opts.length) % opts.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(curIdx - 1 + opts.length) % opts.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); opts[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); opts[opts.length - 1].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); commitAppleMenuOption(document.activeElement.closest('.apple-menu-option')); }
      else if (e.key === 'Tab') { closeAppleMenu(true); }
    });
  }

  document.addEventListener('pointerdown', e => {
    if (!appleMenuPopover || appleMenuPopover.hidden) return;
    if (e.target.closest('#appleMenuPopover') || e.target.closest('.apple-select-trigger')) return;
    closeAppleMenu(false);
  });

  const settingsScrollEl = document.getElementById('settingsScroll');
  if (settingsScrollEl) settingsScrollEl.addEventListener('scroll', () => closeAppleMenu(false), { passive: true });
  window.addEventListener('resize', () => { if (performance.now() >= ignoreResizeCloseUntil) closeAppleMenu(false); }, { passive: true });
  window.addEventListener('blur', () => closeAppleMenu(false));

  enhanceNativeSelects();

  // ==================== 初始化 8 大 UI 动效库 ====================
  const historyCounterFlow = historyCountEl ? new MK.AppleNumberFlow(historyCountEl, { duration: 640, continuous: true }) : null;
  const latencyFlow = resultLatency ? new MK.AppleNumberFlow(resultLatency, { suffix: 'ms', duration: 540, continuous: false }) : null;
  const volumePctFlow = danmakuPctEl ? new MK.AppleNumberFlow(danmakuPctEl, { suffix: '%', duration: 300, continuous: false }) : null;
  const kpiTotalFlow = kpiTotalFlowEl ? new MK.AppleNumberFlow(kpiTotalFlowEl, { duration: 720, continuous: true }) : null;
  const kpiOnlinePctFlow = kpiOnlinePctFlowEl ? new MK.AppleNumberFlow(kpiOnlinePctFlowEl, { suffix: '%', duration: 650, continuous: false }) : null;
  const scrollProgressCtl = MK.bindScrollProgress(resultScroll, resultScrollBar);

  function ensureSettingsFx() {
    if (state.settingsFxInitialized) return;
    state.settingsFxInitialized = true;
    MK.initAuroraCanvas(document.getElementById('settingsAuroraCanvas'), { speed: 0.09, scale: 0.5, fps: 24 });
    MK.initLiquidGlassSurface(settingsShell, 'lg-settings-filter');
  }

  function ensureHistoryFx() {
    if (state.historyFxInitialized) return;
    state.historyFxInitialized = true;
    MK.initAuroraCanvas(document.getElementById('historyAuroraCanvas'), { speed: 0.08, scale: 0.5, fps: 24 });
    MK.initLiquidGlassSurface(historyShell, 'lg-history-filter');
  }

  if (isSettingsView) {
    settingsModalWrap.hidden = false;
    ensureSettingsFx();
  } else if (isHistoryView) {
    historyModalWrap.hidden = false;
    ensureHistoryFx();
  } else {
    MK.initAuroraCanvas(document.getElementById('mainAuroraCanvas'), { speed: 0.085, scale: 0.5, fps: 26 });
    MK.initLiquidGlassSurface(card, 'lg-main-filter');
  }

  MK.initAppleSwitches(document);
  document.querySelectorAll('.ui-ripple-host').forEach(btn => MK.attachRipple(btn));
  if (probeWave && !probeWave.children.length) {
    probeWave.innerHTML = Array.from({ length: 20 }, () => '<i></i>').join('');
  }

  // ==================== 窗口自适应尺寸、拖拽与多窗消息 ====================
  let resizeTimer = 0;
  function computeIdealWidth() {
    const inputLen = (entryInput && entryInput.value ? entryInput.value.length : 0);
    const resultLen = (state.currentResult && state.currentResult.body ? state.currentResult.body.length : 0);
    const danmakuLen = (danmakuBar && !danmakuBar.hidden && danmakuText.textContent ? danmakuText.textContent.length : 0);
    const maxLen = Math.max(inputLen, resultLen, danmakuLen);
    let w = WINDOW_WIDTH_MAP[state.settings.windowWidthPreset] || 796;
    if (maxLen > 90) w = Math.max(w, 840);
    if (maxLen > 180) w = Math.max(w, 920);
    return Math.min(w, Math.max(560, window.screen.availWidth - 64));
  }

  function applyOriginDisplayMode(mode) {
    const m = ['full', 'compact', 'hidden'].includes(mode) ? mode : 'full';
    state.settings.originDisplayMode = m;
    if (originModeSeg) {
      originModeSeg.querySelectorAll('.origin-seg-btn').forEach(btn => {
        const active = btn.dataset.originMode === m;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
      });
    }
    if (originPreview) {
      const hasSrc = Boolean(state.lastSource && originPreviewText && originPreviewText.textContent.trim());
      originPreview.classList.toggle('is-full', m === 'full');
      originPreview.classList.toggle('is-compact', m === 'compact');
      originPreview.hidden = (!hasSrc || m === 'hidden');
    }
    if (setOriginDisplayMode && setOriginDisplayMode.value !== m) {
      setOriginDisplayMode.value = m;
      syncAppleSelectDisplay(setOriginDisplayMode);
    }
    if (isMainView) {
      if (scrollProgressCtl) setTimeout(() => scrollProgressCtl.update(), 40);
      notifyHostResize();
    }
  }

  function applyAppearanceSettings(s) {
    const cfg = s || state.settings;
    const skin = ['midnight', 'daylight', 'amber', 'graphite'].includes(cfg.skin) ? cfg.skin : 'midnight';
    const avatar = AVATAR_ASSETS[cfg.avatar] ? cfg.avatar : 'potato';
    const fontSize = ['compact', 'standard', 'large'].includes(cfg.fontSizePreset) ? cfg.fontSizePreset : 'standard';
    const fontFamily = ['apple', 'yahei', 'mono'].includes(cfg.fontFamilyPreset) ? cfg.fontFamilyPreset : 'apple';
    const originMode = ['full', 'compact', 'hidden'].includes(cfg.originDisplayMode) ? cfg.originDisplayMode : 'full';
    document.documentElement.dataset.skin = skin;
    document.documentElement.dataset.fontSize = fontSize;
    document.documentElement.dataset.fontFamily = fontFamily;

    const src = AVATAR_ASSETS[avatar];
    document.querySelectorAll('.js-brand-avatar').forEach(img => {
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    });
    if (skinPickerGrid) {
      skinPickerGrid.querySelectorAll('.skin-card').forEach(btn => btn.classList.toggle('active', btn.dataset.skin === skin));
    }
    if (avatarPickerGrid) {
      avatarPickerGrid.querySelectorAll('.avatar-card').forEach(btn => btn.classList.toggle('active', btn.dataset.avatar === avatar));
    }
    applyOriginDisplayMode(originMode);
    try {
      localStorage.setItem('pm_appearance_cache', JSON.stringify({
        skin, avatar, fontSizePreset: fontSize, fontFamilyPreset: fontFamily,
        windowWidthPreset: cfg.windowWidthPreset || 'standard', originDisplayMode: originMode
      }));
    } catch (_) {}
    if (isMainView) notifyHostResize();
  }

  // 启动首帧零闪烁预应用本地缓存外观（如柴犬/皮肤），绝不先闪土豆
  (function preApplyCachedAppearance() {
    try {
      const raw = localStorage.getItem('pm_appearance_cache');
      if (!raw) return;
      const cached = JSON.parse(raw);
      if (cached && typeof cached === 'object') {
        Object.assign(state.settings, cached);
        applyAppearanceSettings(state.settings);
      }
    } catch (_) {}
  })();

  let lastSentHostW = 0;
  let lastSentHostH = 0;

  function notifyHostResize(forceSend) {
    if (!isMainView) return;
    const idealW = computeIdealWidth();
    if (!isHost) {
      document.documentElement.style.setProperty('--card-width', `min(${idealW}px, 100%)`);
      return;
    }
    if (document.documentElement.classList.contains('host-hidden') && !forceSend) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!card) return;
      if (document.documentElement.classList.contains('host-hidden') && !forceSend) return;
      let h = Math.max(150, Math.min(830, Math.ceil(card.scrollHeight) + HOST_PAD_TOTAL));
      if (appleMenuPopover && !appleMenuPopover.hidden) {
        const menuBottom = Math.ceil((parseFloat(appleMenuPopover.style.top) || 0) + (appleMenuPopover.offsetHeight || 0) + 22);
        h = Math.max(h, Math.min(830, menuBottom));
        ignoreResizeCloseUntil = performance.now() + 360;
      }
      if (potatoContextMenu && !potatoContextMenu.hidden) {
        const ctxBottom = Math.ceil((parseFloat(potatoContextMenu.style.top) || 0) + (potatoContextMenu.offsetHeight || 0) + 22);
        h = Math.max(h, Math.min(830, ctxBottom));
        ignoreResizeCloseUntil = performance.now() + 360;
      }
      if (globalEditContextMenu && !globalEditContextMenu.hidden) {
        const editBottom = Math.ceil((parseFloat(globalEditContextMenu.style.top) || 0) + (globalEditContextMenu.offsetHeight || 0) + 22);
        h = Math.max(h, Math.min(830, editBottom));
        ignoreResizeCloseUntil = performance.now() + 360;
      }
      const nextW = idealW + HOST_PAD_TOTAL;
      if (!forceSend && Math.abs(nextW - lastSentHostW) <= 2 && Math.abs(h - lastSentHostH) <= 2) return;
      lastSentHostW = nextW;
      lastSentHostH = h;
      postHost('resize', { width: nextW, height: h });
    }, 64);
  }

  if (isMainView && typeof ResizeObserver !== 'undefined' && card) {
    new ResizeObserver(() => notifyHostResize()).observe(card);
  }

  function bindHostDrag(el, allowed) {
    if (!el) return;
    el.addEventListener('mousedown', e => {
      if (!isHost || !allowed || e.button !== 0 || e.target.closest('.no-drag')) return;
      closeAppleMenu(false);
      postHost('drag');
    });
  }
  bindHostDrag(dragHandle, isMainView);
  bindHostDrag(settingsDragHandle, isSettingsView);
  bindHostDrag(settingsHeadDrag, isSettingsView);
  bindHostDrag(historyDragHandle, isHistoryView);

  function closePotatoContextMenu(restoreFocus) {
    if (!potatoContextMenu || potatoContextMenu.hidden) return;
    potatoContextMenu.hidden = true;
    notifyHostResize();
    if (restoreFocus) {
      const anchor = state.miniBall ? miniBallBtn : potatoLogoBtn;
      if (anchor) { try { anchor.focus(); } catch (_) {} }
    }
  }

  function syncPotatoContextMenuState() {
    if (!potatoContextMenu) return;
    const isShrunk = Boolean(state.miniBall);
    if (ctxExpandBtn) {
      ctxExpandBtn.disabled = !isShrunk;
      ctxExpandBtn.setAttribute('aria-disabled', String(!isShrunk));
    }
    if (ctxExpandMeta) ctxExpandMeta.textContent = isShrunk ? '单击恢复' : '当前';
    if (ctxShrinkBtn) {
      ctxShrinkBtn.disabled = isShrunk;
      ctxShrinkBtn.setAttribute('aria-disabled', String(isShrunk));
    }
    if (ctxShrinkMeta) ctxShrinkMeta.textContent = isShrunk ? '当前' : '单击收起';
  }

  function openPotatoContextMenu(clientX, clientY) {
    if (!potatoContextMenu) return;
    closeAppleMenu(false);
    closeGlobalEditContextMenu(false);
    syncPotatoContextMenuState();
    potatoContextMenu.hidden = false;
    const mw = Math.max(224, potatoContextMenu.offsetWidth || 228);
    const mh = potatoContextMenu.offsetHeight || 220;

    let left = Math.max(10, Math.min(clientX, window.innerWidth - mw - 10));
    let top = clientY + 6;

    // 放大版主浮窗下：严格锚定在整条主输入行（Logo + 输入框）正下方，彻底避免遮挡输入框任何 1 像素！
    if (!state.miniBall && potatoLogoBtn) {
      const logoRect = potatoLogoBtn.getBoundingClientRect();
      const cmdBar = potatoLogoBtn.closest('.command-bar');
      const inputRect = entryInput ? entryInput.getBoundingClientRect() : logoRect;
      const barBottom = Math.max(logoRect.bottom, inputRect.bottom, cmdBar ? cmdBar.getBoundingClientRect().bottom : logoRect.bottom);
      left = Math.max(10, Math.min(Math.round(logoRect.left), window.innerWidth - mw - 10));
      top = Math.ceil(barBottom) + 6;
    }

    if (isHost && isMainView) {
      const neededH = Math.ceil(top + mh + 22);
      if (neededH > window.innerHeight) {
        ignoreResizeCloseUntil = performance.now() + 380;
        postHost('resize', { width: computeIdealWidth() + HOST_PAD_TOTAL, height: Math.min(830, neededH) });
      }
    } else if (top + mh + 10 > window.innerHeight) {
      // 浏览器小视口底边空间不足时，优先放在输入行正上方，依然 0 遮挡输入框
      const cmdBar = (!state.miniBall && potatoLogoBtn) ? potatoLogoBtn.closest('.command-bar') : null;
      const safeTop = cmdBar ? Math.floor(cmdBar.getBoundingClientRect().top) - mh - 6 : (clientY - mh - 6);
      top = Math.max(10, safeTop);
    }
    potatoContextMenu.style.left = `${Math.round(left)}px`;
    potatoContextMenu.style.top = `${Math.round(top)}px`;
    MK.smoothShow(potatoContextMenu);
    const firstEnabled = potatoContextMenu.querySelector('.ctx-menu-item:not(:disabled)');
    if (firstEnabled) setTimeout(() => { try { firstEnabled.focus(); } catch (_) {} }, 20);
  }

  function shrinkToPurePotato() {
    closeAppleMenu(false);
    closePotatoContextMenu(false);
    if (isHost) { postHost('to-pet'); return; }
    state.miniBall = true;
    miniBallShell.hidden = false;
    mainStage.hidden = true;
  }

  function expandFromPurePotato() {
    closePotatoContextMenu(false);
    state.miniBall = false;
    miniBallShell.hidden = true;
    mainStage.hidden = false;
    setTimeout(() => entryInput && entryInput.focus(), 60);
  }

  if (potatoLogoBtn) {
    potatoLogoBtn.addEventListener('click', () => shrinkToPurePotato());
    potatoLogoBtn.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      openPotatoContextMenu(e.clientX, e.clientY);
    });
  }
  if (miniBallBtn) {
    miniBallBtn.addEventListener('click', () => expandFromPurePotato());
    miniBallBtn.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      openPotatoContextMenu(e.clientX, e.clientY);
    });
  }
  if (potatoContextMenu) {
    potatoContextMenu.addEventListener('click', e => {
      const item = e.target.closest('.ctx-menu-item');
      if (!item || item.disabled) return;
      const act = item.dataset.action || '';
      closePotatoContextMenu(false);
      if (act === 'expand') expandFromPurePotato();
      else if (act === 'shrink') shrinkToPurePotato();
      else if (act === 'voice') { if (state.miniBall) expandFromPurePotato(); toggleRecording(); }
      else if (act === 'history') openHistoryWindow();
      else if (act === 'settings') openSettingsWindow();
    });
    potatoContextMenu.addEventListener('keydown', e => {
      const items = Array.from(potatoContextMenu.querySelectorAll('.ctx-menu-item:not(:disabled)'));
      if (!items.length) return;
      const curIdx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(curIdx + 1 + items.length) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(curIdx - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Tab') { closePotatoContextMenu(true); }
    });
  }
  document.addEventListener('pointerdown', e => {
    if (!potatoContextMenu || potatoContextMenu.hidden) return;
    if (e.target.closest('#potatoContextMenu')) return;
    closePotatoContextMenu(false);
  });
  window.addEventListener('blur', () => { closePotatoContextMenu(false); closeGlobalEditContextMenu(); });

  // ==================== 全局统一苹果毛玻璃编辑/复制右键菜单（含扩高保护、键盘导航与安全剪切） ====================
  let editCtxTarget = null;
  let editCtxSelection = '';
  let editCtxSelRange = null;

  function closeGlobalEditContextMenu(restoreFocus) {
    if (!globalEditContextMenu || globalEditContextMenu.hidden) return;
    const prevTarget = editCtxTarget;
    globalEditContextMenu.hidden = true;
    editCtxTarget = null;
    editCtxSelection = '';
    editCtxSelRange = null;
    if (isMainView) notifyHostResize();
    if (restoreFocus && prevTarget && typeof prevTarget.focus === 'function') {
      try { prevTarget.focus(); } catch (_) {}
    }
  }

  function openGlobalEditContextMenu(clientX, clientY, targetEl, isEditable, selectedText, selRange) {
    if (!globalEditContextMenu) return;
    closeAppleMenu(false);
    closePotatoContextMenu(false);
    editCtxTarget = targetEl;
    editCtxSelection = selectedText || '';
    editCtxSelRange = selRange || null;
    const isPassword = isEditable && targetEl.type === 'password';
    const hasSel = Boolean(editCtxSelection);
    const hasVal = isEditable && Boolean(targetEl.value);

    if (editCtxTitle) editCtxTitle.textContent = isEditable ? '输入编辑' : '文本操作';
    if (editCtxCutBtn) { editCtxCutBtn.hidden = !isEditable; editCtxCutBtn.disabled = !hasSel || isPassword; }
    if (editCtxCopyBtn) { editCtxCopyBtn.hidden = false; editCtxCopyBtn.disabled = !hasSel || isPassword; }
    if (editCtxPasteBtn) { editCtxPasteBtn.hidden = !isEditable; editCtxPasteBtn.disabled = Boolean(targetEl && targetEl.readOnly); }
    if (editCtxClearBtn) { editCtxClearBtn.hidden = !isEditable; editCtxClearBtn.disabled = !hasVal || Boolean(targetEl && targetEl.readOnly); }
    if (editCtxAllBtn) { editCtxAllBtn.hidden = false; editCtxAllBtn.disabled = isEditable ? !hasVal : false; }

    globalEditContextMenu.hidden = false;
    const mw = Math.max(200, globalEditContextMenu.offsetWidth || 210);
    const mh = globalEditContextMenu.offsetHeight || 190;
    const left = Math.max(8, Math.min(clientX, window.innerWidth - mw - 8));
    let top = clientY + 6;
    if (isHost && isMainView) {
      const neededH = Math.ceil(top + mh + 22);
      if (neededH > 830) {
        top = Math.max(24, clientY - mh - 6);
      } else if (neededH > window.innerHeight) {
        ignoreResizeCloseUntil = performance.now() + 380;
        postHost('resize', { width: computeIdealWidth() + HOST_PAD_TOTAL, height: Math.min(830, neededH) });
      }
    } else if (top + mh + 10 > window.innerHeight) {
      top = Math.max(8, clientY - mh - 6);
    }
    globalEditContextMenu.style.left = `${Math.round(left)}px`;
    globalEditContextMenu.style.top = `${Math.round(top)}px`;
    MK.smoothShow(globalEditContextMenu);
    const firstEnabled = globalEditContextMenu.querySelector('.ctx-menu-item:not([hidden]):not(:disabled)');
    if (firstEnabled) setTimeout(() => { try { firstEnabled.focus(); } catch (_) {} }, 20);
  }

  document.addEventListener('contextmenu', e => {
    if (e.target.closest('#potatoLogoBtn') || e.target.closest('#miniBallBtn') || e.target.closest('.sample-chip')) return;
    e.preventDefault();
    closePotatoContextMenu(false);
    closeAppleMenu(false);
    const inputEl = e.target.closest('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea');
    if (inputEl && !inputEl.disabled) {
      let sel = '';
      let range = null;
      try {
        const st = inputEl.selectionStart || 0;
        const ed = inputEl.selectionEnd || 0;
        range = { st, ed };
        if (ed > st) sel = inputEl.value.slice(st, ed);
      } catch (_) {}
      openGlobalEditContextMenu(e.clientX, e.clientY, inputEl, true, sel, range);
      return;
    }
    const pageSel = (window.getSelection ? String(window.getSelection().toString() || '') : '').trim();
    const copyZone = e.target.closest('.result-content, .detail-result-body, .detail-source-body, .origin-text, .danmaku-track, .ref-item');
    if (pageSel || copyZone) {
      openGlobalEditContextMenu(e.clientX, e.clientY, copyZone || e.target, false, pageSel, null);
      return;
    }
    closeGlobalEditContextMenu(false);
  });

  if (globalEditContextMenu) {
    globalEditContextMenu.addEventListener('keydown', e => {
      const items = Array.from(globalEditContextMenu.querySelectorAll('.ctx-menu-item:not([hidden]):not(:disabled)'));
      if (!items.length) return;
      const curIdx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(curIdx + 1 + items.length) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(curIdx - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); closeGlobalEditContextMenu(true); }
    });
    globalEditContextMenu.addEventListener('click', async e => {
      const btn = e.target.closest('.ctx-menu-item');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.editAct || '';
      const target = editCtxTarget;
      const sel = editCtxSelection;
      const range = editCtxSelRange;
      closeGlobalEditContextMenu(false);
      if (!target) return;
      const isEditable = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
      const isPassword = isEditable && target.type === 'password';
      if (act === 'copy') {
        if (sel && !isPassword) await writeClipboardSilent(sel);
      } else if (act === 'cut' && isEditable && !isPassword) {
        const st = range ? range.st : (target.selectionStart || 0);
        const ed = range ? range.ed : (target.selectionEnd || 0);
        if (ed > st && target.value.slice(st, ed) === sel) {
          const copied = await writeClipboardSilent(sel);
          if (!copied) {
            showStatus('无法写入剪贴板，已取消剪切以保护原文。', true);
            return;
          }
          target.focus();
          target.setSelectionRange(st, ed);
          let okExec = false;
          try { okExec = document.execCommand('delete'); } catch (_) {}
          if (!okExec) {
            target.value = target.value.slice(0, st) + target.value.slice(ed);
            target.setSelectionRange(st, st);
            target.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
      } else if (act === 'paste' && isEditable) {
        const st = range ? range.st : (target.selectionStart ?? target.value.length);
        const ed = range ? range.ed : (target.selectionEnd ?? target.value.length);
        try {
          const clip = await navigator.clipboard.readText();
          if (typeof clip === 'string') {
            target.focus();
            target.setSelectionRange(st, ed);
            let okExec = false;
            try { okExec = document.execCommand('insertText', false, clip); } catch (_) {}
            if (!okExec) {
              target.value = target.value.slice(0, st) + clip + target.value.slice(ed);
              const pos = st + clip.length;
              target.setSelectionRange(pos, pos);
              target.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }
        } catch (_) {
          target.focus();
          showStatus('当前环境限制读取剪贴板，请直接按 Ctrl+V 粘贴。', false);
        }
      } else if (act === 'select-all') {
        if (isEditable) {
          target.focus();
          target.select();
        } else {
          try {
            const r = document.createRange();
            r.selectNodeContents(target);
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(r);
          } catch (_) {}
        }
      } else if (act === 'clear' && isEditable) {
        target.focus();
        target.select();
        let okExec = false;
        try { okExec = document.execCommand('delete'); } catch (_) {}
        if (!okExec) {
          target.value = '';
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    });
  }

  document.addEventListener('pointerdown', e => {
    if (!globalEditContextMenu || globalEditContextMenu.hidden) return;
    if (e.target.closest('#globalEditContextMenu')) return;
    closeGlobalEditContextMenu(false);
  });

  if (isHost) {
    window.chrome.webview.addEventListener('message', event => {
      let msg = null;
      try {
        msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch (_) { return; }
      if (!msg || !msg.action) return;
      if (msg.action === 'host-visible') {
        MK.setHostVisible(Boolean(msg.value));
      } else if (msg.action === 'toggle-voice' && isMainView) {
        toggleRecording();
      } else if (msg.action === 'focus-input' && isMainView) {
        entryInput && entryInput.focus();
      } else if (msg.action === 'rerun-source' && isMainView && msg.value) {
        entryInput.value = String(msg.value);
        autoResizeInput();
        submitInput(String(msg.value));
      } else if (msg.action === 'settings-updated') {
        reloadSettingsFromServer(false);
      } else if (msg.action === 'refresh-settings' && isSettingsView) {
        reloadSettingsFromServer(false);
        loadSettingsAnalyticsSummary();
        consumePendingSettingsTab();
      } else if (msg.action === 'open-update-panel' && isSettingsView) {
        switchSettingsTab('update');
        checkForAppUpdates(false);
      } else if ((msg.action === 'refresh-history' || msg.action === 'history-updated')) {
        refreshHistoryAndAnalytics();
      } else if (msg.action === 'hotkey-conflict' && isMainView && msg.value) {
        showStatus(String(msg.value), true);
      }
    });
  }

  function consumePendingSettingsTab() {
    if (!isSettingsView) return;
    try {
      const urlTab = urlParams.get('tab');
      const lsTab = localStorage.getItem('pm_pending_settings_tab');
      const target = lsTab || urlTab || '';
      if (lsTab) localStorage.removeItem('pm_pending_settings_tab');
      if (target) switchSettingsTab(target);
    } catch (_) {}
  }

  window.addEventListener('storage', e => {
    if (e.key === 'pm_settings_sync_ts') reloadSettingsFromServer(false);
    if (e.key === 'pm_history_sync_ts') refreshHistoryAndAnalytics();
    if (e.key === 'pm_pending_settings_tab' && e.newValue && isSettingsView) {
      consumePendingSettingsTab();
    }
  });

  // ==================== 工具函数与结构化富文本高亮 ====================
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeHttpUrl(url) {
    const s = String(url || '').trim();
    return /^https?:\/\//i.test(s) ? s : '#';
  }

  const FRONTEND_CANTONESE_MAP = [
    ['唔係', '不是'], ['唔系', '不是'], ['冇乜', '没什么'], ['點解', '为什么'], ['点解', '为什么'],
    ['咁樣', '这样'], ['咁样', '这样'], ['咗', '了'], ['嘅', '的'], ['佢', '他'], ['喺', '在'],
    ['唔', '不'], ['冇', '没有'], ['咁', '这么'], ['乜', '什么'], ['嗰', '那'], ['啲', '些'],
    ['係', '是'], ['睇', '看'], ['嚟', '来'], ['諗', '想'], ['啱', '对'], ['嘢', '东西'],
    ['噃', ''], ['㗎', ''], ['喎', ''], ['咩', ''], ['喇', '']
  ];
  function filterZhEnOnly(text) {
    let out = String(text || '').replace(/[^\u4e00-\u9fffa-zA-Z0-9\s,\.\!\?;:'"\(\)\-_/\+#@%&*，。！？、；：（）《》“”‘’—…·]/g, '');
    for (const [w, r] of FRONTEND_CANTONESE_MAP) out = out.split(w).join(r);
    return out.replace(/\s{2,}/g, ' ').trim();
  }

  // 13 条土豆姐方法论精炼无重复短名（用于图谱胶囊、Top3 分布条与时间线筛选标签）
  const METHOD_SHORT_NAMES = {
    goalOutcome: '明确目标验收',
    ambition: '挑战 100 倍',
    benchmark: '实测提速基线',
    wishPrevent: '防止故障复发',
    rootCause: '追溯共同根因',
    prove: '真实结果验收',
    sharpen: '区分事实推测',
    restate: '先对齐目的',
    interview: '逐个追问澄清',
    reframe: '把感觉说具体',
    repro: '最短复现步骤',
    subtract: '先保留再删减',
    raw: '回到原始材料'
  };
  function getMethodShortName(id) {
    if (METHOD_SHORT_NAMES[id]) return METHOD_SHORT_NAMES[id];
    const refObj = ReferenceLibrary && ReferenceLibrary.get([id])[0];
    return refObj ? (refObj.name || refObj.idea.split('·')[0].trim()) : String(id || '');
  }

  function formatStructuredPromptHtml(rawText, referenceIDs, options) {
    const isMain = Boolean(options && options.isMain);
    const paragraphs = String(rawText || '').split(/\n{1,2}/).filter(p => p.length > 0);
    const htmlParts = [];
    let leadRawForBlur = '';

    function decorateText(safe) {
      let out = safe;
      const assessPhrases = ['中位耗时', '中位数', '同样的条件', '相同输入和环境', '回归测试', '重复原操作', '同一路径'];
      for (const ph of assessPhrases) {
        if (out.includes(ph)) out = out.replace(ph, `<span class="assess-highlight">${ph}</span>`);
      }
      out = out.replace(/(硬性约束|验收标准|交付结果|边界条件|不得擅自编造|待验证)/g, '<span class="constraint-highlight">$1</span>');
      return out;
    }

    paragraphs.forEach((p, idx) => {
      const trimmed = p.trim();
      const numMatch = trimmed.match(/^(\d{1,2})[\.、\)]\s*([\s\S]+)$/);
      if (numMatch) {
        htmlParts.push(`<p class="result-para"><span class="step-num-badge">${escapeHtml(numMatch[1])}</span>${decorateText(escapeHtml(numMatch[2]))}</p>`);
        return;
      }
      if (idx === 0) {
        const len = Array.from(p).length;
        if (len <= 34) {
          const cls = len <= 23 ? 'result-lead-xl' : 'result-lead-lg';
          leadRawForBlur = p;
          htmlParts.push(`<p class="${cls}"${isMain ? ' id="resultLeadPara"' : ''}>${escapeHtml(p)}</p>`);
          return;
        }
        const stopIdx = p.search(/[。！？]/);
        if (stopIdx > 0 && Array.from(p.slice(0, stopIdx + 1)).length <= 36) {
          const head = escapeHtml(p.slice(0, stopIdx + 1));
          const tail = decorateText(escapeHtml(p.slice(stopIdx + 1)));
          htmlParts.push(`<p class="result-para"><span class="result-lead-inline">${head}</span>${tail}</p>`);
          return;
        }
      }
      htmlParts.push(`<p class="result-para">${decorateText(escapeHtml(p))}</p>`);
    });
    return { html: htmlParts.join(''), leadRawForBlur };
  }

  function autoResizeInput() {
    if (!entryInput) return;
    entryInput.style.height = 'auto';
    entryInput.style.height = Math.min(220, Math.max(36, entryInput.scrollHeight)) + 'px';
    if (museBtn) museBtn.classList.toggle('has-text', Boolean(entryInput.value.trim()));
    notifyHostResize();
  }

  function showGlobalToast(msg, isError) {
    if (!globalToast || !globalToastText) return;
    globalToastText.textContent = String(msg || '');
    globalToast.classList.toggle('error', !!isError);
    globalToast.hidden = false;
    clearTimeout(globalToastTimer);
    globalToastTimer = setTimeout(() => { globalToast.hidden = true; }, isError ? 5000 : 3000);
  }
  if (globalToastClose) globalToastClose.addEventListener('click', () => { if (globalToast) globalToast.hidden = true; });

  function showStatus(msg, isError, actions) {
    // 独立设置窗 / 独立历史窗隐藏了 .main-only，统一转由三视图共享 Toast 呈现，杜绝报错隐身
    if (!isMainView) {
      showGlobalToast(msg, isError);
      return;
    }
    if (!statusBanner) return;
    statusText.textContent = msg;
    statusBanner.classList.toggle('error', !!isError);
    if (statusActions) {
      statusActions.innerHTML = '';
      if (Array.isArray(actions) && actions.length) {
        for (const act of actions) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'status-act-btn' + (act.kind === 'warn' ? ' warn' : '');
          btn.textContent = act.label;
          btn.addEventListener('click', () => { if (typeof act.onClick === 'function') act.onClick(); });
          statusActions.appendChild(btn);
        }
      }
    }
    MK.smoothShow(statusBanner);
    notifyHostResize();
  }

  function hideStatus() {
    if (!statusBanner) return;
    statusBanner.hidden = true;
    statusText.textContent = '';
    if (statusActions) statusActions.innerHTML = '';
    notifyHostResize();
  }

  function getActiveProviderInfo(s) {
    const cfg = s || state.settings;
    const prov = PROVIDER_META[cfg.provider] ? cfg.provider : 'deepseek';
    const meta = PROVIDER_META[prov];
    const keyVal = String(cfg[meta.keyField] || (prov === 'deepseek' ? cfg.apiKey : '') || '').trim();
    const hasKey = Boolean(cfg[meta.hasKeyField] || (keyVal && !keyVal.includes('••••')) || (keyVal.includes('••••')));
    return {
      provider: prov,
      label: meta.label,
      apiKey: keyVal,
      hasKey,
      baseUrl: String(cfg[meta.urlField] || meta.defaultUrl || '').trim(),
      model: String(cfg[meta.modelField] || meta.defaultModel || '').trim()
    };
  }

  function updateActiveModelBanner() {
    if (!activeModelBanner) return;
    const mode = setRewriteMode ? setRewriteMode.value : (state.settings.rewriteMode || 'auto');
    const prov = setProvider ? (setProvider.value || 'deepseek') : (state.settings.provider || 'deepseek');
    const meta = PROVIDER_META[prov] || PROVIDER_META.deepseek;
    const curModel = (setModel && setModel.value.trim()) || state.settings[meta.modelField] || meta.defaultModel || '未指定模型';
    const keyInputVal = setApiKey ? setApiKey.value.trim() : '';
    const hasKey = Boolean(state.settings[meta.hasKeyField] || keyInputVal);

    if (mode === 'offline') {
      if (activeModelDot) activeModelDot.className = 'active-model-dot offline';
      if (activeModelTitle) activeModelTitle.textContent = '当前使用：本机土豆姐离线引擎（0 消耗）';
      if (activeModelSub) activeModelSub.textContent = '毫秒级纯本地规则改写 · 随时可切换上方任意 8 大在线模型';
    } else if (hasKey) {
      if (activeModelDot) activeModelDot.className = 'active-model-dot online';
      if (activeModelTitle) activeModelTitle.textContent = `当前使用：${meta.label} · ${curModel}`;
      if (activeModelSub) activeModelSub.textContent = `${mode === 'online' ? '始终在线模式' : '智能优先模式'} · Key 已就绪，切换服务商自动独立保留配置`;
    } else {
      if (activeModelDot) activeModelDot.className = 'active-model-dot';
      if (activeModelTitle) activeModelTitle.textContent = `待配置密钥：${meta.label} · ${curModel}`;
      if (activeModelSub) activeModelSub.textContent = mode === 'online' ? '尚未填写 API Key，在线改写前请先粘贴 Key 并保存' : '当前未填 Key，改写将自动使用本机土豆姐引擎兜底';
    }
  }

  function shouldUseOnline() {
    const mode = state.settings.rewriteMode || 'auto';
    if (mode === 'offline') return false;
    if (mode === 'online') return true;
    return Boolean(getActiveProviderInfo().hasKey);
  }

  function refreshModeUI() {
    if (!quickModelSelect) return;
    const online = shouldUseOnline();
    const info = getActiveProviderInfo();
    if (!online) quickModelSelect.value = 'offline';
    else {
      const val = `${info.provider}:${info.model}`;
      if (!Array.from(quickModelSelect.options).some(o => o.value === val)) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = `☁ ${info.model}`;
        quickModelSelect.insertBefore(opt, quickModelSelect.lastElementChild);
      }
      quickModelSelect.value = val;
    }
    syncAppleSelectDisplay(quickModelSelect);
    if (pinBtn) pinBtn.classList.toggle('active-btn', Boolean(state.settings.alwaysOnTop));
  }

  // ==================== 快捷模板库（dnd-kit 拖拽 + 自定义新增/右键删除） ====================
  function renderQuickSamples() {
    if (!samplesList) return;
    const items = Array.isArray(state.settings.quickSamples) && state.settings.quickSamples.length
      ? state.settings.quickSamples
      : DEFAULT_SAMPLES;
    samplesList.innerHTML = items.map(it =>
      `<button type="button" class="sample-chip" data-id="${escapeHtml(it.id)}" data-sample="${escapeHtml(it.sample)}" title="单击使用 · 按住拖拽排序 · 右键删除">${escapeHtml(it.label)}</button>`
    ).join('');
  }

  async function saveQuickSamples(nextList) {
    const prevList = Array.isArray(state.settings.quickSamples) ? state.settings.quickSamples.slice() : DEFAULT_SAMPLES.slice();
    state.settings.quickSamples = nextList;
    renderQuickSamples();
    try {
      const resp = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quickSamples: nextList })
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return true;
    } catch (_) {
      state.settings.quickSamples = prevList;
      renderQuickSamples();
      showStatus('快捷模板保存失败，请检查本地后端服务。', true);
      return false;
    }
  }

  let pendingRemoveSampleId = '';
  let pendingRemoveSampleUntil = 0;

  if (samplesList) {
    MK.createAppleSortable(samplesList, {
      itemSelector: '.sample-chip',
      distance: 5,
      onReorder: orderedEls => {
        const nextList = orderedEls.map(el => ({
          id: el.dataset.id || Math.random().toString(36).slice(2, 8),
          label: el.textContent.trim(),
          sample: el.dataset.sample || ''
        }));
        saveQuickSamples(nextList);
      }
    });

    samplesList.addEventListener('contextmenu', async e => {
      const btn = e.target.closest('.sample-chip');
      if (!btn) return;
      e.preventDefault();
      const id = btn.dataset.id || '';
      const label = btn.textContent.trim();
      const now = Date.now();
      if (pendingRemoveSampleId !== id || now > pendingRemoveSampleUntil) {
        pendingRemoveSampleId = id;
        pendingRemoveSampleUntil = now + 4000;
        showStatus(`再次右键点击「${label}」即可确认移除（4 秒内有效）。`, false);
        return;
      }
      pendingRemoveSampleId = '';
      pendingRemoveSampleUntil = 0;
      const cur = Array.isArray(state.settings.quickSamples) ? state.settings.quickSamples : DEFAULT_SAMPLES;
      const next = cur.filter(x => x.id !== id);
      const ok = await saveQuickSamples(next.length ? next : DEFAULT_SAMPLES);
      if (ok) showStatus(`已移除快捷模板「${label}」${next.length ? '' : '（已自动恢复默认 4 项）'}`, false);
    });
  }

  if (addSampleBtn) {
    addSampleBtn.addEventListener('click', () => {
      newSampleLabel.value = '';
      newSampleText.value = entryInput.value.trim();
      MK.smoothShow(addSampleBackdrop);
      setTimeout(() => newSampleLabel.focus(), 40);
    });
  }
  if (addSampleCloseBtn) addSampleCloseBtn.addEventListener('click', () => MK.smoothHide(addSampleBackdrop));
  if (addSampleBackdrop) addSampleBackdrop.addEventListener('click', e => { if (e.target === addSampleBackdrop) MK.smoothHide(addSampleBackdrop); });
  if (resetSamplesBtn) {
    resetSamplesBtn.addEventListener('click', async () => {
      const ok = await saveQuickSamples(DEFAULT_SAMPLES.slice());
      MK.smoothHide(addSampleBackdrop);
      if (ok) showStatus('已恢复默认 4 项快捷模板。', false);
    });
  }
  if (confirmAddSampleBtn) {
    confirmAddSampleBtn.addEventListener('click', async () => {
      const label = newSampleLabel.value.trim().slice(0, 12);
      const sample = newSampleText.value.trim().slice(0, 400);
      if (!label || !sample) { showStatus('请填写短标题与模板内容。', true); return; }
      const cur = Array.isArray(state.settings.quickSamples) ? state.settings.quickSamples.slice() : DEFAULT_SAMPLES.slice();
      if (cur.length >= 12) { showStatus('最多支持保存 12 条快捷模板，请先右键移除不需要的项。', true); return; }
      cur.push({ id: 'u_' + Date.now().toString(36), label, sample });
      const ok = await saveQuickSamples(cur);
      if (ok) {
        MK.smoothHide(addSampleBackdrop);
        showStatus(`已添加快捷模板「${label}」（支持拖拽排序，双击右键可删除）。`, false);
      }
    });
  }

  // ==================== 独立历史数据洞察工作台渲染（零假数据仪表盘 + 双栏阅读） ====================
  function renderAnalyticsDashboard(stats) {
    if (!stats) return;
    if (kpiTotalFlow) kpiTotalFlow.update(stats.total || 0);
    const days = Array.isArray(stats.daily7) ? stats.daily7 : [];
    const todayCnt = days.length ? (days[days.length - 1].count || 0) : 0;
    if (kpiTodayCount) kpiTodayCount.textContent = `今日 ${todayCnt} 条`;

    // 7 日柱状图
    if (kpiSparkBars) {
      const maxC = Math.max(1, ...days.map(d => d.count || 0));
      kpiSparkBars.innerHTML = days.map((d, idx) => {
        const pct = Math.max(10, Math.round(((d.count || 0) / maxC) * 100));
        const isToday = idx === days.length - 1;
        return `<div class="spark-col ${isToday ? 'is-today' : ''}" title="${escapeHtml(d.date)}：${d.count} 条"><div class="spark-bar" style="height:${d.count ? pct : 10}%"></div><span>${escapeHtml(d.label.slice(3))}</span></div>`;
      }).join('');
    }

    // 原话 vs 译文增益条
    if (kpiGainRatio) kpiGainRatio.textContent = `${stats.gainRatio || 0}×`;
    if (kpiSrcChars) kpiSrcChars.textContent = `${stats.avgSourceChars || 0} 字`;
    if (kpiBodyChars) kpiBodyChars.textContent = `${stats.avgBodyChars || 0} 字`;
    const maxAvg = Math.max(1, stats.avgSourceChars || 0, stats.avgBodyChars || 0);
    if (kpiSrcBar) kpiSrcBar.style.width = `${Math.max(10, Math.round(((stats.avgSourceChars || 0) / maxAvg) * 100))}%`;
    if (kpiBodyBar) kpiBodyBar.style.width = `${Math.max(10, Math.round(((stats.avgBodyChars || 0) / maxAvg) * 100))}%`;

    // 高频方法论 Top 3 分布（点击一键按方法筛选）
    if (kpiMethodBars) {
      const top3 = (stats.methods || []).slice(0, 3);
      if (!top3.length) {
        kpiMethodBars.innerHTML = '<div class="kpi-empty-mini">改写后自动统计高频方法论</div>';
      } else {
        const maxM = Math.max(1, top3[0].count || 1);
        kpiMethodBars.innerHTML = top3.map(m => {
          const label = getMethodShortName(m.id);
          const pct = Math.max(12, Math.round((m.count / maxM) * 100));
          const active = state.historyMethodFilter === m.id ? 'active' : '';
          return `<button type="button" class="method-bar-btn ${active}" data-method-id="${escapeHtml(m.id)}" title="点击筛选命中「${escapeHtml(label)}」的记录"><span class="method-bar-name">${escapeHtml(label)}</span><span class="method-bar-track"><i class="method-bar-fill" style="width:${pct}%"></i></span><span class="method-bar-cnt">${m.count}</span></button>`;
        }).join('');
      }
    }

    // Magic UI 圆形进度环
    const pct = Math.max(0, Math.min(100, Number(stats.onlinePct || 0)));
    if (kpiOnlinePctFlow) kpiOnlinePctFlow.update(pct);
    if (kpiRingCircle) {
      const circ = 282.743;
      const dash = ((pct / 100) * circ).toFixed(2);
      kpiRingCircle.style.strokeDasharray = `${dash} ${circ}`;
    }
    if (kpiStarCount) kpiStarCount.textContent = String(stats.starred || 0);
    if (kpiTuneCount) kpiTuneCount.textContent = String(stats.tuning || 0);
    if (kpiNoteCount) kpiNoteCount.textContent = String(stats.noted || 0);
  }

  function dateGroupLabel(tsStr) {
    const day = String(tsStr || '').slice(0, 10);
    const now = new Date();
    const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (day === fmt(now)) return '今天';
    const y = new Date(now.getTime() - 86400000);
    if (day === fmt(y)) return '昨天';
    return day || '更早';
  }

  function renderHistoryWorkspace() {
    if (!historyList) return;
    const kw = (historySearch.value || '').trim().toLowerCase();
    const filtered = state.historyItems.filter(it => {
      if (state.historyFilter === 'starred' && !it.starred) return false;
      if (state.historyFilter === 'tuning' && !it.needsTuning) return false;
      if (state.historyMethodFilter && !(it.referenceIDs || []).includes(state.historyMethodFilter)) return false;
      if (!kw) return true;
      return (it.source || '').toLowerCase().includes(kw)
        || (it.body || '').toLowerCase().includes(kw)
        || (it.note || '').toLowerCase().includes(kw)
        || (it.referenceIDs || []).join(' ').toLowerCase().includes(kw);
    });

    if (methodFilterTag) {
      if (state.historyMethodFilter) {
        methodFilterTag.hidden = false;
        methodFilterTag.textContent = `${getMethodShortName(state.historyMethodFilter)} ×`;
      } else {
        methodFilterTag.hidden = true;
      }
    }

    if (!filtered.length) {
      historyList.innerHTML = '<div class="detail-empty"><p>暂无匹配的历史记录</p></div>';
      state.selectedHistoryId = '';
      renderHistoryDetail(null);
      return;
    }

    if (!filtered.some(x => x.id === state.selectedHistoryId)) {
      state.selectedHistoryId = filtered[0].id;
    }

    let html = '';
    let lastGroup = '';
    for (const it of filtered) {
      const grp = dateGroupLabel(it.timestamp);
      if (grp !== lastGroup) {
        html += `<div class="timeline-group-label">${escapeHtml(grp)}</div>`;
        lastGroup = grp;
      }
      const selected = it.id === state.selectedHistoryId ? 'selected' : '';
      const shortTitle = (it.title || it.source || '未命名记录').replace(/\s+/g, ' ').slice(0, 26);
      const shortSub = (it.source || '').replace(/\s+/g, ' ').slice(0, 42);
      const timeOnly = String(it.timestamp || '').slice(11, 16);
      const modelShort = String(it.model || it.mode || '').split(' (')[0].slice(0, 14);
      html += `
        <button type="button" class="timeline-item ${selected}" data-id="${escapeHtml(it.id)}">
          <div class="timeline-item-title">${escapeHtml(shortTitle)}</div>
          <div class="timeline-item-sub">${escapeHtml(shortSub)}</div>
          <div class="timeline-item-meta">
            <span>${escapeHtml(timeOnly)} · ${escapeHtml(modelShort)}</span>
            <span class="timeline-dots">${it.starred ? '⭐' : ''}${it.needsTuning ? '🔧' : ''}${it.note ? '📝' : ''}</span>
          </div>
        </button>`;
    }
    historyList.innerHTML = html;
    renderHistoryDetail(filtered.find(x => x.id === state.selectedHistoryId) || filtered[0]);
  }

  function renderHistoryDetail(item) {
    if (!historyDetailView || !historyDetailEmpty) return;
    if (!item) {
      historyDetailView.hidden = true;
      historyDetailEmpty.hidden = false;
      return;
    }
    historyDetailEmpty.hidden = true;
    historyDetailView.hidden = false;

    const srcLen = Array.from(String(item.source || '').trim()).length;
    const bodyLen = Array.from(String(item.body || '').trim()).length;
    const ratio = srcLen > 0 ? (bodyLen / srcLen).toFixed(1) : '1.0';
    detailTime.textContent = item.timestamp || '';
    detailModel.textContent = item.model || item.mode || '';
    detailCharDelta.textContent = `原话 ${srcLen} 字 → 译文 ${bodyLen} 字（${ratio}×）`;

    detailStarBtn.classList.toggle('active-btn', Boolean(item.starred));
    detailStarBtn.textContent = item.starred ? '⭐ 已收藏' : '⭐ 收藏';
    detailTuneBtn.classList.toggle('active-btn', Boolean(item.needsTuning));
    detailTuneBtn.textContent = item.needsTuning ? '🔧 待优化中' : '🔧 待优化';

    detailSourceText.textContent = item.source || '';
    const formatted = formatStructuredPromptHtml(item.body || '', item.referenceIDs || []);
    detailResultText.innerHTML = formatted.html;
    detailNoteInput.value = item.note || '';

    const rids = item.referenceIDs || [];
    if (rids.length && ReferenceLibrary) {
      const refs = ReferenceLibrary.get(rids);
      const apps = item.referenceApplications || {};
      detailMethodsList.innerHTML = refs.map(r => {
        const note = apps[r.id] || r.application;
        return `<div class="detail-method-item"><strong>📘 ${escapeHtml(r.idea)} <code>${escapeHtml(r.id)}</code></strong><div>${escapeHtml(note)}</div></div>`;
      }).join('');
      detailMethodsCard.hidden = false;
    } else {
      detailMethodsCard.hidden = true;
    }
  }

  async function refreshHistoryAndAnalytics() {
    try {
      const [histResp, statsResp] = await Promise.all([
        fetch('/api/history').then(r => r.json()).catch(() => ({ items: [] })),
        fetch('/api/analytics').then(r => r.json()).catch(() => null)
      ]);
      state.historyItems = histResp.items || [];
      updateHistoryBadge();
      if (statsResp) renderAnalyticsDashboard(statsResp);
      if (isHistoryView || (historyModalWrap && !historyModalWrap.hidden)) {
        renderHistoryWorkspace();
      }
    } catch (_) {}
  }

  function openHistoryWindow() {
    closeAppleMenu(false);
    if (isHost && isMainView) {
      postHost('open-history-window');
      return;
    }
    ensureHistoryFx();
    MK.smoothShow(historyModalWrap);
    refreshHistoryAndAnalytics();
  }

  function closeHistoryWindow() {
    flushPendingNoteSave();
    closeAppleMenu(false);
    if (isHost && isHistoryView) {
      postHost('close-history-window');
      return;
    }
    MK.smoothHide(historyModalWrap);
  }

  // ==================== 初始化、偏好设置状态卡、试音仪与数据诊断 ====================
  function updateProviderStatusCards() {
    const s = state.settings;
    const active = setProvider ? setProvider.value : (s.provider || 'deepseek');
    for (const pid of PROVIDER_IDS) {
      const meta = PROVIDER_META[pid];
      const val = String(s[meta.keyField] || '').trim();
      const ready = Boolean(s[meta.hasKeyField] || (val && !val.includes('••••')));
      const dot = document.getElementById(meta.dotId);
      const sub = document.getElementById(meta.subId);
      if (dot) dot.classList.toggle('ready', ready);
      if (sub) {
        const mName = String(s[meta.modelField] || meta.defaultModel || '自定义').slice(0, 18);
        sub.textContent = ready ? `已加密 · ${mName}` : '未配置 Key';
      }
    }
    if (providerStatusGrid) {
      providerStatusGrid.querySelectorAll('.prov-stat-card').forEach(c => c.classList.toggle('active', c.dataset.prov === active));
    }
    updateActiveModelBanner();
  }

  async function loadSettingsAnalyticsSummary() {
    if (!settingsDataSummary) return;
    try {
      const stats = await fetch('/api/analytics').then(r => r.json());
      const kb = Math.max(1, Math.round((stats.storageBytes || 0) / 1024));
      settingsDataSummary.textContent = `已留存 ${stats.total || 0} 条原话与译文对照（收藏 ${stats.starred || 0} 条），本地占用约 ${kb} KB`;
    } catch (_) {}
  }

  async function fetchJsonWithRetry(url, retries) {
    const maxTry = Math.max(1, retries || 1);
    for (let i = 0; i < maxTry; i++) {
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const data = await resp.json();
          if (data && typeof data === 'object') return { ok: true, data };
        }
      } catch (_) {}
      if (i < maxTry - 1) await new Promise(r => setTimeout(r, 260 * (i + 1)));
    }
    return { ok: false, data: null };
  }

  async function reloadSettingsFromServer(syncToHost) {
    try {
      const [statusRes, settingsRes, devRes] = await Promise.all([
        fetchJsonWithRetry('/api/status', 3),
        fetchJsonWithRetry('/api/settings', 3),
        fetchJsonWithRetry('/api/audio/devices', 2)
      ]);
      // 严防冷启动接口暂未就绪时把默认 potato 同步覆盖掉宿主已从磁盘加载的真实形象/皮肤
      if (settingsRes.ok && settingsRes.data && Object.keys(settingsRes.data).length > 0) {
        Object.assign(state.settings, settingsRes.data);
      }
      if (statusRes.ok && statusRes.data) {
        if (statusRes.data.presets) state.presets = statusRes.data.presets;
        state.asrAvailable = Boolean(statusRes.data.asrAvailable);
        state.asrModelName = statusRes.data.asrModelName || '';
        const ver = statusRes.data.version || '6.1.0';
        state.appVersion = ver;
        if (appVersionBadge) appVersionBadge.textContent = `土豆姐版 · v${ver}`;
        if (updVersionTag) updVersionTag.textContent = `v${ver}`;
      }

      MK.setUserReduceMotion(Boolean(state.settings.reduceMotion));
      applyAppearanceSettings(state.settings);
      populateSettingsUI((devRes.ok && devRes.data && devRes.data.devices) ? devRes.data.devices : []);
      refreshModeUI();
      renderQuickSamples();
      if (syncToHost && isMainView && settingsRes.ok && settingsRes.data) {
        postHost('sync-settings', state.settings);
      }
    } catch (_) {}
  }

  async function bootstrap() {
    await reloadSettingsFromServer(true);
    if (isHistoryView) {
      await refreshHistoryAndAnalytics();
      return;
    }
    if (isSettingsView) {
      loadSettingsAnalyticsSummary();
      loadGlossaryFromServer();
      syncUpdateStatusFromServer();
      consumePendingSettingsTab();
      return;
    }
    await refreshHistoryAndAnalytics();
    connectAsrStream();
    notifyHostResize();
    // 启动 8 秒后静默后台检测一次 GitHub 新版本（不阻塞启动、不弹窗打扰）
    setTimeout(() => { checkForAppUpdates(true); }, 8000);
  }

  // ==================== 常用术语记忆库管理与试词沙盒 ====================
  const GLOSSARY_METHOD_LABELS = {
    alias: '别名命中',
    canonical: '规范大小写',
    'phonetic+context': '发音+上下文',
    'phonetic+fuzzy': '发音+编辑距离',
    'pinyin+context': '拼音+上下文',
    pinyin: '拼音模糊'
  };

  async function loadGlossaryFromServer() {
    try {
      const resp = await fetch('/api/glossary');
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && typeof data === 'object') {
        state.glossary = {
          enabled: data.enabled !== false,
          autoInjectHotwords: data.autoInjectHotwords !== false,
          fuzzyThreshold: Number(data.fuzzyThreshold || 0.78),
          contextBoost: Number(data.contextBoost || 0.18),
          entries: Array.isArray(data.entries) ? data.entries : []
        };
        renderGlossaryPanel();
      }
    } catch (_) {}
  }

  async function persistGlossaryPatch(patch, hintMsg) {
    try {
      const resp = await fetch('/api/glossary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        if (settingsSaveMsg) settingsSaveMsg.textContent = (data && data.message) || '术语库保存失败';
        return false;
      }
      if (data.glossary) {
        state.glossary = data.glossary;
        renderGlossaryPanel();
      }
      if (hintMsg && settingsSaveMsg) {
        settingsSaveMsg.textContent = hintMsg;
        setTimeout(() => { if (settingsSaveMsg.textContent === hintMsg) settingsSaveMsg.textContent = ''; }, 2400);
      }
      return true;
    } catch (_) {
      if (settingsSaveMsg) settingsSaveMsg.textContent = '术语库保存失败，请确认本地后端在线';
      return false;
    }
  }

  function renderGlossaryPanel() {
    if (!glossaryList) return;
    if (setGlossaryEnabled) setGlossaryEnabled.checked = Boolean(state.glossary.enabled);
    if (setGlossaryHotwords) setGlossaryHotwords.checked = Boolean(state.glossary.autoInjectHotwords);
    MK.syncAppleSwitches(settingsShell);

    const list = Array.isArray(state.glossary.entries) ? state.glossary.entries : [];
    const activeCnt = list.filter(x => x.enabled).length;
    const memCnt = list.filter(x => x.origin === 'user' || x.userModified).length;
    if (glossaryCountLabel) glossaryCountLabel.textContent = `已启用 ${activeCnt} / ${list.length} 条（个人记忆库 ${memCnt} 条优先）`;

    const kwEl = document.getElementById('glossarySearchInput');
    const catEl = document.getElementById('glossaryCatFilter');
    const kw = kwEl && kwEl.value ? kwEl.value.trim().toLowerCase() : '';
    const cat = catEl ? (catEl.value || 'all') : 'all';

    // 个人记忆库排在最前面，再按命中次数排序
    const filtered = list.filter(it => {
      const isMem = (it.origin === 'user' || Boolean(it.userModified));
      if (cat === 'memory' && !isMem) return false;
      if (cat !== 'all' && cat !== 'memory' && (it.category || 'dev') !== cat) return false;
      if (!kw) return true;
      const hay = `${it.canonical || ''} ${(it.aliases || []).join(' ')} ${(it.contextWords || []).join(' ')} ${(it.blacklist || []).join(' ')}`.toLowerCase();
      return hay.includes(kw);
    }).sort((a, b) => {
      const am = (a.origin === 'user' || a.userModified) ? 0 : 1;
      const bm = (b.origin === 'user' || b.userModified) ? 0 : 1;
      if (am !== bm) return am - bm;
      return (Number(b.hitCount || 0) - Number(a.hitCount || 0));
    });

    if (!filtered.length) {
      glossaryList.innerHTML = '<div class="kpi-empty-mini">暂无匹配词条，可调整筛选条件或点击「+ 新增记忆」添加</div>';
      return;
    }
    const visible = filtered.slice(0, 80);
    const tailTip = filtered.length > 80 ? `<div class="kpi-empty-mini">当前仅展示前 80 / ${filtered.length} 条，请输入关键词快速精准筛选</div>` : '';
    glossaryList.innerHTML = visible.map(it => {
      const isMem = (it.origin === 'user' || Boolean(it.userModified));
      const aliases = (it.aliases || []).slice(0, 4).join(' / ') || '无显式别名（走发音+上下文）';
      const ctx = (it.contextWords || []).slice(0, 4).join(' · ');
      const bl = (it.blacklist || []).slice(0, 3).join(', ');
      const metaParts = [`别名：${aliases}`];
      if (ctx) metaParts.push(`上下文：${ctx}`);
      if (bl) metaParts.push(`黑名单：${bl}`);
      const tierBadge = isMem ? '<span class="tier-badge-mem">★ 记忆库优先</span>' : '<span class="tier-badge-com">常用词</span>';
      return `
        <div class="glossary-item ${it.enabled ? '' : 'disabled'}" data-id="${escapeHtml(it.id)}">
          <div class="glossary-item-main">
            <div class="glossary-item-top">
              <span class="glossary-canonical">${escapeHtml(it.canonical)}</span>
              ${tierBadge}
              ${it.hitCount ? `<span class="glossary-hit-badge">命中 ${Number(it.hitCount)} 次</span>` : ''}
            </div>
            <div class="glossary-item-meta" title="${escapeHtml(metaParts.join(' ｜ '))}">${escapeHtml(metaParts.join(' ｜ '))}</div>
          </div>
          <div class="glossary-item-ops">
            <button type="button" class="dock-btn js-gl-toggle">${it.enabled ? '停用' : '启用'}</button>
            <button type="button" class="dock-btn js-gl-edit">编辑</button>
            <button type="button" class="dock-btn danger-btn js-gl-del">删</button>
          </div>
        </div>`;
    }).join('') + tailTip;
  }

  function openGlossaryEditor(entry) {
    if (!glossaryEditor) return;
    glEditId.value = entry ? entry.id : '';
    glEditCanonical.value = entry ? entry.canonical : '';
    glEditAliases.value = entry ? (entry.aliases || []).join(', ') : '';
    glEditContext.value = entry ? (entry.contextWords || []).join(', ') : '';
    glEditBlacklist.value = entry ? (entry.blacklist || []).join(', ') : '';
    glossaryEditor.hidden = false;
    setTimeout(() => glEditCanonical.focus(), 30);
  }

  async function runGlossarySandboxTest() {
    if (!glossaryTestInput || !glossaryTestResult) return;
    const text = glossaryTestInput.value.trim();
    if (!text) return;
    try {
      const resp = await fetch('/api/glossary/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        glossaryTestResult.innerHTML = `<div class="api-test-msg err">试词失败：${escapeHtml((data && data.message) || ('HTTP ' + resp.status))}</div>`;
        glossaryTestResult.hidden = false;
        return;
      }
      const corrs = Array.isArray(data.corrections) ? data.corrections : [];
      if (!corrs.length) {
        glossaryTestResult.innerHTML = `<div>未触发替换（原文保持）：<strong>${escapeHtml(data.text || text)}</strong></div>`;
      } else {
        const pills = corrs.map(c => {
          const mLabel = GLOSSARY_METHOD_LABELS[c.method] || c.method;
          const pct = Math.round(Number(c.score || 1) * 100);
          const ctxInfo = (c.contextHits && c.contextHits.length) ? ` · 上下文:${c.contextHits.join('/')}` : '';
          return `<span class="glossary-hit-pill">${escapeHtml(c.from)} → ${escapeHtml(c.to)}（${escapeHtml(mLabel)} ${pct}%${escapeHtml(ctxInfo)}）</span>`;
        }).join('');
        glossaryTestResult.innerHTML = `<div>纠正后：<strong>${escapeHtml(data.text)}</strong></div><div class="glossary-hit-pills">${pills}</div>`;
      }
      glossaryTestResult.hidden = false;
    } catch (_) {
      glossaryTestResult.innerHTML = '<div class="api-test-msg err">试词请求失败，请确认本地后端在线。</div>';
      glossaryTestResult.hidden = false;
    }
  }

  let activeEditingProvider = 'deepseek';

  function renderProviderFields(prov, customModels) {
    const s = state.settings;
    const pid = PROVIDER_META[prov] ? prov : 'deepseek';
    const meta = PROVIDER_META[pid];
    apiKeyLabel.textContent = meta.keyLabel;
    if (getGeminiKeyLink) getGeminiKeyLink.hidden = pid !== 'gemini';
    if (getOpenAIKeyLink) getOpenAIKeyLink.hidden = pid !== 'openai';
    if (thinkingRow) thinkingRow.hidden = pid !== 'deepseek';

    const currentKey = String(s[meta.keyField] || (pid === 'deepseek' ? s.apiKey : '') || '');
    const currentUrl = String(s[meta.urlField] || meta.defaultUrl || '');
    const currentModel = String(s[meta.modelField] || meta.defaultModel || '');

    setApiKey.value = currentKey;
    setApiBaseUrl.value = currentUrl;
    setModel.value = currentModel;
    setDeepseekThinking.checked = Boolean(s.deepseekThinking);

    // 所有 8 个服务商（含自定义接口）均拥有独立的具体模型选择框
    let list = Array.isArray(customModels) ? customModels : (state.presets[pid] || []);
    if (pid === 'custom' && !list.length && Array.isArray(s.customModelsCache) && s.customModelsCache.length) {
      list = s.customModelsCache;
    }
    setModelSelect.innerHTML = '';
    if (!list.length) {
      const opt = document.createElement('option');
      opt.value = currentModel;
      opt.textContent = currentModel ? `自定义模型：${currentModel}` : '（点击右侧「拉取」获取模型列表，或在下方手填）';
      setModelSelect.appendChild(opt);
    } else {
      let matched = false;
      for (const item of list) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = item.label || item.id;
        if (item.id === currentModel) matched = true;
        setModelSelect.appendChild(opt);
      }
      if (currentModel && !matched) {
        const opt = document.createElement('option');
        opt.value = currentModel;
        opt.textContent = `当前指定：${currentModel}`;
        setModelSelect.insertBefore(opt, setModelSelect.firstChild);
      }
      const chosenModel = currentModel || list[0].id;
      setModelSelect.value = chosenModel;
      if (!currentModel && chosenModel) {
        setModel.value = chosenModel;
        state.settings[meta.modelField] = chosenModel;
      }
    }
    // 切换服务商时自动收敛密钥明文显示态，防肩窥泄露
    if (setApiKey && setApiKey.type === 'text') {
      setApiKey.type = 'password';
      if (toggleKeyVisBtn) toggleKeyVisBtn.textContent = '显示';
    }
    syncAppleSelectDisplay(setModelSelect);
    updateProviderStatusCards();
    MK.syncAppleSwitches(settingsShell);
    if (window.V7Hub && window.V7Hub.onProviderChanged) window.V7Hub.onProviderChanged(pid);
  }

  function stashCurrentProviderDraft(prevProv) {
    const pid = PROVIDER_META[prevProv] ? prevProv : 'deepseek';
    const meta = PROVIDER_META[pid];
    state.settings[meta.keyField] = setApiKey.value.trim();
    state.settings[meta.urlField] = setApiBaseUrl.value.trim();
    state.settings[meta.modelField] = setModel.value.trim();
    if (pid === 'deepseek') state.settings.deepseekThinking = setDeepseekThinking.checked;
  }

  function populateSettingsUI(devices) {
    const s = state.settings;
    setRewriteMode.value = s.rewriteMode || 'auto';
    setProvider.value = PROVIDER_META[s.provider] ? s.provider : 'deepseek';
    activeEditingProvider = setProvider.value;
    renderProviderFields(setProvider.value);

    if (setWindowWidth) setWindowWidth.value = s.windowWidthPreset || 'standard';
    if (setFontSize) setFontSize.value = s.fontSizePreset || 'standard';
    if (setFontFamily) setFontFamily.value = s.fontFamilyPreset || 'apple';
    if (setOriginDisplayMode) setOriginDisplayMode.value = s.originDisplayMode || 'full';
    applyAppearanceSettings(s);

    setAsrEngine.value = s.asrEngine || 'whisper';
    setRealtimeDanmaku.checked = Boolean(s.realtimeDanmaku);
    setAutoTranslateVoice.checked = Boolean(s.autoTranslateAfterVoice);
    setAutoCopy.checked = Boolean(s.autoCopy);
    setAlwaysOnTop.checked = Boolean(s.alwaysOnTop);
    setAutoPetOnBlur.checked = Boolean(s.autoPetOnBlur);
    setLaunchAtStartup.checked = Boolean(s.launchAtStartup);
    setGameMode.checked = Boolean(s.gameMode);
    setReduceMotion.checked = Boolean(s.reduceMotion);
    if (setLowMemoryMode) setLowMemoryMode.checked = s.lowMemoryMode !== false;
    setHotkeyToggle.value = s.hotkeyToggle || 'Alt+Space';
    setHotkeyVoice.value = s.hotkeyVoice || 'Alt+V';

    if (state.asrAvailable) {
      asrModelStatusLine.textContent = `✅ ${state.asrModelName}（已开启抗漂移自适应门限 · 严控仅中英文）`;
    } else {
      asrModelStatusLine.textContent = `⚠ 本地语音未就绪（${state.asrModelName || '加载中'}），将自动回退浏览器语音。`;
    }

    setMicDevice.innerHTML = '<option value="-1">自动优选实体麦克风（避开虚拟麦）</option>';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = String(d.index);
      const tag = d.isVirtual ? ' [虚拟麦]' : (d.isDefault ? ' [系统默认]' : '');
      opt.textContent = `${d.name}${tag}`;
      setMicDevice.appendChild(opt);
    }
    setMicDevice.value = String(s.micDeviceIndex ?? -1);
    syncAllAppleSelects();
    updateProviderStatusCards();
    MK.syncAppleSwitches(settingsShell);
  }

  async function saveCurrentSettings() {
    const prov = PROVIDER_META[setProvider.value] ? setProvider.value : 'deepseek';
    stashCurrentProviderDraft(prov);
    MK.setButtonState(saveSettingsBtn, 'loading');
    saveSettingsText.textContent = '正在同步…';

    const patch = {
      provider: prov, rewriteMode: setRewriteMode.value,
      deepseekThinking: Boolean(state.settings.deepseekThinking),
      customModelsCache: Array.isArray(state.settings.customModelsCache) ? state.settings.customModelsCache : [],
      skin: state.settings.skin || 'midnight',
      avatar: state.settings.avatar || 'potato',
      windowWidthPreset: setWindowWidth ? setWindowWidth.value : (state.settings.windowWidthPreset || 'standard'),
      fontSizePreset: setFontSize ? setFontSize.value : (state.settings.fontSizePreset || 'standard'),
      fontFamilyPreset: setFontFamily ? setFontFamily.value : (state.settings.fontFamilyPreset || 'apple'),
      originDisplayMode: setOriginDisplayMode ? setOriginDisplayMode.value : (state.settings.originDisplayMode || 'full'),
      lowMemoryMode: setLowMemoryMode ? setLowMemoryMode.checked : true,
      asrEngine: setAsrEngine.value,
      micDeviceIndex: Number(setMicDevice.value),
      realtimeDanmaku: setRealtimeDanmaku.checked,
      autoTranslateAfterVoice: setAutoTranslateVoice.checked,
      autoCopy: setAutoCopy.checked,
      alwaysOnTop: setAlwaysOnTop.checked,
      autoPetOnBlur: setAutoPetOnBlur.checked,
      launchAtStartup: setLaunchAtStartup.checked,
      gameMode: setGameMode.checked,
      reduceMotion: setReduceMotion.checked,
      hotkeyToggle: setHotkeyToggle.value,
      hotkeyVoice: setHotkeyVoice.value
    };
    for (const pid of PROVIDER_IDS) {
      const m = PROVIDER_META[pid];
      patch[m.keyField] = state.settings[m.keyField] || '';
      patch[m.urlField] = state.settings[m.urlField] || m.defaultUrl;
      patch[m.modelField] = state.settings[m.modelField] || m.defaultModel;
    }

    try {
      const resp = await fetch('/api/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
      });
      const saved = await resp.json();
      if (!resp.ok) throw new Error((saved && saved.message) || '保存失败');
      Object.assign(state.settings, saved);
      MK.setUserReduceMotion(Boolean(state.settings.reduceMotion));
      applyAppearanceSettings(state.settings);
      refreshModeUI();
      updateProviderStatusCards();
      postHost('settings-saved', state.settings);
      if (!isHost) { try { localStorage.setItem('pm_settings_sync_ts', String(Date.now())); } catch (_) {} }

      MK.setButtonState(saveSettingsBtn, 'done');
      saveSettingsText.textContent = '已保存同步';
      settingsSaveMsg.style.color = '';
      settingsSaveMsg.textContent = '所有更改已即时同步至主浮窗';
      setTimeout(() => {
        MK.setButtonState(saveSettingsBtn, 'idle');
        saveSettingsText.textContent = '保存并同步';
        settingsSaveMsg.textContent = '';
      }, 2000);
    } catch (err) {
      const msg = (err && err.message) ? err.message : '保存失败，请确认本地后端在线';
      MK.setButtonState(saveSettingsBtn, 'idle');
      saveSettingsText.textContent = '保存并同步';
      settingsSaveMsg.style.color = '#ff6b6b';
      settingsSaveMsg.textContent = '⚠ ' + msg;
      if (apiTestMsg) {
        apiTestMsg.textContent = '⚠ ' + msg;
        apiTestMsg.className = 'api-test-msg err';
      }
    }
  }

  let appearanceSaveChain = Promise.resolve();

  function saveAppearancePatch(patch, hint) {
    Object.assign(state.settings, patch);
    applyAppearanceSettings(state.settings);
    appearanceSaveChain = appearanceSaveChain.then(async () => {
      try {
        const resp = await fetch('/api/settings', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
        });
        const saved = await resp.json().catch(() => null);
        if (resp.ok && saved) {
          Object.assign(state.settings, saved);
          applyAppearanceSettings(state.settings);
          postHost(isMainView ? 'main-settings-changed' : 'settings-saved', state.settings);
          if (!isHost) { try { localStorage.setItem('pm_settings_sync_ts', String(Date.now())); } catch (_) {} }
          if (hint && settingsSaveMsg) {
            settingsSaveMsg.textContent = hint;
            setTimeout(() => { if (settingsSaveMsg.textContent === hint) settingsSaveMsg.textContent = ''; }, 2200);
          }
        }
      } catch (_) {}
    });
    return appearanceSaveChain;
  }

  function openSettingsWindow(initialTab) {
    closeAppleMenu(false);
    if (isHost && isMainView) {
      if (initialTab === 'update') {
        postHost('open-update-check');
      } else {
        if (initialTab) {
          try { localStorage.setItem('pm_pending_settings_tab', String(initialTab)); } catch (_) {}
        }
        postHost('open-settings-window');
      }
      return;
    }
    apiTestMsg.textContent = '';
    settingsSaveMsg.textContent = '';
    ensureSettingsFx();
    reloadSettingsFromServer(false);
    loadSettingsAnalyticsSummary();
    loadGlossaryFromServer();
    syncUpdateStatusFromServer();
    if (initialTab) switchSettingsTab(initialTab);
    MK.smoothShow(settingsModalWrap);
  }

  function closeSettingsWindow() {
    closeAppleMenu(false);
    if (setApiKey && setApiKey.type === 'text') {
      setApiKey.type = 'password';
      if (toggleKeyVisBtn) toggleKeyVisBtn.textContent = '显示';
    }
    if (isHost && isSettingsView) { postHost('close-settings-window'); return; }
    MK.smoothHide(settingsModalWrap);
  }

  function switchSettingsTab(target) {
    if (!settingsTabs || !target) return;
    closeAppleMenu(false);
    settingsTabs.querySelectorAll('.sidebar-item').forEach(b => {
      const active = b.dataset.tab === target;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (PANE_META[target]) {
      settingsPaneTitle.textContent = PANE_META[target].title;
      settingsPaneDesc.textContent = PANE_META[target].desc;
    }
    document.querySelectorAll('.settings-pane').forEach(pane => {
      if (pane.dataset.pane === target) MK.smoothShow(pane);
      else pane.hidden = true;
    });
    if (target === 'voice') loadGlossaryFromServer();
    if (target === 'snippets' && window.V7Hub && window.V7Hub.onOpenSnippetsTab) window.V7Hub.onOpenSnippetsTab();
    if (target === 'window') loadSettingsAnalyticsSummary();
    if (target === 'update') syncUpdateStatusFromServer();
  }

  if (settingsTabs) {
    settingsTabs.addEventListener('click', e => {
      const btn = e.target.closest('.sidebar-item');
      if (!btn || !btn.dataset.tab) return;
      switchSettingsTab(btn.dataset.tab);
    });
  }

  // ==================== 一键检测更新与自动更新状态机 ====================
  function fmtMB(bytes) {
    const n = Number(bytes || 0);
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function applyUpdateStateUI(d) {
    if (!d || typeof d !== 'object') return;
    const st = d.state || 'idle';
    const curVer = d.currentVersion || state.appVersion || '6.1.0';
    const latestVer = d.latestVersion || curVer;
    const hasUpdate = Boolean(d.hasUpdate);

    // 主窗右上角轻量胶囊 & 设置侧边栏红点
    if (mainUpdatePill) {
      const showPill = hasUpdate && (st === 'available' || st === 'downloading' || st === 'verifying' || st === 'ready');
      mainUpdatePill.hidden = !showPill;
      if (mainUpdatePillText) {
        mainUpdatePillText.textContent = st === 'ready' ? `重启更新 v${latestVer}` : (st === 'downloading' ? `更新 ${Math.round(Number(d.percent || 0))}%` : `新版 v${latestVer}`);
      }
    }
    if (tabUpdateDot) tabUpdateDot.hidden = !(hasUpdate && st !== 'up-to-date');
    if (updVersionTag) updVersionTag.textContent = hasUpdate ? `v${curVer} → v${latestVer}` : `v${curVer}`;
    if (updManualLink && d.releaseUrl) updManualLink.href = safeHttpUrl(d.releaseUrl);

    if (updStatusTitle) {
      if (st === 'checking') updStatusTitle.textContent = '正在检测 GitHub 最新版本…';
      else if (st === 'up-to-date') updStatusTitle.textContent = `已是最新版本（v${curVer}）`;
      else if (st === 'available') updStatusTitle.textContent = `发现新版本 v${latestVer}（当前 v${curVer}）`;
      else if (st === 'downloading') updStatusTitle.textContent = `正在下载 v${latestVer}…`;
      else if (st === 'verifying') updStatusTitle.textContent = `正在执行 SHA-256 完整性校验…`;
      else if (st === 'ready') updStatusTitle.textContent = `v${latestVer} 已就绪，可立即安装并重启`;
      else if (st === 'installing') updStatusTitle.textContent = `正在交接更新程序并自动升级…`;
      else if (st === 'cancelled') updStatusTitle.textContent = `已暂停下载 v${latestVer}（支持断点续传）`;
      else if (st === 'error') updStatusTitle.textContent = `当前版本：v${curVer}`;
      else updStatusTitle.textContent = `当前版本：v${curVer}`;
    }
    if (updStatusSub && d.message) updStatusSub.textContent = d.message;

    const showProg = (st === 'downloading' || st === 'verifying' || st === 'ready' || (st === 'cancelled' && Number(d.downloadedBytes || 0) > 0));
    if (updProgressWrap) updProgressWrap.hidden = !showProg;
    if (showProg) {
      const pct = Math.max(0, Math.min(100, Number(d.percent || 0)));
      if (updProgressFill) updProgressFill.style.width = `${pct.toFixed(1)}%`;
      if (updProgressPct) updProgressPct.textContent = `${pct.toFixed(1)}%`;
      if (updProgressText) {
        updProgressText.textContent = st === 'verifying' ? '正在校验 SHA-256 与文件头…' : (st === 'ready' ? '校验通过 · 等待安装' : (st === 'cancelled' ? '已暂停（保留断点）' : '正在安全流式下载…'));
      }
      if (updProgressDetail) {
        const spd = Number(d.speedBps || 0);
        const spdTxt = spd > 0 ? ` · ${fmtMB(spd)}/s` : '';
        const etaTxt = Number(d.etaSec || 0) > 0 ? ` · 预计剩余 ${d.etaSec}s` : '';
        updProgressDetail.textContent = `${fmtMB(d.downloadedBytes)} / ${fmtMB(d.totalBytes)}${spdTxt}${etaTxt}`;
      }
    }

    if (updCheckBtn) {
      const checking = (st === 'checking');
      updCheckBtn.disabled = checking || st === 'downloading' || st === 'verifying' || st === 'installing';
      MK.setButtonState(updCheckBtn, checking ? 'loading' : 'idle');
      if (updCheckBtnText) updCheckBtnText.textContent = checking ? '检测中…' : '检测更新';
    }
    if (updDownloadBtn) {
      updDownloadBtn.hidden = !(hasUpdate && (st === 'available' || st === 'cancelled' || st === 'error'));
      const lbl = updDownloadBtn.querySelector('.btn-inner span');
      if (lbl) lbl.textContent = st === 'cancelled' ? '▶ 继续断点下载' : `⬇ 一键下载 v${latestVer}`;
    }
    if (updCancelBtn) updCancelBtn.hidden = !(st === 'downloading' || st === 'verifying');
    if (updInstallBtn) {
      updInstallBtn.hidden = (st !== 'ready');
      updInstallBtn.disabled = (st !== 'ready');
    }

    if (updNotesCard && updReleaseNotes) {
      const notes = String(d.releaseNotes || '').trim();
      updNotesCard.hidden = !notes;
      if (notes) updReleaseNotes.textContent = notes;
    }
    if (updShaBadge) updShaBadge.hidden = !d.sha256Verified;
    if (updMsgLine) {
      if (d.error) { updMsgLine.textContent = d.error; updMsgLine.className = 'api-test-msg err'; }
      else if (st === 'ready') { updMsgLine.textContent = '✓ SHA-256 完整校验通过，覆盖升级将 100% 保留您的密钥、历史记录与术语库。'; updMsgLine.className = 'api-test-msg ok'; }
      else if (st === 'up-to-date') { updMsgLine.textContent = `✓ 当前已是最新正式版 v${curVer}。`; updMsgLine.className = 'api-test-msg ok'; }
      else { updMsgLine.textContent = ''; updMsgLine.className = 'api-test-msg'; }
    }

    if (st === 'downloading' || st === 'verifying') {
      if (!updatePollTimer) updatePollTimer = setInterval(syncUpdateStatusFromServer, 600);
    } else if (updatePollTimer) {
      clearInterval(updatePollTimer);
      updatePollTimer = 0;
    }
  }

  async function syncUpdateStatusFromServer() {
    try {
      const resp = await fetch('/api/update/status');
      if (!resp.ok) return;
      const d = await resp.json();
      applyUpdateStateUI(d);
    } catch (_) {}
  }

  async function checkForAppUpdates(silent) {
    if (!silent) applyUpdateStateUI({ state: 'checking', currentVersion: state.appVersion || '6.1.0', message: '正在连接 GitHub 官方发布源检测最新版本…' });
    try {
      const resp = await fetch('/api/update/check');
      const d = await resp.json().catch(() => ({}));
      if (silent && (!resp.ok || d.state === 'error')) return;
      applyUpdateStateUI(d);
    } catch (_) {
      if (!silent) applyUpdateStateUI({ state: 'error', currentVersion: state.appVersion || '6.1.0', error: '无法连接本地后端检测更新，请稍后重试。' });
    }
  }

  async function startAppUpdateDownload() {
    try {
      const resp = await fetch('/api/update/download', { method: 'POST' });
      const d = await resp.json().catch(() => ({}));
      applyUpdateStateUI(d);
      if (resp.ok && d.ok !== false && !updatePollTimer) {
        updatePollTimer = setInterval(syncUpdateStatusFromServer, 600);
      }
    } catch (_) {
      showStatus('启动下载更新失败，请检查本地后台服务。', true);
    }
  }

  async function cancelAppUpdateDownload() {
    try {
      const resp = await fetch('/api/update/cancel', { method: 'POST' });
      const d = await resp.json().catch(() => ({}));
      applyUpdateStateUI(d);
    } catch (_) {}
  }

  async function installAppUpdateNow() {
    if (updInstallBtn) updInstallBtn.disabled = true;
    try {
      const resp = await fetch('/api/update/install', { method: 'POST' });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok || !d.ok) {
        showStatus((d && d.message) || '启动更新安装失败。', true);
        await syncUpdateStatusFromServer();
        return;
      }
      applyUpdateStateUI({ state: 'installing', currentVersion: state.appVersion || '6.1.0', message: d.message || '正在关闭旧版本并启动覆盖升级…' });
      if (isHost) {
        postHost('exit-for-update');
      } else {
        showGlobalToast('已拉起安装包程序，请按向导完成覆盖升级。', false);
      }
    } catch (_) {
      showStatus('安装触发失败，请前往发布页手动下载安装。', true);
      if (updInstallBtn) updInstallBtn.disabled = false;
    }
  }

  if (mainUpdatePill) mainUpdatePill.addEventListener('click', () => openSettingsWindow('update'));
  if (updCheckBtn) updCheckBtn.addEventListener('click', () => checkForAppUpdates(false));
  if (updDownloadBtn) updDownloadBtn.addEventListener('click', startAppUpdateDownload);
  if (updCancelBtn) updCancelBtn.addEventListener('click', cancelAppUpdateDownload);
  if (updInstallBtn) updInstallBtn.addEventListener('click', installAppUpdateNow);

  // ==================== 实时语音转写 + 整句丢弃状态机 + 术语记忆库闭环 ====================
  function updateRecTimer() {
    if (!danmakuTimer || !state.recording) return;
    const sec = Math.max(0, Math.floor((Date.now() - state.recStartTs) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    danmakuTimer.textContent = `${mm}:${ss}`;
  }

  function updateDiscardBtnState() {
    if (!danmakuDiscardBtn) return;
    const v = state.voice;
    const hasLive = Boolean(v.livePartial || v.speechActive || v.pendingBrowserFinalIndices.size > 0);
    const stackLen = v.utteranceStack.length;
    const busyAct = (v.actionState === 'discarding' || v.actionState === 'stopping');
    danmakuDiscardBtn.disabled = busyAct || (!hasLive && stackLen === 0);
    if (hasLive) danmakuDiscardBtn.textContent = '丢弃本句';
    else if (stackLen > 0) danmakuDiscardBtn.textContent = `撤回上句(${stackLen})`;
    else danmakuDiscardBtn.textContent = '丢弃本句';
  }

  function resetVoiceUtteranceState() {
    clearTimeout(state.voice.undoDiscardTimer);
    state.voice.utteranceStack = [];
    state.voice.discardedUttIds.clear();
    state.voice.livePartial = '';
    state.voice.livePreviewLen = 0;
    state.voice.liveUttId = 0;
    state.voice.speechActive = false;
    state.voice.lastDiscarded = null;
    state.voice.browserActiveIndex = -1;
    state.voice.browserDiscardedIndices.clear();
    state.voice.pendingBrowserFinalIndices.clear();
    state.voice.browserFinalChain = Promise.resolve();
    updateDiscardBtnState();
  }

  function stripLivePreviewFromInput() {
    if (!entryInput) return '';
    const plen = Number(state.voice.livePreviewLen || 0);
    if (plen > 0 && entryInput.value.length >= plen) {
      entryInput.value = entryInput.value.slice(0, entryInput.value.length - plen);
    }
    state.voice.livePreviewLen = 0;
    return entryInput.value;
  }

  function syncLivePartialToInputAndDanmaku(livePartial) {
    const cleanLive = String(livePartial || '');
    const confirmed = stripLivePreviewFromInput();
    if (cleanLive && entryInput) {
      const sep = confirmed && !/[，。！？、\s]$/.test(confirmed) ? ' ' : '';
      const appended = sep + cleanLive;
      entryInput.value = confirmed + appended;
      state.voice.livePreviewLen = appended.length;
      autoResizeInput();
      entryInput.scrollTop = entryInput.scrollHeight;
    } else if (entryInput) {
      autoResizeInput();
    }
    updateDanmakuFullText(confirmed, cleanLive);
  }

  function updateDanmakuFullText(confirmed, livePartial) {
    if (!state.settings.realtimeDanmaku || !danmakuBar) return;
    danmakuBar.hidden = false;
    const safeConf = escapeHtml(confirmed || '');
    const safeLive = escapeHtml(livePartial || '');
    if (!safeConf && !safeLive) danmakuText.textContent = '正在聆听，请直接说中文或英文…';
    else danmakuText.innerHTML = safeConf + (safeConf && safeLive ? ' ' : '') + (safeLive ? `<span class="danmaku-live-part">${safeLive}</span>` : '');
    danmakuTrack.scrollTop = danmakuTrack.scrollHeight;
    notifyHostResize();
  }

  function showCorrectionFeedbackBanner(corrections, uttEntry) {
    if (!Array.isArray(corrections) || !corrections.length) return;
    const first = corrections[0];
    const mLabel = GLOSSARY_METHOD_LABELS[first.method] || first.method || '记忆库';
    const pct = Math.round(Number(first.score || 1) * 100);
    const summary = corrections.map(c => `${c.from} → ${c.to}`).join('，');
    const actions = [
      {
        label: corrections.length > 1 ? '撤销本句全部纠正' : '撤销并防误伤',
        kind: 'warn',
        onClick: async () => {
          // 严格限定在 uttEntry 所属区间内还原，绝不误伤后续其他句子
          if (!uttEntry) { showStatus('无法定位原句区间，请手动修改。', true); return; }
          const curVal = entryInput.value;
          const expectedSlice = (uttEntry.prefixSep || '') + (uttEntry.text || '');
          const segStart = uttEntry.startPos;
          const segEnd = uttEntry.endPos;
          if (curVal.slice(segStart, segEnd) !== expectedSlice) {
            showStatus('该句内容已发生变动，为防误伤其他文本已取消自动还原，请手动编辑。', true);
            return;
          }
          const restoredText = uttEntry.rawText || uttEntry.text;
          const newSlice = (uttEntry.prefixSep || '') + restoredText;
          const delta = newSlice.length - expectedSlice.length;
          entryInput.value = curVal.slice(0, segStart) + newSlice + curVal.slice(segEnd);
          uttEntry.text = restoredText;
          uttEntry.endPos = segStart + newSlice.length;
          // 同步修正栈中位于该句之后的记录偏移
          for (const item of state.voice.utteranceStack) {
            if (item !== uttEntry && item.startPos >= segEnd) {
              item.startPos += delta;
              item.endPos += delta;
            }
          }
          autoResizeInput();
          if (state.recording) updateDanmakuFullText(entryInput.value, state.voice.livePartial);

          try {
            const msgs = [];
            for (const c of corrections) {
              const resp = await fetch('/api/glossary/feedback', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ termId: c.termId, action: 'undo_blacklist', word: c.from })
              });
              const data = await resp.json().catch(() => ({}));
              if (resp.ok && data && data.ok) msgs.push(c.from);
            }
            showStatus(msgs.length ? `已精准还原并把「${msgs.join('、')}」加入防误伤黑名单。` : '已精准还原该句原文。', false);
          } catch (_) {
            showStatus('已精准还原该句原文。', false);
          }
        }
      }
    ];
    const fuzzyItems = corrections.filter(c => c.method !== 'alias' && c.method !== 'canonical');
    if (fuzzyItems.length) {
      actions.push({
        label: '记住为别名',
        onClick: async () => {
          try {
            for (const c of fuzzyItems) {
              await fetch('/api/glossary/feedback', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ termId: c.termId, action: 'remember_alias', word: c.from })
              });
            }
            showStatus(`已记住别名「${fuzzyItems.map(c => `${c.from} → ${c.to}`).join('，')}」。`, false);
          } catch (_) {}
        }
      });
    }
    showStatus(`✦ 记忆库已自动纠正：${summary}（${mLabel} ${pct}%）`, false, actions);
  }

  function connectAsrStream() {
    if (typeof EventSource === 'undefined' || !isMainView) return;
    clearTimeout(state.sseReconnectTimer);
    if (state.sseSource) { try { state.sseSource.close(); } catch (_) {} }
    const es = new EventSource('/api/asr/stream');
    state.sseSource = es;
    es.onopen = () => { state.sseRetryDelay = 1200; };
    es.onmessage = event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'state') {
          setRecordingUI(Boolean(msg.recording), msg.device || '', msg.engine || '');
          if (!msg.recording && state.submitAfterDictation) {
            state.submitAfterDictation = false;
            if (entryInput.value.trim()) submitInput();
          }
        } else if (msg.type === 'level') {
          const rawLvl = Number(msg.level || 0);
          const eased = MK.AppleEasings.snappy(Math.max(0, Math.min(1, rawLvl)));
          const pct = Math.max(0, Math.min(100, msg.pct != null ? Number(msg.pct) : Math.round(eased * 100)));
          meterFill.style.width = Math.max(6, pct) + '%';
          if (volumePctFlow) volumePctFlow.update(pct);
          if (meterThresholdPin && msg.thresholdNorm != null) {
            meterThresholdPin.style.left = `${Math.round(Number(msg.thresholdNorm) * 100)}%`;
          }
          const active = Boolean(msg.active);
          state.voice.speechActive = active;
          updateDiscardBtnState();
          if (danmakuBar) danmakuBar.classList.toggle('speech-active', active);
          if (voiceGateTag) voiceGateTag.textContent = active ? '● 收音中' : '静默待机';
          if (Array.isArray(msg.bands) && voiceEqBars.length) {
            voiceEqBars.forEach((bar, i) => {
              const v = Number(msg.bands[i % msg.bands.length] || 0);
              bar.style.height = `${Math.max(4, Math.round(4 + v * 16))}px`;
            });
          }
        } else if (msg.type === 'partial') {
          const uid = Number(msg.uttId || 0);
          if (uid && state.voice.discardedUttIds.has(uid)) return;
          state.voice.livePartial = msg.text || '';
          state.voice.liveUttId = uid;
          updateDiscardBtnState();
          syncLivePartialToInputAndDanmaku(state.voice.livePartial);
        } else if (msg.type === 'discarded') {
          const uid = Number(msg.uttId || 0);
          if (uid) state.voice.discardedUttIds.add(uid);
          state.voice.livePartial = '';
          state.voice.liveUttId = 0;
          state.voice.speechActive = false;
          updateDiscardBtnState();
          syncLivePartialToInputAndDanmaku('');
        } else if (msg.type === 'final') {
          const uid = Number(msg.uttId || 0);
          if (uid && state.voice.discardedUttIds.has(uid)) return;
          state.voice.livePartial = '';
          state.voice.liveUttId = 0;
          state.voice.speechActive = false;
          const seg = (msg.text || '').trim();
          stripLivePreviewFromInput();
          if (seg) {
            const entry = appendTranscriptToInput(seg, {
              uttId: uid,
              rawText: msg.rawText || seg,
              corrections: msg.corrections || []
            });
            updateDanmakuFullText(entryInput.value, '');
            if (Array.isArray(msg.corrections) && msg.corrections.length) {
              showCorrectionFeedbackBanner(msg.corrections, entry);
            }
          } else {
            updateDanmakuFullText(entryInput.value, '');
          }
          updateDiscardBtnState();
        } else if (msg.type === 'error') {
          showStatus(msg.message || '麦克风采集异常', true);
          setRecordingUI(false);
        }
      } catch (_) {}
    };
    es.onerror = () => {
      try { es.close(); } catch (_) {}
      state.sseSource = null;
      const delay = Math.min(10000, state.sseRetryDelay);
      state.sseRetryDelay = Math.round(delay * 1.6);
      clearTimeout(state.sseReconnectTimer);
      state.sseReconnectTimer = setTimeout(connectAsrStream, delay);
    };
  }

  window.addEventListener('beforeunload', () => {
    clearTimeout(state.sseReconnectTimer);
    clearInterval(state.recTimerInterval);
    clearTimeout(state.voice.undoDiscardTimer);
    if (state.sseSource) { try { state.sseSource.close(); } catch (_) {} state.sseSource = null; }
  });

  function appendTranscriptToInput(text, meta) {
    const cur = stripLivePreviewFromInput();
    const sep = cur && !/[，。！？、\s]$/.test(cur) ? ' ' : '';
    const startPos = cur.length;
    const appended = sep + text;
    entryInput.value = cur + appended;
    const endPos = entryInput.value.length;
    const record = {
      uttId: (meta && meta.uttId) || Date.now(),
      rawText: (meta && meta.rawText) || text,
      text,
      prefixSep: sep,
      startPos,
      endPos,
      corrections: (meta && meta.corrections) || [],
      ts: Date.now()
    };
    state.voice.utteranceStack.push(record);
    autoResizeInput();
    updateDiscardBtnState();
    return record;
  }

  function undoLastDiscardedUtterance() {
    const snap = state.voice.lastDiscarded;
    if (!snap) return;
    clearTimeout(state.voice.undoDiscardTimer);
    state.voice.lastDiscarded = null;
    // 先剥离正在说中的预览片段，防下一次 partial 按旧 livePreviewLen 腰斩刚恢复的句子
    stripLivePreviewFromInput();
    const cur = entryInput.value;
    const insertAt = Math.min(cur.length, Math.max(0, snap.startPos));
    const inserted = (insertAt > 0 && snap.prefixSep && !/[，。！？、\s]$/.test(cur.slice(0, insertAt))) ? snap.prefixSep + snap.text : snap.text;
    entryInput.value = cur.slice(0, insertAt) + inserted + cur.slice(insertAt);
    snap.startPos = insertAt;
    snap.endPos = insertAt + inserted.length;
    state.voice.utteranceStack.push(snap);
    autoResizeInput();
    updateDiscardBtnState();
    if (state.recording) syncLivePartialToInputAndDanmaku(state.voice.livePartial);
    showStatus(`已恢复刚丢弃的整句「${snap.text.slice(0, 18)}${snap.text.length > 18 ? '…' : ''}」。`, false);
  }

  async function discardCurrentOrLastUtterance() {
    const v = state.voice;
    if (v.actionState === 'discarding' || v.actionState === 'stopping') return;
    v.actionState = 'discarding';
    updateDiscardBtnState();
    try {
      const hasLive = Boolean(v.livePartial || (state.recording && (v.speechActive || v.pendingBrowserFinalIndices.size > 0)));
      // 边界 B1：句子还没说完（或浏览器分支正在异步纠错）时丢弃，保持开麦继续听
      if (state.recording && hasLive) {
        const preview = (v.livePartial || '正在说的内容').slice(0, 18);
        if (v.liveUttId) v.discardedUttIds.add(v.liveUttId);
        v.livePartial = '';
        v.liveUttId = 0;
        v.speechActive = false;
        stripLivePreviewFromInput();
        autoResizeInput();
        if (state.browserRecognition) {
          if (v.browserActiveIndex >= 0) v.browserDiscardedIndices.add(v.browserActiveIndex);
          for (const pi of v.pendingBrowserFinalIndices) v.browserDiscardedIndices.add(pi);
          v.pendingBrowserFinalIndices.clear();
        } else {
          const resp = await fetch('/api/asr/discard', { method: 'POST' }).catch(() => null);
          const d = resp ? await resp.json().catch(() => null) : null;
          if (d && d.discardedUttId) v.discardedUttIds.add(Number(d.discardedUttId));
        }
        updateDanmakuFullText(entryInput.value, '');
        showStatus(`已丢弃正在说的半句「${preview}${preview.length >= 18 ? '…' : ''}」，麦克风保持开启，请直接重说。`, false);
        return;
      }

      // 边界 B2 & B3：已定稿写入文本后的撤回，支持连续多次丢弃直至本次听写栈空
      stripLivePreviewFromInput();
      if (!v.utteranceStack.length) {
        showStatus('本次听写已无可丢弃的句子（未改动开麦前的原有文字）。', false);
        return;
      }

      const top = v.utteranceStack.pop();
      const cur = entryInput.value;
      const expectedFull = top.prefixSep + top.text;
      let removed = false;
      let actualStart = top.startPos;

      // 优先精确区间校验；次选尾部匹配（兼容用户改过前面文字）；边界 B5：已被改写则不粗暴乱删
      if (cur.slice(top.startPos, top.endPos) === expectedFull) {
        entryInput.value = cur.slice(0, top.startPos) + cur.slice(top.endPos);
        removed = true;
      } else if (cur.endsWith(expectedFull)) {
        actualStart = cur.length - expectedFull.length;
        entryInput.value = cur.slice(0, actualStart);
        removed = true;
      } else if (cur.endsWith(top.text)) {
        actualStart = cur.length - top.text.length;
        entryInput.value = cur.slice(0, actualStart).replace(/[ ]+$/, '');
        removed = true;
      }

      if (!removed) {
        // 放回栈并温和提醒，绝不误删用户手动修改的新内容
        v.utteranceStack.push(top);
        showStatus('检测到您已手动编辑过刚说那句，已取消自动撤回以防误删，请直接编辑。', true);
        return;
      }

      top.startPos = actualStart;
      v.lastDiscarded = top;
      clearTimeout(v.undoDiscardTimer);
      v.undoDiscardTimer = setTimeout(() => { v.lastDiscarded = null; }, 5200);

      autoResizeInput();
      if (state.recording) updateDanmakuFullText(entryInput.value, '');
      const remainHint = v.utteranceStack.length ? `（还可继续连丢 ${v.utteranceStack.length} 句）` : '';
      showStatus(
        `已丢弃整句「${top.text.slice(0, 18)}${top.text.length > 18 ? '…' : ''}」${remainHint}`,
        false,
        [{ label: '撤销丢弃', onClick: undoLastDiscardedUtterance }]
      );
    } finally {
      v.actionState = state.recording ? 'listening' : 'idle';
      updateDiscardBtnState();
    }
  }

  function setRecordingUI(active, deviceName, engine) {
    state.recording = active;
    state.voice.actionState = active ? 'listening' : 'idle';
    micBtn.classList.toggle('recording', active);
    if (card) card.classList.toggle('is-active-glow', active || state.busy);
    if (miniBallRing) miniBallRing.hidden = !active;
    postHost('recording-state', { recording: active });

    clearInterval(state.recTimerInterval);
    if (active) {
      state.recStartTs = Date.now();
      if (danmakuTimer) danmakuTimer.textContent = '00:00';
      state.recTimerInterval = setInterval(updateRecTimer, 500);
      if (state.settings.realtimeDanmaku) {
        MK.smoothShow(danmakuBar);
        const realEng = engine || state.settings.asrEngine || 'whisper';
        const shortDev = deviceName ? deviceName.slice(0, 12) : '实体麦';
        if (realEng === 'whisper' && state.asrAvailable) danmakuEngineTag.textContent = `仅中英 · ${shortDev}`;
        else if (realEng === 'local' && state.asrAvailable) danmakuEngineTag.textContent = `极速 · ${shortDev}`;
        else danmakuEngineTag.textContent = '浏览器语音';
        danmakuText.textContent = '正在聆听，请直接说中文或英文…';
        if (volumePctFlow) volumePctFlow.update(0);
      }
    } else {
      stripLivePreviewFromInput();
      state.voice.livePartial = '';
      state.voice.liveUttId = 0;
      state.voice.speechActive = false;
      danmakuBar.hidden = true;
      danmakuBar.classList.remove('speech-active');
      meterFill.style.width = '6%';
      voiceEqBars.forEach(b => { b.style.height = '4px'; });
    }
    updateDiscardBtnState();
    notifyHostResize();
  }

  async function toggleRecording() {
    if (state.voice.actionState === 'stopping' || state.voice.actionState === 'discarding') return;
    if (state.recording) await stopRecording(state.settings.autoTranslateAfterVoice);
    else await startRecording();
  }

  async function startRecording() {
    hideStatus();
    resetVoiceUtteranceState();
    const eng = state.settings.asrEngine || 'whisper';
    const useLocal = (eng === 'whisper' || eng === 'local') && state.asrAvailable;
    if (useLocal) {
      try {
        const resp = await fetch('/api/asr/start', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceIndex: state.settings.micDeviceIndex ?? -1, engine: eng })
        });
        const data = await resp.json();
        if (resp.ok && data.ok) { setRecordingUI(true, data.device || '', data.engine || eng); return; }
        showStatus((data && data.message) || '本地语音启动失败，尝试浏览器语音…', true);
      } catch (_) {
        postHost('ensure-backend');
        showStatus('本地语音服务正在唤醒，请稍后再试…', true);
        return;
      }
    }
    startBrowserSpeech();
  }

  async function stopRecording(triggerSubmit) {
    if (state.voice.actionState === 'stopping') return;
    state.voice.actionState = 'stopping';
    updateDiscardBtnState();
    if (triggerSubmit) state.submitAfterDictation = true;
    if (state.browserRecognition) {
      const recRef = state.browserRecognition;
      try { recRef.stop(); } catch (_) {
        state.browserRecognition = null;
        setRecordingUI(false);
        return;
      }
      // 1200ms 兜底防 onend 未触发导致语音状态机永久死锁在 stopping
      setTimeout(() => {
        if (state.voice.actionState === 'stopping' && state.browserRecognition === recRef) {
          state.browserRecognition = null;
          setRecordingUI(false);
        }
      }, 1200);
      return;
    }
    try { await fetch('/api/asr/stop', { method: 'POST' }); } catch (_) {}
    setRecordingUI(false);
    const shouldSubmit = state.submitAfterDictation;
    state.submitAfterDictation = false;
    if (shouldSubmit) {
      if (entryInput.value.trim()) {
        submitInput();
      } else {
        showStatus('未留存待翻译文本，已停止听写。', false);
      }
    } else if (state.voice.utteranceStack.length > 0) {
      // 边界 B4：停麦后仍保留一次「丢弃刚说那句」反悔入口
      showStatus(
        `已停止听写（本次录入 ${state.voice.utteranceStack.length} 句）`,
        false,
        [{ label: '丢弃刚说那句', kind: 'warn', onClick: discardCurrentOrLastUtterance }]
      );
    }
  }

  function startBrowserSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { showStatus('当前环境不支持浏览器语音，请在偏好设置选择本地 Faster-Whisper / SenseVoice。', true); return; }
    try {
      const rec = new SR();
      rec.lang = 'zh-CN'; rec.continuous = true; rec.interimResults = true;
      rec.onstart = () => setRecordingUI(true, '浏览器语音', 'browser');
      rec.onresult = event => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (state.voice.browserDiscardedIndices.has(i)) continue;
          state.voice.browserActiveIndex = i;
          const raw = filterZhEnOnly(event.results[i][0].transcript);
          if (!raw) continue;
          if (event.results[i].isFinal) {
            const idxCopy = i;
            state.voice.pendingBrowserFinalIndices.add(idxCopy);
            state.voice.livePartial = '';
            updateDiscardBtnState();
            // 串行 Promise 链保证多句定稿严格保序，并支持异步返回前被「丢弃本句」拦截
            state.voice.browserFinalChain = state.voice.browserFinalChain.then(async () => {
              let finalTxt = raw;
              let corrs = [];
              try {
                const resp = await fetch('/api/glossary/apply', {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ text: raw, rollingContext: entryInput.value.slice(-180), commitHits: true })
                });
                const d = await resp.json();
                if (resp.ok && d && d.ok && d.text) { finalTxt = d.text; corrs = d.corrections || []; }
              } catch (_) {}
              state.voice.pendingBrowserFinalIndices.delete(idxCopy);
              if (!state.voice.browserDiscardedIndices.has(idxCopy)) {
                const entry = appendTranscriptToInput(finalTxt, { uttId: idxCopy + 1, rawText: raw, corrections: corrs });
                updateDanmakuFullText(entryInput.value, state.voice.livePartial);
                if (corrs.length) showCorrectionFeedbackBanner(corrs, entry);
              }
              updateDiscardBtnState();
            });
          } else {
            interim += raw;
          }
        }
        if (interim && state.settings.realtimeDanmaku) {
          state.voice.livePartial = interim;
          updateDiscardBtnState();
          syncLivePartialToInputAndDanmaku(interim);
        }
      };
      rec.onerror = () => { showStatus('浏览器语音失败，推荐使用本地 Faster-Whisper 中英引擎。', true); state.submitAfterDictation = false; };
      rec.onend = () => {
        state.browserRecognition = null; setRecordingUI(false);
        const shouldSubmit = state.submitAfterDictation;
        state.submitAfterDictation = false;
        if (shouldSubmit && entryInput.value.trim()) submitInput();
      };
      state.browserRecognition = rec;
      rec.start();
    } catch (_) { showStatus('启动语音失败，请检查麦克风。', true); }
  }

  // ==================== 飞字流光与结果渲染 ====================
  function clearCanvas() {
    if (state.activeAnimFrame) { cancelAnimationFrame(state.activeAnimFrame); state.activeAnimFrame = 0; }
    if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function syncCanvasSize() {
    if (!card || !canvas || !ctx) return;
    const rect = card.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function playEatingAnimation(text, seq) {
    if (MK.prefersReducedMotion() || !ctx || !potatoLogoBtn) return Promise.resolve();
    syncCanvasSize();
    const cardRect = card.getBoundingClientRect();
    const inputRect = entryInput.getBoundingClientRect();
    const logoRect = potatoLogoBtn.getBoundingClientRect();
    const target = { x: logoRect.left - cardRect.left + logoRect.width * 0.5, y: logoRect.top - cardRect.top + logoRect.height * 0.55 };
    const chars = Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, 36);
    if (!chars.length) return Promise.resolve();

    const startX = inputRect.left - cardRect.left + 4;
    const startY = inputRect.top - cardRect.top + Math.min(22, inputRect.height / 2 + 5);
    const stepX = Math.min(16, Math.max(90, inputRect.width - 12) / Math.max(1, chars.length));
    const pieces = chars.map((ch, idx) => ({ ch, x: startX + idx * stepX, y: startY, order: idx / Math.max(1, chars.length - 1) }));
    const travel = 320, spread = Math.min(190, pieces.length * 10), total = travel + spread, t0 = performance.now();
    const flyEase = MK.bezierEasing(0.32, 0.02, 0.24, 1);

    entryInput.classList.add('eating-hidden');
    potatoLogoBtn.classList.add('eating');

    return new Promise(resolve => {
      function frame(now) {
        if (seq !== state.requestSeq) {
          clearCanvas(); potatoLogoBtn.classList.remove('eating'); entryInput.classList.remove('eating-hidden'); resolve(); return;
        }
        const elapsed = now - t0;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.font = '17px "Microsoft YaHei UI", system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        for (const p of pieces) {
          const u = Math.min(1, Math.max(0, (elapsed - spread * p.order) / travel));
          if (u >= 1) continue;
          const pr = flyEase(u);
          ctx.fillStyle = `rgba(245, 224, 206, ${Math.max(0, 1 - u * u).toFixed(3)})`;
          ctx.fillText(p.ch, p.x + (target.x - p.x) * pr, p.y + (target.y - p.y) * pr - 14 * Math.sin(u * Math.PI));
        }
        if (elapsed < total) state.activeAnimFrame = requestAnimationFrame(frame);
        else { clearCanvas(); potatoLogoBtn.classList.remove('eating'); resolve(); }
      }
      state.activeAnimFrame = requestAnimationFrame(frame);
    });
  }

  function renderResult(translation, metaText, sourceText, costMs) {
    state.currentResult = translation;
    const formatted = formatStructuredPromptHtml(translation.body, translation.referenceIDs || [], { isMain: true });
    resultContent.innerHTML = formatted.html;
    if (formatted.leadRawForBlur) {
      const leadEl = document.getElementById('resultLeadPara');
      if (leadEl) MK.animateBlurTextFocus(leadEl, formatted.leadRawForBlur);
    }

    // 填充结果微指标条
    const srcLen = Array.from(String(sourceText || '').trim()).length;
    const bodyLen = Array.from(String(translation.body || '').trim()).length;
    const gain = srcLen > 0 ? (bodyLen / srcLen).toFixed(1) : '1.0';
    const refCnt = (translation.referenceIDs || []).length;
    if (resultMetricsStrip) {
      metricCharsDelta.textContent = `原话 ${srcLen} 字 → 提示词 ${bodyLen} 字`;
      metricGainPill.textContent = `结构增益 ${gain}×`;
      metricMethodsPill.textContent = `命中 ${refCnt} 条土豆姐方法论`;
      resultMetricsStrip.hidden = false;
    }

    MK.smoothShow(resultPanel);
    if (card) card.classList.add('has-result-open');
    quickSamples.hidden = true;
    restoreBtn.hidden = !state.lastSource;

    if (sourceText) { originPreviewText.textContent = sourceText; }
    else { originPreviewText.textContent = ''; }
    applyOriginDisplayMode(state.settings.originDisplayMode || 'full');

    const hasRefs = refCnt > 0;
    sourceBtn.hidden = !hasRefs;
    if (hasRefs) {
      const refs = ReferenceLibrary.get(translation.referenceIDs);
      refChipsBar.innerHTML = '<span class="ref-chip-label">参考理论：</span>' +
        refs.map(r => `<button type="button" class="ref-chip js-open-refs" title="点击查看 13 条方法论图谱、英文原话与出处">📘 ${escapeHtml(r.idea)} <code>${escapeHtml(r.id)}</code></button>`).join('');
      refChipsBar.hidden = false;
    } else {
      refChipsBar.innerHTML = ''; refChipsBar.hidden = true;
    }
    if (refineBar) refineBar.hidden = (translation.disposition === 'clarification');
    retranslateBtn.hidden = !state.lastSource;

    if (translation.disposition === 'unchanged') resultMeta.textContent = `${metaText} · 保留原句`;
    else if (translation.disposition === 'clarification') resultMeta.textContent = `${metaText} · 需要补充`;
    else resultMeta.textContent = metaText;

    if (latencyFlow && typeof costMs === 'number' && costMs > 0) {
      resultLatency.hidden = false;
      latencyFlow.update(costMs);
    } else {
      resultLatency.hidden = true;
    }

    resetCopyVisual();
    if (translation.disposition === 'clarification') {
      copyBtnText.textContent = '补充原句';
      editOriginBtn.hidden = true;
    } else {
      copyBtnText.textContent = '一键复制';
      editOriginBtn.hidden = false;
    }

    if (scrollProgressCtl) setTimeout(() => scrollProgressCtl.update(), 60);
    if (window.V7Hub && window.V7Hub.onAfterRenderResult) window.V7Hub.onAfterRenderResult(translation, sourceText);
    notifyHostResize();
  }

  function resetCopyVisual() {
    if (state.copyResetTimer) { clearTimeout(state.copyResetTimer); state.copyResetTimer = 0; }
    copyBtn.classList.remove('copied');
    MK.setButtonState(copyBtn, 'idle');
  }

  async function persistHistoryRecord(source, translation, mode, modelLabel, extraMeta) {
    try {
      const resp = await fetch('/api/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode, model: modelLabel, source,
          title: translation.title || '',
          coreBody: translation.coreBody || translation.body || '',
          appliedSnippetIds: translation.appliedSnippetIds || [],
          body: translation.body || '',
          disposition: translation.disposition || 'rewritten',
          referenceIDs: translation.referenceIDs || [],
          referenceApplications: translation.referenceApplications || {},
          isRetranslate: Boolean(extraMeta && extraMeta.isRetranslate),
          isBulkPaste: Boolean(extraMeta && extraMeta.isBulkPaste)
        })
      });
      const data = await resp.json();
      if (data && data.item) {
        state.historyItems.unshift(data.item);
        updateHistoryBadge();
        postHost('history-changed');
        if (!isHost) { try { localStorage.setItem('pm_history_sync_ts', String(Date.now())); } catch (_) {} }
      }
    } catch (_) {}
  }

  function updateHistoryBadge() {
    if (!historyCountEl) return;
    const n = state.historyItems.length;
    if (historyCounterFlow) historyCounterFlow.update(n);
    historyCountEl.hidden = n === 0;
  }

  // ==================== 提交流程（支持无冲突重译 + 长口述 85s 稳定超时 + 失败一键重试） ====================
  async function submitInput(overrideText, opts) {
    if (state.recording) { await stopRecording(true); return; }
    const isRetranslate = Boolean(opts && opts.isRetranslate);
    if (state.busy) cancelActiveRequest(false);

    const raw = overrideText !== undefined ? overrideText : entryInput.value;
    if (!raw || !raw.trim()) return;

    closeAppleMenu(false);
    closeGlobalEditContextMenu();
    resetVoiceUtteranceState();
    const useOnline = shouldUseOnline();
    const activeInfo = getActiveProviderInfo();
    const seq = ++state.requestSeq;
    const prevBody = isRetranslate && state.currentResult ? String(state.currentResult.body || '') : '';
    if (isRetranslate) state.retranslateCount = (state.retranslateCount || 0) + 1;
    else state.retranslateCount = 0;
    state.lastSource = raw;
    hideStatus();

    const isBulkPaste = (window.V7Hub && window.V7Hub.consumeBulkPasteFlag) ? window.V7Hub.consumeBulkPasteFlag() : false;
    const selectedSnippetIds = (window.V7Hub && window.V7Hub.getDraftSnippetIds) ? window.V7Hub.getDraftSnippetIds() : [];
    if (!useOnline) {
      const t0 = performance.now();
      let translation = OfflineTranslator.translate(raw);
      const costMs = Math.max(1, Math.round(performance.now() - t0));
      entryInput.value = '';
      autoResizeInput();
      if (!translation || !translation.body) { showStatus('未生成有效结果，已保留原句。', true); entryInput.value = raw; autoResizeInput(); return; }
      if (window.V7Hub && window.V7Hub.composeAfterTranslate) {
        translation = await window.V7Hub.composeAfterTranslate(translation, selectedSnippetIds);
      }
      potatoLogoBtn.classList.add('spitting');
      setTimeout(() => potatoLogoBtn.classList.remove('spitting'), 280);
      renderResult(translation, isRetranslate ? '本机土豆姐（重译）' : '本机土豆姐', raw, costMs);
      persistHistoryRecord(raw, translation, 'offline', '本机土豆姐引擎', { isRetranslate, isBulkPaste });
      if (state.settings.autoCopy && translation.disposition !== 'clarification') await copyTextToClipboard(translation.body, true);
      return;
    }

    state.busy = true;
    card.classList.add('is-active-glow');
    museBtn.classList.add('busy');
    potatoLogoBtn.classList.add('chewing');
    thinkingDots.hidden = false;
    thinkingLabel.textContent = isRetranslate
      ? `${activeInfo.model} 正在换角度重译（第 ${state.retranslateCount} 次）…`
      : `${activeInfo.model} 正在深度改写…`;
    fallbackNowBtn.hidden = false;

    const eatPromise = isRetranslate ? Promise.resolve() : playEatingAnimation(raw, seq);
    let translation = null, usedMode = 'offline', modelLabel = '本机土豆姐', costMs = 0, noticeMsg = '', noticeErr = false, retryAction = null;

    const onlineRes = await callBackendOnline(raw, seq, {
      isRetranslate,
      retranslateCount: state.retranslateCount,
      previousBody: prevBody
    });
    if (seq !== state.requestSeq) return;
    if (onlineRes.ok && onlineRes.translation) {
      translation = onlineRes.translation; usedMode = 'online'; modelLabel = onlineRes.model; costMs = onlineRes.elapsedMs || 0;
    } else if (state.settings.rewriteMode === 'online') {
      await eatPromise;
      if (seq !== state.requestSeq) return;
      state.busy = false; state.activeController = null;
      card.classList.toggle('is-active-glow', state.recording);
      museBtn.classList.remove('busy'); potatoLogoBtn.classList.remove('chewing');
      thinkingDots.hidden = true; fallbackNowBtn.hidden = true;
      entryInput.classList.remove('eating-hidden'); entryInput.value = raw; autoResizeInput();
      showStatus(onlineRes.message || '在线改写失败（当前为始终在线模式，已保留原句）。', true, [
        { label: '立即重试', onClick: () => submitInput(raw, { isRetranslate }) },
        { label: '改用本机改写', onClick: () => {
          const tLocal = performance.now();
          const localRes = OfflineTranslator.translate(raw);
          if (localRes && localRes.body) {
            entryInput.value = ''; autoResizeInput();
            renderResult(localRes, '本机土豆姐（兜底）', raw, Math.max(1, Math.round(performance.now() - tLocal)));
            persistHistoryRecord(raw, localRes, 'offline', '本机土豆姐引擎');
          }
        } }
      ]);
      return;
    } else {
      noticeMsg = onlineRes.message || '在线改写失败，已自动回退为本机土豆姐引擎。';
      noticeErr = true;
      retryAction = [{ label: '重试在线改写', onClick: () => submitInput(raw, { isRetranslate: true }) }];
      const tLocal = performance.now();
      translation = OfflineTranslator.translate(raw);
      costMs = Math.max(1, Math.round(performance.now() - tLocal));
      modelLabel = '本机土豆姐（回退）';
    }

    await eatPromise;
    if (seq !== state.requestSeq) return;

    state.busy = false; state.activeController = null;
    card.classList.toggle('is-active-glow', state.recording);
    museBtn.classList.remove('busy'); potatoLogoBtn.classList.remove('chewing');
    thinkingDots.hidden = true; fallbackNowBtn.hidden = true;
    entryInput.value = ''; entryInput.classList.remove('eating-hidden'); autoResizeInput();

    if (!translation || !translation.body) { showStatus('未生成有效结果，已保留原句。', true); entryInput.value = raw; autoResizeInput(); return; }
    if (window.V7Hub && window.V7Hub.composeAfterTranslate) {
      translation = await window.V7Hub.composeAfterTranslate(translation, selectedSnippetIds);
    }
    if (noticeMsg) showStatus(noticeMsg, noticeErr, retryAction);
    renderResult(translation, modelLabel, raw, costMs);
    persistHistoryRecord(raw, translation, usedMode, modelLabel, { isRetranslate, isBulkPaste });
    if (state.settings.autoCopy && translation.disposition !== 'clarification') await copyTextToClipboard(translation.body, true);
  }

  async function callBackendOnline(raw, seq, extra) {
    const controller = new AbortController();
    state.activeController = controller;
    // 长口述（400+字）深度改写放宽至 85 秒超时，避免旧版 40 秒误掐断
    const tid = setTimeout(() => controller.abort('timeout'), 85000);
    try {
      const payload = { input: raw };
      if (window.V7Hub && window.V7Hub.getDraftSnippetIds) {
        const sids = window.V7Hub.getDraftSnippetIds();
        if (sids && sids.length) payload.selectedSnippetIds = sids;
      }
      if (extra && extra.isRetranslate) {
        payload.isRetranslate = true;
        payload.retranslateCount = extra.retranslateCount || 1;
        payload.previousBody = (extra.previousBody || '').slice(0, 600);
      }
      const resp = await fetch('/api/online/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: controller.signal
      });
      clearTimeout(tid);
      if (seq !== state.requestSeq) return { ok: false };
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) return { ok: false, message: data.message || `在线接口错误 (HTTP ${resp.status})` };
      const validated = validateOnlineFlexible(data.result, raw);
      if (!validated) return { ok: false, message: '在线模型返回格式不符，可点击「重试」或更换模型。' };
      return { ok: true, translation: validated, model: data.model || state.settings.model, elapsedMs: data.elapsedMs || 0 };
    } catch (err) {
      clearTimeout(tid);
      if (seq !== state.requestSeq) return { ok: false };
      const timeoutMsg = state.settings.rewriteMode === 'online'
        ? '在线改写响应超时（>85s），可点右侧「立即重试」或切极速模型。'
        : '在线改写响应超时，已自动回退本机改写。';
      return { ok: false, message: err && err.name === 'AbortError' ? timeoutMsg : '无法连接本地后端服务，请确认软件后台在线。' };
    }
  }

  function validateOnlineFlexible(rawJson, source) {
    const strict = OfflineTranslator.validateOnlineResponse(rawJson, source);
    if (strict) return strict;
    if (!rawJson || typeof rawJson !== 'object') return null;
    const disp = rawJson.disposition || 'rewritten';
    if (disp === 'unchanged') return window.TranslationFactory.makeUnchanged(source);
    let body = typeof rawJson.body === 'string' ? rawJson.body.trim() : '';
    if (!body) {
      for (const altKey of ['prompt', 'rewritten', 'rewrite', 'text', 'result', 'content', 'output']) {
        if (typeof rawJson[altKey] === 'string' && rawJson[altKey].trim()) {
          body = rawJson[altKey].trim();
          break;
        }
      }
    }
    if (!body) return null;
    const title = typeof rawJson.title === 'string' && rawJson.title.trim() ? rawJson.title.trim() : '深度改写提示词';
    const validIds = new Set(ReferenceLibrary.ids);
    const ids = [], apps = {};
    if (Array.isArray(rawJson.references)) {
      for (const r of rawJson.references) {
        if (!r || !validIds.has(r.id) || ids.includes(r.id) || ids.length >= 3) continue;
        const excerpt = typeof r.excerpt === 'string' ? r.excerpt.trim() : '';
        const app = typeof r.application === 'string' ? r.application.trim() : '';
        if (excerpt && body.includes(excerpt) && app) { ids.push(r.id); apps[r.id] = `「${excerpt}」\n${app}`; }
      }
    }
    return window.TranslationFactory.makeTranslation(title, body, ids, Object.keys(apps).length ? apps : null, disp);
  }

  function cancelActiveRequest(restoreText) {
    if (!state.busy) return;
    state.requestSeq++;
    if (state.activeController) { try { state.activeController.abort(); } catch (_) {} state.activeController = null; }
    clearCanvas();
    state.busy = false;
    card.classList.toggle('is-active-glow', state.recording);
    museBtn.classList.remove('busy');
    potatoLogoBtn.classList.remove('eating', 'chewing', 'spitting');
    thinkingDots.hidden = true; fallbackNowBtn.hidden = true;
    entryInput.classList.remove('eating-hidden');
    if (restoreText && !entryInput.value && state.lastSource) { entryInput.value = state.lastSource; autoResizeInput(); }
  }

  async function writeClipboardSilent(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
    }
  }

  async function copyTextToClipboard(text, isAuto) {
    await writeClipboardSilent(text);
    if (!copyBtn) return;
    copyBtn.classList.add('copied');
    MK.setButtonState(copyBtn, 'done');
    copyBtnText.textContent = isAuto ? '已自动复制' : '已复制';
    if (state.copyResetTimer) clearTimeout(state.copyResetTimer);
    state.copyResetTimer = setTimeout(() => {
      copyBtn.classList.remove('copied');
      MK.setButtonState(copyBtn, 'idle');
      copyBtnText.textContent = '一键复制';
    }, 2400);
  }

  function openReferences() {
    if (!state.currentResult || !state.currentResult.referenceIDs || !state.currentResult.referenceIDs.length) return;
    const hitSet = new Set(state.currentResult.referenceIDs);
    if (methodAtlasBar && ReferenceLibrary) {
      const allRefs = ReferenceLibrary.get(ReferenceLibrary.ids);
      methodAtlasBar.innerHTML = allRefs.map(r =>
        `<span class="atlas-chip ${hitSet.has(r.id) ? 'hit' : ''}" title="${escapeHtml(r.idea)}">${hitSet.has(r.id) ? '✦ ' : ''}${escapeHtml(getMethodShortName(r.id))}</span>`
      ).join('');
    }
    const refs = ReferenceLibrary.get(state.currentResult.referenceIDs);
    const apps = state.currentResult.referenceApplications || {};
    refList.innerHTML = refs.map(ref => {
      const rawNote = apps[ref.id] || '';
      let excerpt = '', appExplain = ref.application;
      const m = rawNote.match(/^「([\s\S]+?)」\n([\s\S]+)$/);
      if (m) { excerpt = m[1]; appExplain = m[2]; }
      const src = ReferenceLibrary.sourceOf(ref);
      const secLink = ref.secondary ? `<a class="text-link" href="${escapeHtml(safeHttpUrl(ref.secondary))}" target="_blank" rel="noopener noreferrer">poteto.fyi 整理页 ↗</a>` : '';
      return `
        <article class="ref-item">
          <div class="ref-head"><span class="ref-idea">${escapeHtml(ref.idea)}</span><span class="ref-id-badge">${escapeHtml(ref.id)}</span></div>
          ${excerpt ? `<div class="ref-block-label">本次正文对应片段</div><div class="ref-excerpt">${escapeHtml(excerpt)}</div>` : ''}
          <div class="ref-block-label">本次改写作用（项目解读）</div>
          <p class="ref-app-desc">${escapeHtml(appExplain)}</p>
          <div class="ref-origin">
            <div class="ref-block-label">来源原话与出处（${escapeHtml(ref.source)}）</div>
            <div class="ref-quote">“${escapeHtml(ref.quote)}”</div>
            <div class="ref-links">
              <a class="text-link" href="${escapeHtml(safeHttpUrl(ref.address))}" target="_blank" rel="noopener noreferrer">打开原文链接 ↗</a>
              ${secLink}
              ${src && src.verification ? `<span>${escapeHtml(src.verification)}</span>` : ''}
            </div>
          </div>
        </article>`;
    }).join('');
    MK.smoothShow(refBackdrop);
  }

  // ==================== 主窗事件绑定 ====================
  if (isMainView) {
    entryInput.addEventListener('compositionstart', () => { state.isComposing = true; });
    entryInput.addEventListener('compositionend', () => { state.isComposing = false; });
    entryInput.addEventListener('input', () => {
      state.voice.livePreviewLen = 0;
      // 用户手动编辑输入框时立即失效「撤销丢弃」偏移快照，防旧偏移撕裂新打的文字
      if (state.voice.lastDiscarded) {
        clearTimeout(state.voice.undoDiscardTimer);
        state.voice.lastDiscarded = null;
      }
      autoResizeInput();
      if (state.busy) cancelActiveRequest(false);
    });
    entryInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !state.isComposing && e.keyCode !== 229) {
        e.preventDefault(); submitInput();
      }
    });

    museBtn.addEventListener('click', () => {
      if (state.busy) cancelActiveRequest(true);
      else if (entryInput.value.trim() || state.recording) submitInput();
      else shrinkToPurePotato();
    });

    fallbackNowBtn.addEventListener('click', async () => {
      if (!state.busy || !state.lastSource) return;
      const raw = state.lastSource;
      cancelActiveRequest(false);
      entryInput.value = ''; autoResizeInput();
      const t0 = performance.now();
      const localRes = OfflineTranslator.translate(raw);
      const ms = Math.max(1, Math.round(performance.now() - t0));
      if (localRes && localRes.body) {
        showStatus('已立即切回本机土豆姐改写。', false);
        renderResult(localRes, '本机土豆姐', raw, ms);
        persistHistoryRecord(raw, localRes, 'offline', '本机土豆姐引擎');
        if (state.settings.autoCopy && localRes.disposition !== 'clarification') await copyTextToClipboard(localRes.body, true);
      }
    });

    micBtn.addEventListener('click', toggleRecording);
    if (danmakuDiscardBtn) danmakuDiscardBtn.addEventListener('click', discardCurrentOrLastUtterance);
    if (danmakuStopBtn) danmakuStopBtn.addEventListener('click', () => stopRecording(false));
    if (danmakuFinishBtn) danmakuFinishBtn.addEventListener('click', () => stopRecording(true));

    copyBtn.addEventListener('click', () => {
      if (!state.currentResult) return;
      if (state.currentResult.disposition === 'clarification') restoreOriginalInput();
      else copyTextToClipboard(state.currentResult.body, false);
    });

    if (refineBar) {
      refineBar.addEventListener('click', e => {
        const chip = e.target.closest('.refine-chip');
        if (!chip || !chip.dataset.refine || !state.currentResult) return;
        const prefix = chip.dataset.refine || '';
        const baseBody = state.currentResult.coreBody || state.currentResult.body || '';
        const nextPrompt = `${prefix}\n${baseBody}`;
        submitInput(nextPrompt);
      });
    }

    if (originModeSeg) {
      originModeSeg.addEventListener('click', e => {
        const btn = e.target.closest('.origin-seg-btn');
        if (!btn || !btn.dataset.originMode) return;
        saveAppearancePatch({ originDisplayMode: btn.dataset.originMode });
      });
    }

    retranslateBtn.addEventListener('click', () => {
      if (!state.lastSource) return;
      submitInput(state.lastSource, { isRetranslate: true });
    });
    editOriginBtn.addEventListener('click', restoreOriginalInput);
    restoreBtn.addEventListener('click', restoreOriginalInput);
    clearBtn.addEventListener('click', clearAll);
    sourceBtn.addEventListener('click', openReferences);
    statusClose.addEventListener('click', hideStatus);
    settingsBtn.addEventListener('click', openSettingsWindow);
    historyBtn.addEventListener('click', openHistoryWindow);

    refChipsBar.addEventListener('click', e => { if (e.target.closest('.js-open-refs')) openReferences(); });

    quickModelSelect.addEventListener('change', async () => {
      const val = quickModelSelect.value;
      if (val === 'open-settings') { refreshModeUI(); openSettingsWindow(); return; }
      if (val === 'offline') {
        state.settings.rewriteMode = 'offline';
        await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rewriteMode: 'offline' }) });
        refreshModeUI(); postHost('main-settings-changed', state.settings);
        showStatus('已切换到「本机土豆姐引擎」（毫秒级离线改写）。', false);
        return;
      }
      const sepIdx = val.indexOf(':');
      const prov = sepIdx >= 0 ? val.slice(0, sepIdx) : val;
      const modelId = sepIdx >= 0 ? val.slice(sepIdx + 1) : '';
      const meta = PROVIDER_META[prov];
      const prevSnapshot = { provider: state.settings.provider, rewriteMode: state.settings.rewriteMode };
      if (meta) prevSnapshot[meta.modelField] = state.settings[meta.modelField];
      const nextMode = state.settings.rewriteMode === 'online' ? 'online' : 'auto';
      const patch = { provider: prov, rewriteMode: nextMode };
      if (meta && modelId) patch[meta.modelField] = modelId;
      Object.assign(state.settings, patch);
      try {
        const r = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
        const saved = await r.json().catch(() => null);
        if (!r.ok || !saved) throw new Error((saved && saved.message) || '模型切换保存失败');
        Object.assign(state.settings, saved);
        postHost('main-settings-changed', state.settings);
        const info = getActiveProviderInfo();
        refreshModeUI();
        if (!info.hasKey && !(prov === 'custom' && /^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(info.baseUrl))) {
          openSettingsWindow();
          showStatus(`已选择 ${modelId}，请在独立偏好设置中填入对应 API Key。`, false);
        } else {
          showStatus(`已切换为在线模型：${modelId}。`, false);
        }
      } catch (err) {
        Object.assign(state.settings, prevSnapshot);
        refreshModeUI();
        showStatus((err && err.message) || '切换模型失败，已恢复原选择。', true);
      }
    });

    pinBtn.addEventListener('click', async () => {
      const next = !state.settings.alwaysOnTop;
      state.settings.alwaysOnTop = next;
      refreshModeUI();
      await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alwaysOnTop: next }) });
      postHost('main-settings-changed', state.settings);
    });

    // 放大版主浮窗右上角关闭按钮优先收起为桌面宠物形态（右键桌宠可隐藏到托盘或彻底退出）
    hideBtn.addEventListener('click', () => shrinkToPurePotato());

    samplesList.addEventListener('click', e => {
      const btn = e.target.closest('.sample-chip');
      if (!btn) return;
      entryInput.value = btn.dataset.sample || '';
      autoResizeInput();
      submitInput();
    });

    refCloseBtn.addEventListener('click', () => MK.smoothHide(refBackdrop));
    refBackdrop.addEventListener('click', e => { if (e.target === refBackdrop) MK.smoothHide(refBackdrop); });
  }

  // ==================== 独立历史工作台事件绑定 ====================
  if (historyCloseBtn) historyCloseBtn.addEventListener('click', closeHistoryWindow);
  if (historyMinBtn) historyMinBtn.addEventListener('click', () => postHost('minimize-history-window'));
  if (historyModalWrap) {
    historyModalWrap.addEventListener('pointerdown', e => { state.historyModalBackdropDown = (!isHistoryView && e.target === historyModalWrap); });
    historyModalWrap.addEventListener('click', e => {
      if (!isHistoryView && state.historyModalBackdropDown && e.target === historyModalWrap) closeHistoryWindow();
      state.historyModalBackdropDown = false;
    });
  }
  if (historySearch) historySearch.addEventListener('input', renderHistoryWorkspace);
  if (historyFilterTabs) {
    historyFilterTabs.addEventListener('click', e => {
      const btn = e.target.closest('.tab-chip');
      if (!btn) return;
      state.historyFilter = btn.dataset.filter || 'all';
      historyFilterTabs.querySelectorAll('.tab-chip').forEach(b => b.classList.toggle('active', b === btn));
      renderHistoryWorkspace();
    });
  }
  if (kpiMethodBars) {
    kpiMethodBars.addEventListener('click', e => {
      const btn = e.target.closest('.method-bar-btn');
      if (!btn) return;
      const mid = btn.dataset.methodId || '';
      state.historyMethodFilter = (state.historyMethodFilter === mid) ? '' : mid;
      renderHistoryWorkspace();
      kpiMethodBars.querySelectorAll('.method-bar-btn').forEach(b => b.classList.toggle('active', b.dataset.methodId === state.historyMethodFilter));
    });
  }
  if (methodFilterTag) {
    methodFilterTag.addEventListener('click', () => {
      state.historyMethodFilter = '';
      renderHistoryWorkspace();
      if (kpiMethodBars) kpiMethodBars.querySelectorAll('.method-bar-btn').forEach(b => b.classList.remove('active'));
    });
  }
  let detailNoteTimer = 0;
  let pendingNoteSave = null;

  async function commitHistoryNote(targetId, noteVal) {
    if (!targetId) return;
    const targetItem = state.historyItems.find(x => x.id === targetId);
    const prevNote = targetItem ? targetItem.note : '';
    if (targetItem) targetItem.note = noteVal;
    try {
      const resp = await fetch(`/api/history/${encodeURIComponent(targetId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: noteVal })
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      postHost('history-changed');
    } catch (_) {
      if (targetItem) targetItem.note = prevNote;
      if (state.selectedHistoryId === targetId && detailNoteInput) detailNoteInput.value = prevNote || '';
      showStatus('批注保存失败，请检查本地后端服务。', true);
    }
  }

  function flushPendingNoteSave() {
    if (detailNoteTimer) { clearTimeout(detailNoteTimer); detailNoteTimer = 0; }
    if (pendingNoteSave) {
      const job = pendingNoteSave;
      pendingNoteSave = null;
      commitHistoryNote(job.id, job.note);
    }
  }

  if (historyList) {
    historyList.addEventListener('click', e => {
      const btn = e.target.closest('.timeline-item');
      if (!btn) return;
      flushPendingNoteSave();
      state.selectedHistoryId = btn.dataset.id || '';
      renderHistoryWorkspace();
    });
  }

  function getSelectedHistoryItem() {
    return state.historyItems.find(x => x.id === state.selectedHistoryId) || null;
  }

  if (detailStarBtn) {
    detailStarBtn.addEventListener('click', async () => {
      const item = getSelectedHistoryItem();
      if (!item) return;
      const prev = Boolean(item.starred);
      item.starred = !prev;
      try {
        const resp = await fetch(`/api/history/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ starred: item.starred }) });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        postHost('history-changed');
        refreshHistoryAndAnalytics();
      } catch (_) {
        item.starred = prev;
        renderHistoryWorkspace();
        showStatus('收藏状态更新失败。', true);
      }
    });
  }
  if (detailTuneBtn) {
    detailTuneBtn.addEventListener('click', async () => {
      const item = getSelectedHistoryItem();
      if (!item) return;
      const prev = Boolean(item.needsTuning);
      item.needsTuning = !prev;
      try {
        const resp = await fetch(`/api/history/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ needsTuning: item.needsTuning }) });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        postHost('history-changed');
        refreshHistoryAndAnalytics();
      } catch (_) {
        item.needsTuning = prev;
        renderHistoryWorkspace();
        showStatus('待优化状态更新失败。', true);
      }
    });
  }
  if (detailDelBtn) {
    detailDelBtn.addEventListener('click', async () => {
      const item = getSelectedHistoryItem();
      if (!item) return;
      if (pendingNoteSave && pendingNoteSave.id === item.id) {
        clearTimeout(detailNoteTimer); detailNoteTimer = 0; pendingNoteSave = null;
      }
      try {
        const resp = await fetch(`/api/history/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        state.historyItems = state.historyItems.filter(x => x.id !== item.id);
        state.selectedHistoryId = '';
        postHost('history-changed');
        refreshHistoryAndAnalytics();
      } catch (_) {
        showStatus('删除该条记录失败。', true);
      }
    });
  }
  if (detailCopySrcBtn) {
    detailCopySrcBtn.addEventListener('click', async () => {
      const item = getSelectedHistoryItem();
      if (!item) return;
      await writeClipboardSilent(item.source || '');
      detailCopySrcBtn.textContent = '✓ 已复制';
      setTimeout(() => { detailCopySrcBtn.textContent = '复制原话'; }, 1600);
    });
  }
  if (detailCopyBodyBtn) {
    detailCopyBodyBtn.addEventListener('click', async () => {
      const item = getSelectedHistoryItem();
      if (!item) return;
      await writeClipboardSilent(item.body || '');
      detailCopyBodyBtn.textContent = '✓ 已复制译文';
      setTimeout(() => { detailCopyBodyBtn.textContent = '一键复制译文'; }, 1600);
    });
  }
  if (detailNoteInput) {
    detailNoteInput.addEventListener('input', () => {
      const targetId = state.selectedHistoryId;
      if (!targetId) return;
      pendingNoteSave = { id: targetId, note: detailNoteInput.value };
      clearTimeout(detailNoteTimer);
      detailNoteTimer = setTimeout(flushPendingNoteSave, 500);
    });
    detailNoteInput.addEventListener('change', () => {
      const targetId = state.selectedHistoryId;
      if (targetId) pendingNoteSave = { id: targetId, note: detailNoteInput.value };
      flushPendingNoteSave();
    });
  }
  if (detailRerunBtn) {
    detailRerunBtn.addEventListener('click', () => {
      flushPendingNoteSave();
      const item = getSelectedHistoryItem();
      if (!item || !item.source) return;
      if (isHost && isHistoryView) {
        postHost('rerun-from-history', { source: item.source });
      } else {
        closeHistoryWindow();
        entryInput.value = item.source;
        autoResizeInput();
        submitInput(item.source);
      }
    });
  }
  if (historyClearAllBtn) {
    historyClearAllBtn.addEventListener('click', async () => {
      const now = Date.now();
      if (now > state.clearConfirmUntil) {
        state.clearConfirmUntil = now + 4000;
        historyClearAllBtn.textContent = '再点一次确认清空';
        setTimeout(() => {
          if (Date.now() >= state.clearConfirmUntil) historyClearAllBtn.textContent = '清空历史';
        }, 4100);
        return;
      }
      state.clearConfirmUntil = 0;
      historyClearAllBtn.textContent = '清空历史';
      clearTimeout(detailNoteTimer); detailNoteTimer = 0; pendingNoteSave = null;
      try {
        const resp = await fetch('/api/history/clear', { method: 'POST' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        state.historyItems = [];
        state.selectedHistoryId = '';
        postHost('history-changed');
        refreshHistoryAndAnalytics();
      } catch (_) {
        showStatus('清空历史失败，请检查本地后端服务。', true);
      }
    });
  }

  // ==================== 独立偏好设置窗口事件绑定 ====================
  if (providerStatusGrid) {
    providerStatusGrid.addEventListener('click', e => {
      const cardBtn = e.target.closest('.prov-stat-card');
      if (!cardBtn) return;
      const prov = cardBtn.dataset.prov;
      if (prov && setProvider.value !== prov) {
        stashCurrentProviderDraft(activeEditingProvider);
        setProvider.value = prov;
        activeEditingProvider = prov;
        syncAppleSelectDisplay(setProvider);
        renderProviderFields(prov);
        apiTestMsg.textContent = '';
      }
    });
  }

  settingsCloseBtn.addEventListener('click', closeSettingsWindow);
  if (settingsMinBtn) settingsMinBtn.addEventListener('click', () => postHost('minimize-settings-window'));
  settingsModalWrap.addEventListener('pointerdown', e => { state.settingsModalBackdropDown = (!isSettingsView && e.target === settingsModalWrap); });
  settingsModalWrap.addEventListener('click', e => {
    if (!isSettingsView && state.settingsModalBackdropDown && e.target === settingsModalWrap) closeSettingsWindow();
    state.settingsModalBackdropDown = false;
  });

  setRewriteMode.addEventListener('change', () => updateActiveModelBanner());

  setProvider.addEventListener('change', () => {
    stashCurrentProviderDraft(activeEditingProvider);
    activeEditingProvider = setProvider.value;
    renderProviderFields(activeEditingProvider);
    apiTestMsg.textContent = '';
  });

  setModelSelect.addEventListener('change', () => {
    if (setModelSelect.value) {
      setModel.value = setModelSelect.value;
      const meta = PROVIDER_META[setProvider.value];
      if (meta) state.settings[meta.modelField] = setModelSelect.value;
      updateProviderStatusCards();
    }
  });

  setModel.addEventListener('input', () => {
    const meta = PROVIDER_META[setProvider.value];
    if (meta) state.settings[meta.modelField] = setModel.value.trim();
    updateActiveModelBanner();
    updateProviderStatusCards();
  });

  setApiKey.addEventListener('input', () => {
    const meta = PROVIDER_META[setProvider.value];
    if (meta && !setApiKey.value.trim()) {
      state.settings[meta.keyField] = '';
      state.settings[meta.hasKeyField] = false;
      if (setProvider.value === 'deepseek') state.settings.apiKey = '';
      updateProviderStatusCards();
    }
    updateActiveModelBanner();
  });

  setApiBaseUrl.addEventListener('change', () => {
    const val = (setApiKey.value || '').trim();
    if (val.includes('••••') && apiTestMsg) {
      apiTestMsg.textContent = '提示：若切换了新的中转域名，为防止旧密钥外泄，请顺手重新粘贴该域名对应的 API Key 后再测试或保存。';
      apiTestMsg.className = 'api-test-msg';
    }
  });

  // 外观与形象：实时预览并即时保存同步至全部窗口与桌宠
  if (skinPickerGrid) {
    skinPickerGrid.addEventListener('click', e => {
      const btn = e.target.closest('.skin-card');
      if (!btn || !btn.dataset.skin) return;
      saveAppearancePatch({ skin: btn.dataset.skin }, `已切换皮肤：${btn.querySelector('strong').textContent}`);
    });
  }
  if (avatarPickerGrid) {
    avatarPickerGrid.addEventListener('click', e => {
      const btn = e.target.closest('.avatar-card');
      if (!btn || !btn.dataset.avatar) return;
      saveAppearancePatch({ avatar: btn.dataset.avatar }, `已切换形象：${btn.querySelector('span').textContent}`);
    });
  }
  if (setWindowWidth) {
    setWindowWidth.addEventListener('change', () => saveAppearancePatch({ windowWidthPreset: setWindowWidth.value }, '已同步更新主浮窗基准宽度'));
  }
  if (setFontSize) {
    setFontSize.addEventListener('change', () => saveAppearancePatch({ fontSizePreset: setFontSize.value }, '已同步更新正文字号'));
  }
  if (setFontFamily) {
    setFontFamily.addEventListener('change', () => saveAppearancePatch({ fontFamilyPreset: setFontFamily.value }, '已同步更新界面字体'));
  }
  if (setOriginDisplayMode) {
    setOriginDisplayMode.addEventListener('change', () => saveAppearancePatch({ originDisplayMode: setOriginDisplayMode.value }, '已同步更新翻译后原话展示方式'));
  }

  toggleKeyVisBtn.addEventListener('click', () => {
    const isPwd = setApiKey.type === 'password';
    setApiKey.type = isPwd ? 'text' : 'password';
    toggleKeyVisBtn.textContent = isPwd ? '隐藏' : '显示';
  });

  if (clearKeyBtn) {
    clearKeyBtn.addEventListener('click', () => {
      setApiKey.value = '';
      const prov = setProvider.value;
      const meta = PROVIDER_META[prov];
      if (meta) {
        state.settings[meta.keyField] = '';
        state.settings[meta.hasKeyField] = false;
        if (prov === 'deepseek') state.settings.apiKey = '';
      }
      updateProviderStatusCards();
      updateActiveModelBanner();
      apiTestMsg.textContent = '已清空输入框密钥，点击右下角「保存并同步」即可移除。';
      apiTestMsg.className = 'api-test-msg';
    });
  }

  if (probeMicBtn) {
    probeMicBtn.addEventListener('click', async () => {
      MK.setButtonState(probeMicBtn, 'loading');
      micProbeMsg.textContent = '正在采集 2 秒麦克风音频，请用平时正常音量说一句短话…';
      try {
        const resp = await fetch('/api/audio/probe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceIndex: Number(setMicDevice.value), durationSec: 2.0 })
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          micProbeMsg.textContent = `${data.device} · ${data.message}`;
          const bars = Array.isArray(data.bars) ? data.bars : [];
          const nodes = probeWave ? Array.from(probeWave.querySelectorAll('i')) : [];
          nodes.forEach((n, idx) => {
            const v = Number(bars[idx] || 0);
            n.style.height = `${Math.max(4, Math.round(4 + v * 22))}px`;
            n.classList.toggle('hot', v >= 0.35);
          });
          MK.setButtonState(probeMicBtn, 'done');
          setTimeout(() => MK.setButtonState(probeMicBtn, 'idle'), 2200);
        } else {
          micProbeMsg.textContent = (data && data.message) || '试音失败';
          MK.setButtonState(probeMicBtn, 'idle');
        }
      } catch (_) {
        micProbeMsg.textContent = '无法连接本地音频后端。';
        MK.setButtonState(probeMicBtn, 'idle');
      }
    });
  }

  function buildProviderPayload(prov) {
    const pid = PROVIDER_META[prov] ? prov : 'deepseek';
    const meta = PROVIDER_META[pid];
    const body = { provider: pid };
    body[meta.keyField] = state.settings[meta.keyField] || '';
    body[meta.urlField] = state.settings[meta.urlField] || meta.defaultUrl;
    body[meta.modelField] = state.settings[meta.modelField] || meta.defaultModel;
    return body;
  }

  fetchModelsBtn.addEventListener('click', async () => {
    const prov = setProvider.value;
    const seq = ++fetchModelsSeq;
    stashCurrentProviderDraft(prov);
    fetchModelsBtn.disabled = true;
    MK.setButtonState(fetchModelsBtn, 'loading');
    apiTestMsg.textContent = '正在拉取官方可用模型…'; apiTestMsg.className = 'api-test-msg';
    try {
      const resp = await fetch('/api/online/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildProviderPayload(prov))
      });
      const data = await resp.json();
      if (seq !== fetchModelsSeq) return;
      if (data && Array.isArray(data.models) && data.models.length) {
        state.presets[prov] = data.models;
        if (prov === 'custom') state.settings.customModelsCache = data.models.slice(0, 60);
        // 仅当用户仍停留在同一服务商页签时才更新下拉框，彻底杜绝跨服务商洗表单串台
        if (setProvider.value === prov) renderProviderFields(prov, data.models);
      }
      if (setProvider.value === prov) {
        apiTestMsg.textContent = data.message || (data.ok ? '拉取成功' : '拉取失败');
        apiTestMsg.className = 'api-test-msg ' + (data.ok ? 'ok' : 'err');
      }
      MK.setButtonState(fetchModelsBtn, data.ok ? 'done' : 'idle');
      setTimeout(() => { if (seq === fetchModelsSeq) MK.setButtonState(fetchModelsBtn, 'idle'); }, 2000);
    } catch (_) {
      if (seq === fetchModelsSeq) {
        MK.setButtonState(fetchModelsBtn, 'idle');
        apiTestMsg.textContent = '拉取模型失败，请确认本地后端在线。'; apiTestMsg.className = 'api-test-msg err';
      }
    } finally {
      if (seq === fetchModelsSeq) fetchModelsBtn.disabled = false;
    }
  });

  testApiBtn.addEventListener('click', async () => {
    const prov = setProvider.value;
    const seq = ++testApiSeq;
    stashCurrentProviderDraft(prov);
    testApiBtn.disabled = true;
    MK.setButtonState(testApiBtn, 'loading');
    apiTestMsg.textContent = '正在测试真实 API 链路…'; apiTestMsg.className = 'api-test-msg';
    try {
      const resp = await fetch('/api/online/test', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildProviderPayload(prov))
      });
      const data = await resp.json();
      if (seq !== testApiSeq) return;
      if (data && Array.isArray(data.models) && data.models.length) {
        state.presets[prov] = data.models;
        if (prov === 'custom') state.settings.customModelsCache = data.models.slice(0, 60);
      }
      if (setProvider.value === prov) {
        if (data && data.ok) {
          // 测试链路通过后自动落盘并同步至主浮窗，彻底消除“测试通过但直接关窗未保存”的踩坑
          apiTestMsg.textContent = (data.message || '测试通过') + ' 正在自动保存同步…';
          apiTestMsg.className = 'api-test-msg ok';
          await saveCurrentSettings();
          if (seq === testApiSeq && setProvider.value === prov) {
            apiTestMsg.textContent = (data.message || '测试通过') + ' 已自动保存并生效！';
            apiTestMsg.className = 'api-test-msg ok';
          }
        } else {
          if (data && data.suggestedModel) {
            const meta = PROVIDER_META[prov];
            if (meta) {
              state.settings[meta.modelField] = data.suggestedModel;
              renderProviderFields(prov, data.models || state.presets[prov]);
              setModel.value = data.suggestedModel;
              if (setModelSelect) {
                setModelSelect.value = data.suggestedModel;
                syncAppleSelectDisplay(setModelSelect);
              }
            }
            apiTestMsg.textContent = `${data.message || '模型不可用'} 已为您自动填入推荐模型「${data.suggestedModel}」，请直接再点一次「测试链路」即可生效！`;
            apiTestMsg.className = 'api-test-msg err';
          } else {
            apiTestMsg.textContent = (data && data.message) || '测试失败';
            apiTestMsg.className = 'api-test-msg err';
          }
        }
      }
      MK.setButtonState(testApiBtn, data.ok ? 'done' : 'idle');
      setTimeout(() => { if (seq === testApiSeq) MK.setButtonState(testApiBtn, 'idle'); }, 2400);
    } catch (_) {
      if (seq === testApiSeq) {
        postHost('ensure-backend');
        MK.setButtonState(testApiBtn, 'idle');
        apiTestMsg.textContent = '本地后端正在唤醒，请 2 秒后重试…'; apiTestMsg.className = 'api-test-msg err';
      }
    } finally {
      if (seq === testApiSeq) testApiBtn.disabled = false;
    }
  });

  saveSettingsBtn.addEventListener('click', saveCurrentSettings);

  // 术语记忆库设置交互事件绑定
  if (setGlossaryEnabled) {
    setGlossaryEnabled.addEventListener('change', () => {
      persistGlossaryPatch({ enabled: setGlossaryEnabled.checked }, setGlossaryEnabled.checked ? '已开启术语记忆库自动纠正' : '已暂停术语记忆库纠错');
    });
  }
  if (setGlossaryHotwords) {
    setGlossaryHotwords.addEventListener('change', () => {
      persistGlossaryPatch({ autoInjectHotwords: setGlossaryHotwords.checked }, setGlossaryHotwords.checked ? '已开启 Faster-Whisper 热词注入' : '已关闭热词前置注入');
    });
  }
  if (glossaryTestBtn) glossaryTestBtn.addEventListener('click', runGlossarySandboxTest);
  if (glossaryTestInput) {
    glossaryTestInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); runGlossarySandboxTest(); }
    });
  }
  if (glossaryAddBtn) glossaryAddBtn.addEventListener('click', () => openGlossaryEditor(null));
  if (glEditCancelBtn) glEditCancelBtn.addEventListener('click', () => { if (glossaryEditor) glossaryEditor.hidden = true; });
  if (glossaryResetBtn) {
    glossaryResetBtn.addEventListener('click', async () => {
      await persistGlossaryPatch({ reset: true }, '已恢复默认高价值术语词库');
      if (glossaryEditor) glossaryEditor.hidden = true;
    });
  }
  if (glEditSaveBtn) {
    glEditSaveBtn.addEventListener('click', async () => {
      const canonical = glEditCanonical.value.trim().slice(0, 48);
      if (!canonical) {
        if (settingsSaveMsg) settingsSaveMsg.textContent = '请填写术语的正确写法';
        return;
      }
      const splitList = s => String(s || '').split(/[,，;\n|]+/).map(x => x.trim()).filter(Boolean);
      const editId = glEditId.value.trim();
      const nextEntries = (state.glossary.entries || []).map(x => ({ ...x }));
      const idx = editId ? nextEntries.findIndex(x => x.id === editId) : -1;
      const prev = idx >= 0 ? nextEntries[idx] : null;
      const payload = {
        ...(prev || {}),
        id: editId || ('usr_' + Date.now().toString(36)),
        canonical,
        aliases: splitList(glEditAliases.value),
        contextWords: splitList(glEditContext.value),
        blacklist: splitList(glEditBlacklist.value),
        enabled: prev ? (prev.enabled !== false) : true,
        origin: prev ? (prev.origin || 'user') : 'user',
        userModified: true
      };
      if (idx >= 0) {
        nextEntries[idx] = payload;
      } else {
        nextEntries.unshift(payload);
      }
      const ok = await persistGlossaryPatch({ entries: nextEntries }, `已保存术语「${canonical}」`);
      if (ok && glossaryEditor) glossaryEditor.hidden = true;
    });
  }
  let pendingDelGlossaryId = '';
  let pendingDelGlossaryUntil = 0;
  if (glossaryList) {
    glossaryList.addEventListener('click', async e => {
      const row = e.target.closest('.glossary-item');
      if (!row) return;
      const id = row.dataset.id || '';
      const entries = (state.glossary.entries || []).map(x => ({ ...x }));
      const idx = entries.findIndex(x => x.id === id);
      if (idx < 0) return;
      if (e.target.closest('.js-gl-toggle')) {
        entries[idx].enabled = !entries[idx].enabled;
        await persistGlossaryPatch({ entries }, entries[idx].enabled ? `已启用「${entries[idx].canonical}」` : `已停用「${entries[idx].canonical}」`);
      } else if (e.target.closest('.js-gl-edit')) {
        openGlossaryEditor(entries[idx]);
      } else if (e.target.closest('.js-gl-del')) {
        const delBtn = e.target.closest('.js-gl-del');
        const now = Date.now();
        if (pendingDelGlossaryId !== id || now > pendingDelGlossaryUntil) {
          pendingDelGlossaryId = id;
          pendingDelGlossaryUntil = now + 4000;
          delBtn.textContent = '确认?';
          setTimeout(() => { if (Date.now() >= pendingDelGlossaryUntil && delBtn.isConnected) delBtn.textContent = '删'; }, 4100);
          return;
        }
        pendingDelGlossaryId = '';
        pendingDelGlossaryUntil = 0;
        const removed = entries.splice(idx, 1)[0];
        await persistGlossaryPatch({ entries }, `已删除术语「${removed.canonical}」`);
      }
    });
  }

  function restoreOriginalInput() {
    if (!state.lastSource || !entryInput) return;
    cancelActiveRequest(false);
    entryInput.value = state.lastSource;
    autoResizeInput();
    entryInput.focus();
  }

  function clearAll() {
    if (!isMainView) return;
    closeAppleMenu(false);
    cancelActiveRequest(false);
    resetVoiceUtteranceState();
    if (state.recording) stopRecording(false);
    entryInput.value = ''; autoResizeInput();
    state.currentResult = null;
    resultPanel.hidden = true;
    if (card) card.classList.remove('has-result-open');
    if (window.V7Hub && window.V7Hub.onClearAll) window.V7Hub.onClearAll();
    MK.smoothShow(quickSamples);
    hideStatus();
    entryInput.focus();
    notifyHostResize();
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (globalEditContextMenu && !globalEditContextMenu.hidden) { closeGlobalEditContextMenu(true); return; }
      if (potatoContextMenu && !potatoContextMenu.hidden) { closePotatoContextMenu(true); return; }
      if (appleMenuPopover && !appleMenuPopover.hidden) { closeAppleMenu(true); return; }
      if (addSampleBackdrop && !addSampleBackdrop.hidden) { MK.smoothHide(addSampleBackdrop); return; }
      if (isSettingsView) { closeSettingsWindow(); return; }
      if (isHistoryView) { closeHistoryWindow(); return; }
      if (refBackdrop && !refBackdrop.hidden) { MK.smoothHide(refBackdrop); return; }
      if (settingsModalWrap && !settingsModalWrap.hidden) { closeSettingsWindow(); return; }
      if (historyModalWrap && !historyModalWrap.hidden) { closeHistoryWindow(); return; }
      if (state.recording) {
        if (state.voice.livePartial || state.voice.speechActive || state.voice.utteranceStack.length > 0) {
          discardCurrentOrLastUtterance();
        } else {
          stopRecording(false);
        }
        return;
      }
      if (state.busy) { cancelActiveRequest(true); return; }
    }
    if (!isMainView) return;
    // 模态框或弹窗开启时屏蔽主窗全局快捷键，防误清空底层主窗
    const anyModalOpen = (settingsModalWrap && !settingsModalWrap.hidden) ||
      (historyModalWrap && !historyModalWrap.hidden) ||
      (addSampleBackdrop && !addSampleBackdrop.hidden) ||
      (refBackdrop && !refBackdrop.hidden);
    if (anyModalOpen) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (!ctrl) return;
    const k = e.key.toLowerCase();
    if (e.shiftKey && k === 'c' && state.currentResult && !resultPanel.hidden) { e.preventDefault(); copyTextToClipboard(state.currentResult.body, false); }
    else if (e.shiftKey && k === 'e') { e.preventDefault(); restoreOriginalInput(); }
    else if (e.shiftKey && k === 'd') { e.preventDefault(); toggleRecording(); }
    else if (!e.shiftKey && k === 'r' && !sourceBtn.hidden) { e.preventDefault(); openReferences(); }
    else if (!e.shiftKey && k === 'n') { e.preventDefault(); clearAll(); }
  });

  // 全局异常兜底：避免单点未捕获异常将按钮或语音状态机锁死
  window.addEventListener('unhandledrejection', () => {
    if (state.voice && (state.voice.actionState === 'stopping' || state.voice.actionState === 'discarding')) {
      state.voice.actionState = state.recording ? 'listening' : 'idle';
      updateDiscardBtnState();
    }
  });

  // 暴露干净协作桥供 v7-features.js 模块联动（零重复定义）
  window.V7AppBridge = {
    isMainView,
    isSettingsView,
    isHistoryView,
    getState: () => state,
    notifyHostResize,
    showStatus,
    showGlobalToast,
    openSettingsWindow,
    switchSettingsTab,
    loadGlossaryFromServer,
    renderGlossaryPanel,
    submitInput,
    renderResult,
    copyTextToClipboard,
    escapeHtml,
    safeHttpUrl
  };

  bootstrap();
})();
