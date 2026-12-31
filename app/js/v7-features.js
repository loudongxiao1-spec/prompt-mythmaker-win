// （土豆姐版）提示词翻译器 v7.0 · 科普指南、个人常用库、单行融合补充框与非阻塞习惯捕获模块
(function () {
  'use strict';

  const B = window.V7AppBridge;
  if (!B) return;

  const esc = B.escapeHtml || (s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  // ==================== 状态 ====================
  const v7 = {
    guide: null,
    guideFilter: 'all',
    snippets: {
      enabled: true,
      supplementBarTitle: '还需要补充什么？',
      supplementBarMode: 'both',
      supplementClickAction: 'append',
      entries: []
    },
    snippetPosFilter: 'all',
    draftSnippetIds: new Set(),
    postAppliedIds: new Set(),
    currentCoreBody: '',
    currentDisposition: 'rewritten',
    isBulkPaste: false,
    habits: { enabled: true, proactiveTipsEnabled: true, pendingCount: 0, suggestions: [], proactiveSuggestion: null },
    activePillSug: null,
    pillTimer: 0,
    pillRemainMs: 12000,
    pillTickStart: 0,
    preDebounce: 0,
    moreAnchorPhase: ''
  };

  // ==================== DOM 引用 ====================
  const $ = id => document.getElementById(id);
  const card = $('translatorCard');
  const entryInput = $('entryInput');
  const attachedHabitsBadge = $('attachedHabitsBadge');
  const preSupplementBar = $('preSupplementBar');
  const preSupplementTitle = $('preSupplementTitle');
  const preSupplementChips = $('preSupplementChips');
  const preSupplementMoreBtn = $('preSupplementMoreBtn');
  const preSupplementEditBtn = $('preSupplementEditBtn');
  const postSupplementTitle = $('postSupplementTitle');
  const postSupplementChips = $('postSupplementChips');
  const postSupplementMoreBtn = $('postSupplementMoreBtn');
  const postSupplementEditBtn = $('postSupplementEditBtn');
  const auxRetranslateBlendBtn = $('auxRetranslateBlendBtn');
  const supplementMorePopover = $('supplementMorePopover');
  const supplementQuickEditor = $('supplementQuickEditor');
  const sqeTitleInput = $('sqeTitleInput');
  const sqeNewName = $('sqeNewName');
  const sqeNewPos = $('sqeNewPos');
  const sqeNewContent = $('sqeNewContent');
  const sqeSaveBtn = $('sqeSaveBtn');
  const sqeManageBtn = $('sqeManageBtn');
  const sqeCloseBtn = $('sqeCloseBtn');

  const habitSuggestPill = $('habitSuggestPill');
  const habitPillText = $('habitPillText');
  const habitAcceptBtn = $('habitAcceptBtn');
  const habitEditBtn = $('habitEditBtn');
  const habitIgnoreBtn = $('habitIgnoreBtn');
  const habitDismissBtn = $('habitDismissBtn');
  const habitInlineEditor = $('habitInlineEditor');
  const habitEditMainInput = $('habitEditMainInput');
  const habitEditAliasInput = $('habitEditAliasInput');
  const habitEditSaveBtn = $('habitEditSaveBtn');
  const habitEditCancelBtn = $('habitEditCancelBtn');
  const habitTimerFill = $('habitTimerFill');
  const settingsHabitDot = $('settingsHabitDot');

  // 设置窗 DOM
  const openModelGuideBtn = $('openModelGuideBtn');
  const closeModelGuideBtn = $('closeModelGuideBtn');
  const modelGuideView = $('modelGuideView');
  const modelFormWrap = $('modelFormWrap');
  const guideFilterPills = $('guideFilterPills');
  const guideDisclaimer = $('guideDisclaimer');
  const modelGuideList = $('modelGuideList');
  const providerQuickTipBanner = $('providerQuickTipBanner');

  const tabHabitsBadge = $('tabHabitsBadge');
  const inboxCountBadge = $('inboxCountBadge');
  const snippetsSubTabs = $('snippetsSubTabs');
  const setSnippetsEnabled = $('setSnippetsEnabled');
  const snippetsPosFilters = $('snippetsPosFilters');
  const snippetsList = $('snippetsList');
  const snippetAddBtn = $('snippetAddBtn');
  const snippetEditor = $('snippetEditor');
  const snEditId = $('snEditId');
  const snEditTitle = $('snEditTitle');
  const snEditChip = $('snEditChip');
  const snEditPos = $('snEditPos');
  const snEditStage = $('snEditStage');
  const snAnchorRow = $('snAnchorRow');
  const snEditAnchor = $('snEditAnchor');
  const snEditFallback = $('snEditFallback');
  const snEditContent = $('snEditContent');
  const snEditAuto = $('snEditAuto');
  const snEditShowChip = $('snEditShowChip');
  const snEditCancelBtn = $('snEditCancelBtn');
  const snEditSaveBtn = $('snEditSaveBtn');
  const setSupplementBarMode = $('setSupplementBarMode');
  const setSupplementBarTitle = $('setSupplementBarTitle');
  const setSupplementClickAction = $('setSupplementClickAction');
  const saveSupplementBarBtn = $('saveSupplementBarBtn');
  const snippetsResetBtn = $('snippetsResetBtn');
  const snippetsSaveMsg = $('snippetsSaveMsg');
  const snippetsSyncOnlineBtn = $('snippetsSyncOnlineBtn');
  const snippetsImportBtn = $('snippetsImportBtn');
  const snippetsImportFile = $('snippetsImportFile');

  const setHabitsEnabled = $('setHabitsEnabled');
  const setHabitsProactive = $('setHabitsProactive');
  const habitInboxSummary = $('habitInboxSummary');
  const habitRefreshBtn = $('habitRefreshBtn');
  const habitClearAllBtn = $('habitClearAllBtn');
  const habitInboxList = $('habitInboxList');

  const glossarySearchInput = $('glossarySearchInput');
  const glossaryCatFilter = $('glossaryCatFilter');
  const glossarySyncOnlineBtn = $('glossarySyncOnlineBtn');
  const glossaryImportBtn = $('glossaryImportBtn');
  const glossaryImportFile = $('glossaryImportFile');

  // ==================== 工具：动态计算附属条高度，死守宿主 786px 天花板 ====================
  function updateAuxHeightBudget() {
    if (!card) return;
    let extra = 0;
    for (const id of ['danmakuBar', 'statusBanner', 'preSupplementBar', 'habitSuggestPill', 'supplementQuickEditor']) {
      const el = $(id);
      if (el && !el.hidden) extra += (el.offsetHeight || 38) + 6;
    }
    card.style.setProperty('--aux-bars-h', `${Math.min(260, extra)}px`);
  }

  function maxChipsByWidth() {
    const w = (B.getState().settings && B.getState().settings.windowWidthPreset) || 'standard';
    if (w === 'compact') return 3;
    if (w === 'wide') return 5;
    return 4;
  }

  function posPrefixGlyph(pos) {
    if (pos === 'prefix') return '↑';
    if (pos === 'anchor') return '◈';
    return '↓';
  }

  // ==================== 模块 1：科普指南与 1 行防踩坑提示 ====================
  async function loadModelGuide() {
    try {
      const r = await fetch('/api/guide/models');
      const d = await r.json();
      if (r.ok && d && Array.isArray(d.providers)) {
        v7.guide = d;
        const provSel = $('setProvider');
        updateProviderQuickTip(provSel ? provSel.value : 'deepseek');
        renderModelGuide();
      }
    } catch (_) {}
  }

  function updateProviderQuickTip(prov) {
    if (!providerQuickTipBanner || !v7.guide) return;
    const item = (v7.guide.providers || []).find(p => p.id === prov);
    providerQuickTipBanner.textContent = item && item.quickTip ? `💡 ${item.quickTip}` : '';
  }

  function renderModelGuide() {
    if (!modelGuideList || !v7.guide) return;
    if (guideDisclaimer) guideDisclaimer.textContent = `${v7.guide.disclaimer || ''}（最后核验：${v7.guide.lastUpdated || '2026-12-31'}）`;
    const list = (v7.guide.providers || []).filter(p => {
      if (v7.guideFilter === 'cn') return p.regions && p.regions.mainlandCN === 'supported';
      if (v7.guideFilter === 'hk') return p.regions && (p.regions.hongKong === 'supported' || p.regions.hongKong === 'endpoint_split');
      return true;
    });
    modelGuideList.innerHTML = list.map(p => {
      const bill = p.billing || {};
      const badge = bill.verificationStatus === 'verified'
        ? '<span class="guide-badge ok">已实测核验</span>'
        : '<span class="guide-badge pending">价格/限额：待验证</span>';
      const chs = (p.channels || []).map(c => {
        const hkTxt = c.hongKong === 'supported' ? '香港可用' : (c.hongKong === 'endpoint_split' ? '分站隔离' : '官方列表不含香港');
        return `<li><strong>${esc(c.name)}</strong>（${hkTxt}）：${esc(c.note)}</li>`;
      }).join('');
      const errs = (p.commonErrors || []).map(er => `<div><b>${esc(er.code)}</b>：${esc(er.cause)} → ${esc(er.fix)}</div>`).join('');
      const links = (p.officialUrls || []).map(l => {
        const safeUrl = (B && typeof B.safeHttpUrl === 'function') ? B.safeHttpUrl(l.url) : (/^https?:\/\//i.test(String(l.url || '').trim()) ? String(l.url).trim() : '#');
        return `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`;
      }).join('');
      return `
        <article class="guide-card">
          <div class="guide-card-head">
            <strong>${esc(p.name)}</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="guide-badge">${esc(p.shortTag || '')}</span>
              ${badge}
            </div>
          </div>
          <ul class="guide-ch-list">${chs}</ul>
          <div class="guide-err-box">
            <div><b>计费与边界：</b>${esc(bill.freeTier || '')} ${esc(bill.verificationNote || '')}</div>
            ${errs}
          </div>
          ${links ? `<div class="guide-links">${links}</div>` : ''}
        </article>`;
    }).join('');
  }

  if (openModelGuideBtn && modelGuideView && modelFormWrap) {
    openModelGuideBtn.addEventListener('click', () => {
      const opening = modelGuideView.hidden;
      modelGuideView.hidden = !opening;
      modelFormWrap.hidden = opening;
      openModelGuideBtn.textContent = opening ? '← 返回模型设置' : '地区与科普指南 ↗';
      if (opening && !v7.guide) loadModelGuide();
      else if (opening) renderModelGuide();
    });
  }
  if (closeModelGuideBtn && modelGuideView && modelFormWrap) {
    closeModelGuideBtn.addEventListener('click', () => {
      modelGuideView.hidden = true;
      modelFormWrap.hidden = false;
      if (openModelGuideBtn) openModelGuideBtn.textContent = '地区与科普指南 ↗';
    });
  }
  if (guideFilterPills) {
    guideFilterPills.addEventListener('click', e => {
      const btn = e.target.closest('.tab-chip');
      if (!btn) return;
      v7.guideFilter = btn.dataset.gf || 'all';
      guideFilterPills.querySelectorAll('.tab-chip').forEach(b => b.classList.toggle('active', b === btn));
      renderModelGuide();
    });
  }

  // ==================== 模块 2：个人常用库 + 单行融合补充提示框 ====================
  async function loadSnippetsFromServer() {
    try {
      const r = await fetch('/api/snippets');
      const d = await r.json();
      if (r.ok && d && Array.isArray(d.entries)) {
        v7.snippets = d;
        renderMainSupplementBars();
        renderSettingsSnippetsUI();
      }
    } catch (_) {}
  }

  function updateAttachedBadge() {
    if (!attachedHabitsBadge) return;
    const cnt = v7.draftSnippetIds.size;
    attachedHabitsBadge.hidden = cnt === 0;
    if (cnt > 0) attachedHabitsBadge.textContent = `✓ 已挂载 ${cnt} 项补充习惯（不污染原话）`;
  }

  function getChipEligibleEntries() {
    return (v7.snippets.entries || []).filter(e => e.enabled && e.showAsChip);
  }

  function renderChipsInto(container, moreBtn, phase) {
    if (!container) return;
    const items = getChipEligibleEntries();
    const limit = maxChipsByWidth();
    const shown = items.slice(0, limit);
    const rest = items.slice(limit);
    const activeSet = phase === 'pre' ? v7.draftSnippetIds : v7.postAppliedIds;

    container.innerHTML = shown.map(e => {
      const isAct = activeSet.has(e.id);
      const label = `${isAct ? '✓ ' : posPrefixGlyph(e.position) + ' '}${e.chipLabel || e.title}`;
      return `<button type="button" class="aux-chip ${isAct ? 'active' : ''}" data-sid="${esc(e.id)}" data-phase="${phase}" title="${esc(e.title)}：${esc(e.content)}">${esc(label)}</button>`;
    }).join('');

    if (moreBtn) {
      moreBtn.hidden = rest.length === 0;
      moreBtn.textContent = `+${rest.length} ▾`;
    }
  }

  function renderMainSupplementBars() {
    if (!B.isMainView) return;
    const barTitle = v7.snippets.supplementBarTitle || '还需要补充什么？';
    if (preSupplementTitle) preSupplementTitle.textContent = barTitle;
    if (postSupplementTitle) postSupplementTitle.textContent = barTitle;

    const mode = v7.snippets.supplementBarMode || 'both';
    const st = B.getState();
    const hasResult = Boolean(st.currentResult && !$('resultPanel').hidden);
    const hasInput = Boolean(entryInput && entryInput.value.trim().length >= 4);

    // 互斥原则：录音中、翻译中、已有结果时，阶段 A 强制隐藏，绝不同时出现双条！
    if (preSupplementBar) {
      const showPre = (mode === 'both') && !st.recording && !st.busy && !hasResult && hasInput && getChipEligibleEntries().length > 0;
      preSupplementBar.hidden = !showPre;
      if (showPre) renderChipsInto(preSupplementChips, preSupplementMoreBtn, 'pre');
    }
    if (hasResult) {
      renderChipsInto(postSupplementChips, postSupplementMoreBtn, 'post');
    }
    updateAttachedBadge();
    updateAuxHeightBudget();
    B.notifyHostResize();
  }

  async function handleSupplementChipClick(sid, phase) {
    const entry = (v7.snippets.entries || []).find(e => e.id === sid);
    if (!entry) return;
    if (supplementMorePopover) supplementMorePopover.hidden = true;

    if (phase === 'pre') {
      // 阶段 A：绝不污染 #entryInput，只挂载 ID 并点亮 ✓
      if (v7.draftSnippetIds.has(sid)) v7.draftSnippetIds.delete(sid);
      else v7.draftSnippetIds.add(sid);
      renderMainSupplementBars();
      return;
    }

    // 阶段 B：无损直追或撤销，并同步剪贴板与亮起 ↻ 重译融入
    const st = B.getState();
    if (!st.currentResult) return;
    if (v7.postAppliedIds.has(sid)) v7.postAppliedIds.delete(sid);
    else v7.postAppliedIds.add(sid);

    if (v7.snippets.supplementClickAction === 'retranslate' && v7.postAppliedIds.has(sid)) {
      v7.draftSnippetIds = new Set(v7.postAppliedIds);
      B.submitInput(st.lastSource, { isRetranslate: true });
      return;
    }

    const coreBody = v7.currentCoreBody || st.currentResult.coreBody || st.currentResult.body;
    const allIds = (v7.snippets.entries || []).map(x => x.id);
    const excluded = allIds.filter(id => !v7.postAppliedIds.has(id));
    try {
      const r = await fetch('/api/snippets/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coreBody,
          selectedIds: Array.from(v7.postAppliedIds),
          excludedIds: excluded,
          disposition: v7.currentDisposition,
          includeAuto: false,
          bumpUsage: true
        })
      });
      const d = await r.json();
      if (r.ok && d && d.ok) {
        st.currentResult.body = d.finalBody;
        st.currentResult.coreBody = d.coreBody;
        st.currentResult.appliedSnippetIds = d.appliedIds || [];
        const resultContent = $('resultContent');
        if (resultContent) {
          B.renderResult(st.currentResult, $('resultMeta') ? $('resultMeta').textContent : '已补充常用语', st.lastSource, 0);
        }
        if (auxRetranslateBlendBtn) auxRetranslateBlendBtn.hidden = false;
        if (st.settings.autoCopy && st.currentResult.disposition !== 'clarification') {
          await B.copyTextToClipboard(d.finalBody, true);
        }
      }
    } catch (_) {}
  }

  function toggleMorePopover(phase) {
    if (!supplementMorePopover) return;
    if (!supplementMorePopover.hidden && v7.moreAnchorPhase === phase) {
      supplementMorePopover.hidden = true;
      return;
    }
    const items = getChipEligibleEntries().slice(maxChipsByWidth());
    if (!items.length) { supplementMorePopover.hidden = true; return; }
    v7.moreAnchorPhase = phase;
    const activeSet = phase === 'pre' ? v7.draftSnippetIds : v7.postAppliedIds;
    supplementMorePopover.innerHTML = items.map(e => {
      const isAct = activeSet.has(e.id);
      return `<button type="button" class="aux-chip ${isAct ? 'active' : ''}" data-sid="${esc(e.id)}" data-phase="${phase}" title="${esc(e.content)}">${esc((isAct ? '✓ ' : posPrefixGlyph(e.position) + ' ') + (e.chipLabel || e.title))}</button>`;
    }).join('');
    supplementMorePopover.hidden = false;
    B.notifyHostResize();
  }

  function toggleQuickEditor() {
    if (!supplementQuickEditor) return;
    const willOpen = supplementQuickEditor.hidden;
    supplementQuickEditor.hidden = !willOpen;
    if (willOpen) {
      if (sqeTitleInput) sqeTitleInput.value = v7.snippets.supplementBarTitle || '还需要补充什么？';
      if (sqeNewName) sqeNewName.value = '';
      if (sqeNewContent) sqeNewContent.value = '';
    }
    updateAuxHeightBudget();
    B.notifyHostResize();
  }

  if (B.isMainView) {
    for (const box of [preSupplementChips, postSupplementChips, supplementMorePopover]) {
      if (box) {
        box.addEventListener('click', e => {
          const btn = e.target.closest('.aux-chip');
          if (btn && btn.dataset.sid) handleSupplementChipClick(btn.dataset.sid, btn.dataset.phase || 'post');
        });
      }
    }
    if (preSupplementMoreBtn) preSupplementMoreBtn.addEventListener('click', () => toggleMorePopover('pre'));
    if (postSupplementMoreBtn) postSupplementMoreBtn.addEventListener('click', () => toggleMorePopover('post'));
    if (preSupplementEditBtn) preSupplementEditBtn.addEventListener('click', toggleQuickEditor);
    if (postSupplementEditBtn) postSupplementEditBtn.addEventListener('click', toggleQuickEditor);
    if (sqeCloseBtn) sqeCloseBtn.addEventListener('click', () => { supplementQuickEditor.hidden = true; updateAuxHeightBudget(); B.notifyHostResize(); });
    if (sqeManageBtn) sqeManageBtn.addEventListener('click', () => {
      supplementQuickEditor.hidden = true;
      B.openSettingsWindow('snippets');
    });
    if (sqeSaveBtn) {
      sqeSaveBtn.addEventListener('click', async () => {
        const nextTitle = (sqeTitleInput && sqeTitleInput.value.trim()) || v7.snippets.supplementBarTitle || '还需要补充什么？';
        const newName = sqeNewName ? sqeNewName.value.trim() : '';
        const newBody = sqeNewContent ? sqeNewContent.value.trim() : '';
        const entries = (v7.snippets.entries || []).map(x => ({ ...x }));
        if (newName && newBody) {
          entries.unshift({
            id: 'usr_snp_' + Date.now().toString(36),
            title: newName,
            chipLabel: newName.slice(0, 10),
            content: newBody,
            position: (sqeNewPos && sqeNewPos.value) || 'suffix',
            injectStage: 'post_append',
            autoInsert: false,
            enabled: true,
            showAsChip: true,
            origin: 'user',
            userModified: true
          });
        }
        const resp = await fetch('/api/snippets', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ supplementBarTitle: nextTitle, entries })
        });
        const d = await resp.json().catch(() => ({}));
        if (resp.ok && d.ok) {
          v7.snippets = d;
          supplementQuickEditor.hidden = true;
          renderMainSupplementBars();
          B.showGlobalToast(newName && newBody ? `已更新标题并新增「${newName}」` : '已更新补充框标题', false);
        }
      });
    }
    if (auxRetranslateBlendBtn) {
      auxRetranslateBlendBtn.addEventListener('click', e => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        const st = B.getState();
        if (!st.lastSource) return;
        v7.draftSnippetIds = new Set(v7.postAppliedIds);
        auxRetranslateBlendBtn.hidden = true;
        B.submitInput(st.lastSource, { isRetranslate: true });
      });
    }
    // Esc 一键关闭向上浮层与快编抽屉
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (supplementMorePopover && !supplementMorePopover.hidden) {
        supplementMorePopover.hidden = true;
        updateAuxHeightBudget();
      }
      if (supplementQuickEditor && !supplementQuickEditor.hidden) {
        supplementQuickEditor.hidden = true;
        updateAuxHeightBudget();
      }
    });
    if (entryInput) {
      entryInput.addEventListener('paste', e => {
        const txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
        if (txt.length > 60) v7.isBulkPaste = true;
      });
      entryInput.addEventListener('input', () => {
        clearTimeout(v7.preDebounce);
        v7.preDebounce = setTimeout(renderMainSupplementBars, 520);
      });
    }
  }

  // ==================== 模块 3：任务七 34px 非阻塞内联微胶囊（12秒自动归档） ====================
  function updateHabitBadges(count) {
    const n = Number(count || 0);
    if (settingsHabitDot) settingsHabitDot.hidden = n <= 0;
    if (tabHabitsBadge) { tabHabitsBadge.hidden = n <= 0; tabHabitsBadge.textContent = String(n); }
    if (inboxCountBadge) { inboxCountBadge.hidden = n <= 0; inboxCountBadge.textContent = String(n); }
  }

  function stopPillTimer() {
    if (v7.pillTimer) { clearTimeout(v7.pillTimer); v7.pillTimer = 0; }
  }

  function hideHabitPill() {
    stopPillTimer();
    v7.activePillSug = null;
    if (habitInlineEditor) habitInlineEditor.hidden = true;
    if (habitSuggestPill) habitSuggestPill.hidden = true;
    updateAuxHeightBudget();
    B.notifyHostResize();
  }

  function startPillCountdown(ms) {
    stopPillTimer();
    v7.pillRemainMs = ms;
    v7.pillTickStart = Date.now();
    if (habitTimerFill) {
      habitTimerFill.style.transition = 'none';
      habitTimerFill.style.transform = `scaleX(${Math.max(0, ms / 12000)})`;
      requestAnimationFrame(() => {
        if (!habitTimerFill) return;
        habitTimerFill.style.transition = `transform ${ms}ms linear`;
        habitTimerFill.style.transform = 'scaleX(0)';
      });
    }
    v7.pillTimer = setTimeout(() => {
      if (v7.activePillSug) {
        fetch('/api/habits/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: v7.activePillSug.id, action: 'archive' })
        }).catch(() => {});
      }
      hideHabitPill();
    }, ms);
  }

  async function pollHabitSuggestion(allowProactive) {
    try {
      const r = await fetch(`/api/habits/suggestions?proactive=${allowProactive ? '1' : '0'}`);
      const d = await r.json();
      if (!r.ok || !d.ok) return;
      v7.habits = d;
      updateHabitBadges(d.pendingCount || 0);
      renderHabitInboxUI();

      // 主窗仅在非录音、非 busy、且无 statusBanner 报错条时最多露出 1 条 34px 微胶囊
      const st = B.getState();
      const statusOpen = $('statusBanner') && !$('statusBanner').hidden;
      if (B.isMainView && allowProactive && d.proactiveSuggestion && !st.recording && !st.busy && !statusOpen && habitSuggestPill) {
        const sug = d.proactiveSuggestion;
        v7.activePillSug = sug;
        const isTerm = sug.kind === 'glossary_term';
        const extraCnt = Math.max(0, (d.pendingCount || 1) - 1);
        const moreTag = extraCnt > 0 ? ` (+${extraCnt})` : '';
        if (habitPillText) {
          habitPillText.textContent = isTerm
            ? `✦ 发现高频术语「${sug.display}」(${sug.reason})${moreTag}`
            : `✦ 发现固定习惯「${sug.display.slice(0, 18)}${sug.display.length > 18 ? '…' : ''}」${moreTag}`;
        }
        if (habitAcceptBtn) habitAcceptBtn.textContent = isTerm ? '+ 加入记忆库' : '+ 固定至常用库';
        if (habitInlineEditor) habitInlineEditor.hidden = true;
        habitSuggestPill.hidden = false;
        fetch('/api/habits/shown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sug.id }) }).catch(() => {});
        startPillCountdown(12000);
        updateAuxHeightBudget();
        B.notifyHostResize();
      }
    } catch (_) {}
  }

  if (habitSuggestPill) {
    habitSuggestPill.addEventListener('mouseenter', () => {
      if (!v7.pillTimer) return;
      const elapsed = Date.now() - v7.pillTickStart;
      v7.pillRemainMs = Math.max(2000, v7.pillRemainMs - elapsed);
      stopPillTimer();
      if (habitTimerFill) {
        habitTimerFill.style.transition = 'none';
        habitTimerFill.style.transform = `scaleX(${Math.max(0, v7.pillRemainMs / 12000)})`;
      }
    });
    habitSuggestPill.addEventListener('mouseleave', () => {
      if (v7.activePillSug && (!habitInlineEditor || habitInlineEditor.hidden)) startPillCountdown(v7.pillRemainMs);
    });
  }
  if (habitDismissBtn) habitDismissBtn.addEventListener('click', hideHabitPill);
  if (habitIgnoreBtn) {
    habitIgnoreBtn.addEventListener('click', async () => {
      if (!v7.activePillSug) return;
      await fetch('/api/habits/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: v7.activePillSug.id, action: 'ignore_forever' })
      }).catch(() => {});
      hideHabitPill();
      pollHabitSuggestion(false);
    });
  }
  if (habitAcceptBtn) {
    habitAcceptBtn.addEventListener('click', async () => {
      if (!v7.activePillSug) return;
      const sug = v7.activePillSug;
      const act = sug.kind === 'glossary_term' ? 'accept_glossary' : 'accept_snippet';
      const r = await fetch('/api/habits/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sug.id, action: act })
      });
      const d = await r.json().catch(() => ({}));
      hideHabitPill();
      if (r.ok && d.ok) {
        B.showGlobalToast(d.message || '已保存至个人库', false);
        loadSnippetsFromServer();
        pollHabitSuggestion(false);
      }
    });
  }
  if (habitEditBtn && habitInlineEditor) {
    habitEditBtn.addEventListener('click', () => {
      if (!v7.activePillSug) return;
      stopPillTimer();
      habitEditMainInput.value = v7.activePillSug.display || '';
      habitEditAliasInput.value = (v7.activePillSug.suggestedVariants || []).join(', ');
      habitEditAliasInput.hidden = v7.activePillSug.kind !== 'glossary_term';
      habitInlineEditor.hidden = false;
      updateAuxHeightBudget();
      B.notifyHostResize();
    });
  }
  if (habitEditCancelBtn && habitInlineEditor) {
    habitEditCancelBtn.addEventListener('click', () => {
      habitInlineEditor.hidden = true;
      startPillCountdown(6000);
      updateAuxHeightBudget();
      B.notifyHostResize();
    });
  }
  if (habitEditSaveBtn) {
    habitEditSaveBtn.addEventListener('click', async () => {
      if (!v7.activePillSug) return;
      const sug = v7.activePillSug;
      const mainVal = (habitEditMainInput.value || '').trim();
      if (!mainVal) return;
      const body = sug.kind === 'glossary_term'
        ? { id: sug.id, action: 'accept_glossary', canonical: mainVal, aliases: (habitEditAliasInput.value || '').split(/[,，;]+/).map(x => x.trim()).filter(Boolean) }
        : { id: sug.id, action: 'accept_snippet', title: mainVal.slice(0, 12), content: mainVal, position: 'suffix', autoInsert: true };
      const r = await fetch('/api/habits/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      hideHabitPill();
      if (r.ok && d.ok) {
        B.showGlobalToast(d.message || '已加入个人库', false);
        loadSnippetsFromServer();
        pollHabitSuggestion(false);
      }
    });
  }

  // ==================== 模块 4：独立设置窗「常用库与习惯」第 6 分页 + 词库同步导入 ====================
  function renderSettingsSnippetsUI() {
    if (!snippetsList) return;
    if (setSnippetsEnabled) setSnippetsEnabled.checked = v7.snippets.enabled !== false;
    if (setSupplementBarMode) setSupplementBarMode.value = v7.snippets.supplementBarMode || 'both';
    if (setSupplementBarTitle) setSupplementBarTitle.value = v7.snippets.supplementBarTitle || '还需要补充什么？';
    if (setSupplementClickAction) setSupplementClickAction.value = v7.snippets.supplementClickAction || 'append';

    const posLabels = { prefix: '开头', suffix: '结尾', anchor: '插槽', manual: '仅点选', cursor_insert: '填空' };
    const all = v7.snippets.entries || [];
    const list = all.filter(e => v7.snippetPosFilter === 'all' || e.position === v7.snippetPosFilter);
    if (!list.length) {
      snippetsList.innerHTML = '<div class="kpi-empty-mini">当前分类暂无条目，点击右上角「+ 新增条目」添加您的个人习惯</div>';
      return;
    }
    snippetsList.innerHTML = list.map((e, i) => `
      <div class="snippet-card-item ${e.enabled ? '' : 'disabled'}" data-id="${esc(e.id)}">
        <div class="snippet-row-top">
          <div class="snippet-row-title-wrap">
            <span class="snippet-pos-tag ${esc(e.position)}">${esc(posLabels[e.position] || e.position)}</span>
            <span class="snippet-title-txt" title="${esc(e.title)}">${esc(e.title)}</span>
            ${e.autoInsert ? '<span class="tier-badge-mem">自动追加</span>' : '<span class="tier-badge-com">按需点选</span>'}
          </div>
          <div class="snippet-ops">
            <button type="button" class="dock-btn js-sn-up" title="上移" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="dock-btn js-sn-down" title="下移" ${i === list.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="dock-btn js-sn-toggle">${e.enabled ? '停用' : '启用'}</button>
            <button type="button" class="dock-btn js-sn-edit">编辑</button>
            <button type="button" class="dock-btn danger-btn js-sn-del">删</button>
          </div>
        </div>
        <div class="snippet-preview-txt">${esc(e.content)}</div>
      </div>
    `).join('');
  }

  function renderHabitInboxUI() {
    if (!habitInboxList) return;
    if (setHabitsEnabled) setHabitsEnabled.checked = v7.habits.enabled !== false;
    if (setHabitsProactive) setHabitsProactive.checked = v7.habits.proactiveTipsEnabled !== false;
    const list = v7.habits.suggestions || [];
    if (habitInboxSummary) {
      habitInboxSummary.textContent = list.length ? `共 ${list.length} 条待确认的高频术语 / 语言习惯` : '暂无待确认的新术语或习惯（每段话结束后后台自动轻量化记录）';
    }
    if (!list.length) {
      habitInboxList.innerHTML = '<div class="kpi-empty-mini">当您跨多次对话提到新的英文专有名词或重复固定要求时，会自动沉淀在这里等您确认</div>';
      return;
    }
    habitInboxList.innerHTML = list.map(s => {
      const isTerm = s.kind === 'glossary_term';
      const vars = (s.suggestedVariants || []).length ? ` · 发现近似错词：${s.suggestedVariants.join(' / ')}` : '';
      return `
        <div class="inbox-card-item" data-id="${esc(s.id)}" data-kind="${esc(s.kind)}">
          <div class="snippet-row-top">
            <div class="snippet-row-title-wrap">
              <span class="snippet-pos-tag ${isTerm ? '' : 'suffix'}">${isTerm ? '专业术语' : '固定习惯'}</span>
              <span class="snippet-title-txt">${esc(s.display)}</span>
            </div>
            <div class="snippet-ops">
              <button type="button" class="dock-btn active-btn js-hb-accept">${isTerm ? '存入记忆库' : '加入常用库'}</button>
              <button type="button" class="dock-btn danger-btn js-hb-ignore">忽略</button>
            </div>
          </div>
          <div class="snippet-preview-txt">${esc(s.reason || '')}${esc(vars)} · 例句：${esc(s.sample || '')}</div>
        </div>`;
    }).join('');
  }

  async function saveSnippetsPatch(patch, toastMsg) {
    try {
      const r = await fetch('/api/snippets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { B.showGlobalToast((d && d.message) || '常用库保存失败', true); return false; }
      v7.snippets = d;
      renderSettingsSnippetsUI();
      renderMainSupplementBars();
      if (toastMsg) B.showGlobalToast(toastMsg, false);
      return true;
    } catch (_) {
      B.showGlobalToast('保存失败，请确认本地后端在线', true);
      return false;
    }
  }

  function openSnippetEditor(entry) {
    if (!snippetEditor) return;
    snEditId.value = entry ? entry.id : '';
    snEditTitle.value = entry ? entry.title : '';
    snEditChip.value = entry ? (entry.chipLabel || '') : '';
    snEditPos.value = entry ? (entry.position || 'suffix') : 'suffix';
    snEditStage.value = entry ? (entry.injectStage || 'post_append') : 'post_append';
    snEditAnchor.value = entry ? (entry.anchorPattern || '') : '';
    snEditFallback.value = entry ? (entry.anchorFallback || 'suffix') : 'suffix';
    snEditContent.value = entry ? entry.content : '';
    snEditAuto.checked = entry ? Boolean(entry.autoInsert) : true;
    snEditShowChip.checked = entry ? Boolean(entry.showAsChip) : true;
    if (snAnchorRow) snAnchorRow.hidden = snEditPos.value !== 'anchor';
    snippetEditor.hidden = false;
  }

  if (snippetsSubTabs) {
    snippetsSubTabs.addEventListener('click', e => {
      const btn = e.target.closest('.sub-seg-btn');
      if (!btn) return;
      const sub = btn.dataset.sub;
      snippetsSubTabs.querySelectorAll('.sub-seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.snippets-subpane').forEach(p => { p.hidden = p.dataset.subpane !== sub; });
      if (sub === 'inbox') pollHabitSuggestion(false);
    });
  }
  if (setSnippetsEnabled) setSnippetsEnabled.addEventListener('change', () => saveSnippetsPatch({ enabled: setSnippetsEnabled.checked }, setSnippetsEnabled.checked ? '已启用个人常用库' : '已暂停自动追加'));
  if (snippetsPosFilters) {
    snippetsPosFilters.addEventListener('click', e => {
      const btn = e.target.closest('.tab-chip');
      if (!btn) return;
      v7.snippetPosFilter = btn.dataset.pos || 'all';
      snippetsPosFilters.querySelectorAll('.tab-chip').forEach(b => b.classList.toggle('active', b === btn));
      renderSettingsSnippetsUI();
    });
  }
  if (snippetAddBtn) snippetAddBtn.addEventListener('click', () => openSnippetEditor(null));
  if (snEditCancelBtn) snEditCancelBtn.addEventListener('click', () => { if (snippetEditor) snippetEditor.hidden = true; });
  if (snEditPos) snEditPos.addEventListener('change', () => { if (snAnchorRow) snAnchorRow.hidden = snEditPos.value !== 'anchor'; });
  if (snEditSaveBtn) {
    snEditSaveBtn.addEventListener('click', async () => {
      const title = snEditTitle.value.trim();
      const content = snEditContent.value.trim();
      if (!title || !content) { B.showGlobalToast('请填写标题与正文内容', true); return; }
      const entries = (v7.snippets.entries || []).map(x => ({ ...x }));
      const eid = snEditId.value.trim();
      const item = {
        id: eid || ('usr_snp_' + Date.now().toString(36)),
        title,
        chipLabel: (snEditChip.value.trim() || title.slice(0, 8)).slice(0, 10),
        position: snEditPos.value,
        injectStage: snEditStage.value,
        anchorPattern: snEditAnchor.value.trim(),
        anchorFallback: snEditFallback.value,
        content,
        autoInsert: snEditAuto.checked,
        showAsChip: snEditShowChip.checked,
        enabled: true,
        origin: 'user',
        userModified: true
      };
      const idx = eid ? entries.findIndex(x => x.id === eid) : -1;
      if (idx >= 0) {
        item.sortOrder = entries[idx].sortOrder;
        item.enabled = entries[idx].enabled;
        entries[idx] = item;
      } else {
        item.sortOrder = 5;
        entries.unshift(item);
      }
      const ok = await saveSnippetsPatch({ entries }, `已保存「${title}」`);
      if (ok && snippetEditor) snippetEditor.hidden = true;
    });
  }
  if (snippetsList) {
    snippetsList.addEventListener('click', async e => {
      const cardEl = e.target.closest('.snippet-card-item');
      if (!cardEl) return;
      const id = cardEl.dataset.id;
      const entries = (v7.snippets.entries || []).map(x => ({ ...x }));
      const idx = entries.findIndex(x => x.id === id);
      if (idx < 0) return;
      if (e.target.closest('.js-sn-toggle')) {
        entries[idx].enabled = !entries[idx].enabled;
        await saveSnippetsPatch({ entries }, entries[idx].enabled ? '已启用该条目' : '已停用该条目');
      } else if (e.target.closest('.js-sn-edit')) {
        openSnippetEditor(entries[idx]);
      } else if (e.target.closest('.js-sn-del')) {
        const rm = entries.splice(idx, 1)[0];
        await saveSnippetsPatch({ entries }, `已删除「${rm.title}」`);
      } else if (e.target.closest('.js-sn-up') && idx > 0) {
        const tmp = entries[idx - 1]; entries[idx - 1] = entries[idx]; entries[idx] = tmp;
        entries.forEach((x, i) => { x.sortOrder = (i + 1) * 10; });
        await saveSnippetsPatch({ entries });
      } else if (e.target.closest('.js-sn-down') && idx < entries.length - 1) {
        const tmp = entries[idx + 1]; entries[idx + 1] = entries[idx]; entries[idx] = tmp;
        entries.forEach((x, i) => { x.sortOrder = (i + 1) * 10; });
        await saveSnippetsPatch({ entries });
      }
    });
  }
  if (saveSupplementBarBtn) {
    saveSupplementBarBtn.addEventListener('click', async () => {
      const ok = await saveSnippetsPatch({
        supplementBarMode: setSupplementBarMode.value,
        supplementBarTitle: setSupplementBarTitle.value.trim() || '还需要补充什么？',
        supplementClickAction: setSupplementClickAction.value
      }, '补充框配置已保存');
      if (ok && snippetsSaveMsg) { snippetsSaveMsg.textContent = '✓ 已保存并同步至主窗'; snippetsSaveMsg.className = 'api-test-msg ok'; }
    });
  }
  if (snippetsResetBtn) {
    snippetsResetBtn.addEventListener('click', () => saveSnippetsPatch({ reset: true }, '已恢复默认 8 条固定习惯模板'));
  }

  // 待确认习惯箱交互
  if (setHabitsEnabled) setHabitsEnabled.addEventListener('change', () => fetch('/api/habits/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: setHabitsEnabled.checked }) }).then(() => pollHabitSuggestion(false)));
  if (setHabitsProactive) setHabitsProactive.addEventListener('change', () => fetch('/api/habits/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proactiveTipsEnabled: setHabitsProactive.checked }) }).then(() => pollHabitSuggestion(false)));
  if (habitRefreshBtn) habitRefreshBtn.addEventListener('click', () => pollHabitSuggestion(false));
  if (habitClearAllBtn) habitClearAllBtn.addEventListener('click', () => fetch('/api/habits/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'clear_all' }) }).then(() => pollHabitSuggestion(false)));
  if (habitInboxList) {
    habitInboxList.addEventListener('click', async e => {
      const row = e.target.closest('.inbox-card-item');
      if (!row) return;
      const id = row.dataset.id;
      const kind = row.dataset.kind;
      if (e.target.closest('.js-hb-accept')) {
        const act = kind === 'glossary_term' ? 'accept_glossary' : 'accept_snippet';
        const r = await fetch('/api/habits/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: act }) });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d.ok) {
          B.showGlobalToast(d.message || '已加入个人库', false);
          loadSnippetsFromServer();
          B.loadGlossaryFromServer();
          pollHabitSuggestion(false);
        }
      } else if (e.target.closest('.js-hb-ignore')) {
        await fetch('/api/habits/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: 'ignore_forever' }) });
        pollHabitSuggestion(false);
      }
    });
  }

  // 术语库搜索/筛选 + 线上同步 + 离线包导入
  if (glossarySearchInput) glossarySearchInput.addEventListener('input', () => B.renderGlossaryPanel());
  if (glossaryCatFilter) glossaryCatFilter.addEventListener('change', () => B.renderGlossaryPanel());

  async function runOnlinePacksSync(btn) {
    if (btn) btn.disabled = true;
    B.showGlobalToast('正在从 GitHub 安全拉取线上词库与科普包（最多 5 秒）…', false);
    try {
      const r = await fetch('/api/packs/sync', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      B.showGlobalToast(d.message || (d.ok ? '线上同步完成' : '同步失败'), !d.ok);
      if (d.ok) {
        B.loadGlossaryFromServer();
        loadSnippetsFromServer();
        loadModelGuide();
      }
    } catch (_) {
      B.showGlobalToast('线上同步连接失败（已保留本地可用状态）', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  if (glossarySyncOnlineBtn) glossarySyncOnlineBtn.addEventListener('click', () => runOnlinePacksSync(glossarySyncOnlineBtn));
  if (snippetsSyncOnlineBtn) snippetsSyncOnlineBtn.addEventListener('click', () => runOnlinePacksSync(snippetsSyncOnlineBtn));

  function bindPackImport(btn, fileInput, target) {
    if (!btn || !fileInput) return;
    btn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      const content = await f.text();
      const fmt = f.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
      const r = await fetch('/api/packs/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, format: fmt, mode: 'merge', content })
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok) {
        B.showGlobalToast(`导入成功（共 ${d.stat && d.stat.total ? d.stat.total : ''} 条，已保留个人已有配置）`, false);
        if (target === 'snippets') loadSnippetsFromServer();
        else B.loadGlossaryFromServer();
      } else {
        B.showGlobalToast((d && d.message) || '导入失败', true);
      }
    });
  }
  bindPackImport(glossaryImportBtn, glossaryImportFile, 'glossary');
  bindPackImport(snippetsImportBtn, snippetsImportFile, 'snippets');

  // ==================== 暴露给 app.js 的生命周期钩子 ====================
  window.V7Hub = {
    consumeBulkPasteFlag() {
      const f = v7.isBulkPaste;
      v7.isBulkPaste = false;
      return f;
    },
    getDraftSnippetIds() {
      return Array.from(v7.draftSnippetIds);
    },
    async composeAfterTranslate(translation, selectedIds) {
      if (!translation || !translation.body) return translation;
      const core = translation.body;
      v7.currentCoreBody = core;
      v7.currentDisposition = translation.disposition || 'rewritten';
      try {
        const r = await fetch('/api/snippets/compose', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            coreBody: core,
            selectedIds: selectedIds || [],
            disposition: v7.currentDisposition,
            includeAuto: true,
            bumpUsage: true
          })
        });
        const d = await r.json();
        if (r.ok && d && d.ok) {
          v7.postAppliedIds = new Set(d.appliedIds || []);
          translation.coreBody = d.coreBody || core;
          translation.body = d.finalBody || core;
          translation.appliedSnippetIds = d.appliedIds || [];
          if (Array.isArray(d.skippedSnippets)) {
            const dupCnt = d.skippedSnippets.filter(x => x.reason === 'already_covered').length;
            if (dupCnt > 0) B.showGlobalToast(`已智能跳过 ${dupCnt} 条原话已包含的重复习惯`, false);
          }
        }
      } catch (_) {}
      v7.draftSnippetIds.clear();
      updateAttachedBadge();
      return translation;
    },
    onAfterRenderResult() {
      if (auxRetranslateBlendBtn) auxRetranslateBlendBtn.hidden = true;
      if (supplementMorePopover) supplementMorePopover.hidden = true;
      renderMainSupplementBars();
      setTimeout(() => pollHabitSuggestion(true), 850);
    },
    onClearAll() {
      v7.draftSnippetIds.clear();
      v7.postAppliedIds.clear();
      v7.currentCoreBody = '';
      if (supplementMorePopover) supplementMorePopover.hidden = true;
      if (supplementQuickEditor) supplementQuickEditor.hidden = true;
      hideHabitPill();
      renderMainSupplementBars();
    },
    onProviderChanged(pid) {
      updateProviderQuickTip(pid);
    },
    onOpenSnippetsTab() {
      loadSnippetsFromServer();
      pollHabitSuggestion(false);
    }
  };

  // ==================== 启动初始化 ====================
  loadSnippetsFromServer();
  if (B.isSettingsView) loadModelGuide();
  pollHabitSuggestion(false);
})();
