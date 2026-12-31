// （土豆姐版）提示词翻译器 v3.0 · 苹果液态玻璃动效与微交互引擎（motion-kit.js）
// 汇聚 8 大开源 UI 动效库完整源码精髓（零构建开销 · 原生 WebView2 满帧运行）：
// 1. gre/bezier-easing       — 无迭代解析三次贝塞尔求解器与苹果曲线族
// 2. rdev/liquid-glass-react — Canvas SDF 位移贴图 + SVG 三通道色散折射 + 动态双层镜面高光描边
// 3. motiondivision/motion   — 解析解弹簧物理 + CSS linear() 预烘 + FLIP 布局让位 + PopExit inert 防误点
// 4. barvian/number-flow     — 逐位数字滚动（tabular-nums + @property + mod/round 环形滚轮 + accumulate）
// 5. clauderic/dnd-kit       — 5px 指针激活 + Top Layer 悬浮层 + closestCenter 碰撞 + FLIP 相邻项提前让位
// 6. imskyleen/animate-ui    — 19/16 苹果靠边弹性拉伸 Switch + 坐标修正 Ripple 波纹 + IconSwap 三态居中按钮
// 7. DavidHDev/react-bits    — BlurText focus 中文逐字柔和浮现 + 0.5x 降采样 WebGL2 Aurora 低速极光底图
// 8. magicuidesign/magicui   — BorderBeam 流光边框 + ScrollProgress 微光阅读进度条
(function (global) {
  'use strict';

  // ==================== 1. gre/bezier-easing（v3.2.0 无迭代解析代数求解器） ====================
  function LinearEasing(x) {
    return x <= 0 ? 0 : x >= 1 ? 1 : x;
  }

  function bezierEasing(mX1, mY1, mX2, mY2) {
    if (!(0 <= mX1 && mX1 <= 1 && 0 <= mX2 && mX2 <= 1)) {
      throw new Error('bezier x values must be in [0, 1] range');
    }
    if (mX1 === mY1 && mX2 === mY2) return LinearEasing;
    const { min, max, cbrt, sqrt, acos, cos } = Math;
    const a = (3 * mX1 - 3 * mX2 + 1) / 2;
    const b = mX2 - 2 * mX1;
    const c = mX1;
    const ay = 3 * mY1 - 3 * mY2 + 1;
    const by = 3 * (mY2 - 2 * mY1);
    const cy = 3 * mY1;

    function x2t(x) {
      const j = 1 / max(c, sqrt(x));
      const k = x * j;
      const l = k * j;
      const s = c * j;
      const q = b * l;
      const m = s * s + q;
      const h = -s * (s * s + 1.5 * q) - a * k * l;
      const D = h * h - m * m * m;
      let v;
      if (!m || D > 1e-12 * h * h) {
        const U = -cbrt(h < 0 ? h - sqrt(D) : h + sqrt(D));
        v = U + m / U || 0;
      } else {
        const r = sqrt(m);
        v = 2 * r * cos(acos(max(-1, min(1, -h / (m * r)))) / 3);
      }
      return min(1, k / (v + s));
    }

    return function BezierEasing(x) {
      if (!(x > 0 && x < 1)) return LinearEasing(x);
      const t = x2t(x);
      return ((ay * t + by) * t + cy) * t;
    };
  }

  const AppleEasings = {
    standard: bezierEasing(0.25, 0.1, 0.25, 1),
    easeOutExpo: bezierEasing(0.16, 1, 0.3, 1),
    snappy: bezierEasing(0.23, 1, 0.32, 1),
    soft: bezierEasing(0.215, 0.61, 0.355, 1),
    focus: bezierEasing(0.65, 0, 0.35, 1),
    draw: bezierEasing(0, 0, 0.58, 1)
  };

  // ==================== 全局动效偏好与宿主可见性 ====================
  const motionState = {
    userReduceMotion: false,
    hostVisible: true,
    visibilityListeners: new Set()
  };

  function prefersReducedMotion() {
    if (motionState.userReduceMotion) return true;
    try {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function setUserReduceMotion(enabled) {
    motionState.userReduceMotion = Boolean(enabled);
    document.documentElement.classList.toggle('reduce-motion', motionState.userReduceMotion);
    motionState.visibilityListeners.forEach(fn => { try { fn(); } catch (_) {} });
  }

  function setHostVisible(visible) {
    motionState.hostVisible = Boolean(visible);
    motionState.visibilityListeners.forEach(fn => { try { fn(); } catch (_) {} });
  }

  // ==================== 2. motiondivision/motion（解析解弹簧 + CSS linear() + FLIP + PopExit） ====================
  function createSpringResolver({ stiffness = 300, damping = 25, mass = 1 } = {}) {
    const w0 = Math.sqrt(stiffness / mass) / 1000; // rad/ms
    const zeta = damping / (2 * Math.sqrt(stiffness * mass));
    const decay = zeta * w0;

    return function evalUnit(tMs) {
      if (tMs <= 0) return 0;
      const delta = -1; // from 0 to 1 => target=1, delta = from - target = -1
      if (zeta < 1) {
        const wd = w0 * Math.sqrt(1 - zeta * zeta);
        const A = (decay * delta) / wd;
        return 1 - Math.exp(-decay * tMs) * (A * Math.sin(wd * tMs) + delta * Math.cos(wd * tMs));
      }
      if (Math.abs(zeta - 1) < 1e-4) {
        return 1 - Math.exp(-w0 * tMs) * (delta + w0 * delta * tMs);
      }
      const wd = w0 * Math.sqrt(zeta * zeta - 1);
      const slow = decay - wd;
      const fast = decay + wd;
      const P = (decay * delta) / wd;
      const S = (delta + P) / 2;
      const F = (delta - P) / 2;
      return 1 - S * Math.exp(-slow * tMs) - F * Math.exp(-fast * tMs);
    };
  }

  function compileSpringLinearCSS({ stiffness = 300, damping = 25, mass = 1, resolution = 24 } = {}) {
    const evalUnit = createSpringResolver({ stiffness, damping, mass });
    let duration = 50;
    for (let t = 50; t <= 2400; t += 20) {
      const v = evalUnit(t);
      const vNext = evalUnit(t + 10);
      if (Math.abs(1 - v) < 0.002 && Math.abs(vNext - v) < 0.001) {
        duration = t;
        break;
      }
      duration = t;
    }
    const steps = Math.max(8, Math.min(48, Math.round(duration / resolution)));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const val = i === 0 ? 0 : i === steps ? 1 : Math.round(evalUnit((i / steps) * duration) * 10000) / 10000;
      pts.push(val);
    }
    return { duration, easing: `linear(${pts.join(',')})` };
  }

  function injectSpringCssVars() {
    const root = document.documentElement.style;
    const thumb = compileSpringLinearCSS({ stiffness: 300, damping: 25, resolution: 22 });
    const press = compileSpringLinearCSS({ stiffness: 550, damping: 30, resolution: 18 });
    const layout = compileSpringLinearCSS({ stiffness: 420, damping: 34, resolution: 22 });
    const pop = compileSpringLinearCSS({ stiffness: 500, damping: 24, resolution: 20 });
    root.setProperty('--spring-thumb-dur', `${thumb.duration}ms`);
    root.setProperty('--spring-thumb', thumb.easing);
    root.setProperty('--spring-press-dur', `${press.duration}ms`);
    root.setProperty('--spring-press', press.easing);
    root.setProperty('--spring-layout-dur', `${layout.duration}ms`);
    root.setProperty('--spring-layout', layout.easing);
    root.setProperty('--spring-pop-dur', `${pop.duration}ms`);
    root.setProperty('--spring-pop', pop.easing);
  }

  // FLIP 布局平滑让位（Motion projection 思想）
  function flipElements(elements, mutateFn, { duration = 360, easing = 'cubic-bezier(0.23, 1, 0.32, 1)' } = {}) {
    const list = Array.from(elements || []).filter(el => el && el.isConnected);
    if (prefersReducedMotion() || !list.length) {
      mutateFn();
      return;
    }
    const before = new Map();
    for (const el of list) {
      before.set(el, el.getBoundingClientRect());
    }
    mutateFn();
    for (const el of list) {
      const prev = before.get(el);
      const next = el.getBoundingClientRect();
      if (!prev || (!next.width && !next.height)) continue;
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.animate(
        { transform: [`translate3d(${dx}px, ${dy}px, 0)`, 'translate3d(0, 0, 0)'] },
        { duration, easing }
      );
    }
  }

  // Motion PopChild 安全退场（加 inert 防误点 + 令牌防快速显隐竞态）
  const animTokenMap = new WeakMap();
  const activeAnimMap = new WeakMap();

  function smoothHide(el, onDone) {
    if (!el || el.hidden) {
      if (onDone) onDone();
      return;
    }
    const prevAnim = activeAnimMap.get(el);
    if (prevAnim) { try { prevAnim.cancel(); } catch (_) {} }
    const token = (animTokenMap.get(el) || 0) + 1;
    animTokenMap.set(el, token);

    if (prefersReducedMotion()) {
      el.hidden = true;
      el.removeAttribute('inert');
      if (onDone) onDone();
      return;
    }
    el.setAttribute('inert', '');
    const anim = el.animate(
      [
        { opacity: 1, transform: 'translateY(0) scale(1)' },
        { opacity: 0, transform: 'translateY(-4px) scale(0.985)' }
      ],
      { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
    activeAnimMap.set(el, anim);
    anim.finished.catch(() => {}).finally(() => {
      if (animTokenMap.get(el) !== token) return;
      el.hidden = true;
      el.removeAttribute('inert');
      if (onDone) onDone();
    });
  }

  function smoothShow(el) {
    if (!el) return;
    const prevAnim = activeAnimMap.get(el);
    if (prevAnim) { try { prevAnim.cancel(); } catch (_) {} }
    const token = (animTokenMap.get(el) || 0) + 1;
    animTokenMap.set(el, token);
    el.removeAttribute('inert');
    el.hidden = false;
    if (prefersReducedMotion()) return;
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(6px) scale(0.988)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' }
      ],
      { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
    activeAnimMap.set(el, anim);
  }

  // ==================== 3. rdev/liquid-glass-react（SDF 位移贴图 + SVG 色散滤镜 + 动态镜面描边） ====================
  function smoothStep(a, b, t) {
    const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return x * x * (3 - 2 * x);
  }

  function roundedRectSDF(x, y, w, h, r) {
    const qx = Math.abs(x) - w + r;
    const qy = Math.abs(y) - h + r;
    return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
  }

  function generateSdfDisplacementMap(width, height) {
    const w = Math.max(64, Math.min(256, Math.round(width || 220)));
    const h = Math.max(64, Math.min(256, Math.round(height || 120)));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const rawDx = new Float32Array(w * h);
    const rawDy = new Float32Array(w * h);
    let maxScale = 1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ix = x / w - 0.5;
        const iy = y / h - 0.5;
        const dist = roundedRectSDF(ix, iy, 0.32, 0.22, 0.55);
        const disp = smoothStep(0.8, 0, dist - 0.14);
        const scaled = smoothStep(0, 1, disp);
        const px = (ix * scaled + 0.5) * w;
        const py = (iy * scaled + 0.5) * h;
        const edge = Math.min(1, Math.min(x, y, w - x - 1, h - y - 1) / 3);
        const dx = (px - x) * edge;
        const dy = (py - y) * edge;
        const idx = y * w + x;
        rawDx[idx] = dx;
        rawDy[idx] = dy;
        const mag = Math.max(Math.abs(dx), Math.abs(dy));
        if (mag > maxScale) maxScale = mag;
      }
    }

    for (let i = 0; i < w * h; i++) {
      const r = Math.max(0, Math.min(255, Math.round((rawDx[i] / maxScale + 0.5) * 255)));
      const g = Math.max(0, Math.min(255, Math.round((rawDy[i] / maxScale + 0.5) * 255)));
      const o = i * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = g; // 同时写入 G 与 B 通道兼容 SVG yChannelSelector="B"
      data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function initLiquidGlassSurface(surfaceEl, filterId) {
    if (!surfaceEl) return;
    // 注入 SVG 三通道色散位移滤镜
    const svgId = `${filterId || 'lg-card-filter'}`;
    if (!document.getElementById(svgId)) {
      const mapUrl = generateSdfDisplacementMap(220, 110);
      if (mapUrl) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;opacity:0;';
        svg.innerHTML = `
          <defs>
            <filter id="${svgId}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
              <feImage x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" href="${mapUrl}" result="DISP_MAP"/>
              <feDisplacementMap in="SourceGraphic" in2="DISP_MAP" scale="16" xChannelSelector="R" yChannelSelector="B" result="DISP_R"/>
              <feColorMatrix in="DISP_R" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="R_CH"/>
              <feDisplacementMap in="SourceGraphic" in2="DISP_MAP" scale="14" xChannelSelector="R" yChannelSelector="B" result="DISP_G"/>
              <feColorMatrix in="DISP_G" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="G_CH"/>
              <feDisplacementMap in="SourceGraphic" in2="DISP_MAP" scale="12" xChannelSelector="R" yChannelSelector="B" result="DISP_B"/>
              <feColorMatrix in="DISP_B" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="B_CH"/>
              <feBlend in="G_CH" in2="B_CH" mode="screen" result="GB"/>
              <feBlend in="R_CH" in2="GB" mode="screen" result="RGB_COMBINED"/>
              <feGaussianBlur in="RGB_COMBINED" stdDeviation="0.25"/>
            </filter>
          </defs>
        `;
        document.body.appendChild(svg);
      }
    }

    // 鼠标跟随动态双层镜面描边（精确复刻 rdev/liquid-glass-react 角度与高光停点公式）
    let rafId = 0;
    let lastClientX = 0;
    let lastClientY = 0;

    function updateRim() {
      rafId = 0;
      if (prefersReducedMotion()) return;
      const rect = surfaceEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const mx = Math.max(-50, Math.min(50, ((lastClientX - (rect.left + rect.width / 2)) / rect.width) * 100));
      const my = Math.max(-50, Math.min(50, ((lastClientY - (rect.top + rect.height / 2)) / rect.height) * 100));
      const absX = Math.abs(mx);
      const deg = (135 + mx * 1.15).toFixed(1);
      const s1 = Math.max(10, 33 + my * 0.3).toFixed(1);
      const s2 = Math.min(90, 66 + my * 0.4).toFixed(1);
      const a1 = Math.min(0.68, 0.24 + absX * 0.006).toFixed(3);
      const a2 = Math.min(0.88, 0.46 + absX * 0.009).toFixed(3);
      surfaceEl.style.setProperty('--lg-deg', `${deg}deg`);
      surfaceEl.style.setProperty('--lg-s1', `${s1}%`);
      surfaceEl.style.setProperty('--lg-s2', `${s2}%`);
      surfaceEl.style.setProperty('--lg-a1', a1);
      surfaceEl.style.setProperty('--lg-a2', a2);
    }

    window.addEventListener('pointermove', e => {
      if (!motionState.hostVisible || prefersReducedMotion() || !surfaceEl.offsetParent) return;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (!rafId) rafId = requestAnimationFrame(updateRim);
    }, { passive: true });
  }

  // ==================== 4. barvian/number-flow（逐位数字滚动引擎） ====================
  const NF_SPRING_EASING = 'linear(0,.005,.019,.039,.066,.096,.129,.165,.202,.24,.278,.316,.354,.39,.426,.461,.494,.526,.557,.586,.614,.64,.665,.689,.711,.731,.751,.769,.786,.802,.817,.831,.844,.856,.867,.877,.887,.896,.904,.912,.919,.925,.931,.937,.942,.947,.951,.955,.959,.962,.965,.968,.971,.973,.976,.978,.98,.981,.983,.984,.986,.987,.988,.989,.99,.991,.992,.992,.993,.994,.994,.995,.995,.996,.996,.9963,.9967,.9969,.9972,.9975,.9977,.9979,.9981,.9982,.9984,.9985,.9987,.9988,.9989,1)';

  let nfPropertyRegistered = false;
  function ensureNfProperty() {
    if (nfPropertyRegistered) return;
    nfPropertyRegistered = true;
    try {
      if (window.CSS && CSS.registerProperty) {
        CSS.registerProperty({
          name: '--nf-d',
          syntax: '<number>',
          inherits: true,
          initialValue: '0'
        });
      }
    } catch (_) {}
  }

  class AppleNumberFlow {
    constructor(el, { suffix = '', duration = 680, continuous = true } = {}) {
      ensureNfProperty();
      this.el = el;
      this.suffix = suffix;
      this.duration = duration;
      this.continuous = continuous;
      this.value = null;
      this.digits = new Map();

      this.el.textContent = '';
      this.el.classList.add('nf');
      this.numWrap = document.createElement('span');
      this.numWrap.className = 'nf-num';
      this.inner = document.createElement('span');
      this.inner.className = 'nf-num-inner';
      this.numWrap.appendChild(this.inner);
      this.el.appendChild(this.numWrap);

      if (suffix) {
        this.suffixEl = document.createElement('span');
        this.suffixEl.className = 'nf-suffix';
        this.suffixEl.textContent = suffix;
        this.el.appendChild(this.suffixEl);
      }
    }

    update(nextValue) {
      const val = Math.max(0, Math.round(Number(nextValue) || 0));
      if (val === this.value) return;
      const prevValue = this.value;
      this.value = val;
      this.el.setAttribute('aria-label', `${val}${this.suffix}`);

      const str = String(val);
      const trend = prevValue === null ? 0 : Math.sign(val - prevValue);
      const prevWidth = this.inner.offsetWidth;
      const prevDigits = new Map();
      for (const [pos, d] of this.digits) prevDigits.set(pos, d.val);

      const nextLen = str.length;
      for (const [pos, d] of [...this.digits.entries()]) {
        if (pos >= nextLen) {
          d.el.remove();
          this.digits.delete(pos);
        }
      }

      let highestChangedPos = -1;
      if (this.continuous && prevValue !== null) {
        const maxPos = Math.max(nextLen, prevDigits.size);
        for (let pos = maxPos - 1; pos >= 0; pos--) {
          const nv = pos < nextLen ? Number(str[nextLen - 1 - pos]) : 0;
          const pv = prevDigits.get(pos) ?? 0;
          if (nv !== pv) { highestChangedPos = pos; break; }
        }
      }

      const ordered = [];
      for (let pos = nextLen - 1; pos >= 0; pos--) {
        const digitVal = Number(str[nextLen - 1 - pos]);
        let d = this.digits.get(pos);
        if (!d) {
          d = this._createDigit(0);
          this.digits.set(pos, d);
          prevDigits.set(pos, 0);
        }
        this._setDigitVal(d, digitVal);
        ordered.push({ pos, d });
      }
      ordered.forEach(({ d }) => this.inner.appendChild(d.el));

      if (prevValue === null || prefersReducedMotion() || document.visibilityState !== 'visible') return;

      const nextWidth = this.inner.offsetWidth;
      const dx = prevWidth - nextWidth;
      if (dx && this.suffixEl) {
        try {
          this.suffixEl.animate(
            { transform: [`translateX(${dx}px)`, 'translateX(0px)'] },
            { duration: this.duration, easing: NF_SPRING_EASING, composite: 'accumulate' }
          );
        } catch (_) {}
      }

      for (const { pos, d } of ordered) {
        const prevD = prevDigits.get(pos) ?? 0;
        let delta = d.val - prevD;
        if (trend < 0 && d.val > prevD) delta = d.val - 10 - prevD;
        else if (trend > 0 && d.val < prevD) delta = 10 - prevD + d.val;
        else if (delta === 0 && this.continuous && pos <= highestChangedPos && trend !== 0) {
          delta = 10 * trend;
        }
        if (!delta) continue;

        d.el.classList.add('is-spinning');
        try {
          const anim = d.el.animate(
            { '--nf-d': [-delta, 0] },
            { duration: this.duration, easing: NF_SPRING_EASING, composite: 'accumulate' }
          );
          anim.finished.then(() => {
            if (d.el.getAnimations().every(a => a.playState === 'finished')) {
              d.el.classList.remove('is-spinning');
            }
          }).catch(() => {});
        } catch (_) {
          d.el.classList.remove('is-spinning');
        }
      }
    }

    _createDigit(initVal) {
      const el = document.createElement('span');
      el.className = 'nf-digit';
      const nums = [];
      for (let i = 0; i < 10; i++) {
        const n = document.createElement('span');
        n.className = 'nf-digit-n';
        n.textContent = String(i);
        n.style.setProperty('--n', String(i));
        if (i !== initVal) n.setAttribute('inert', '');
        el.appendChild(n);
        nums.push(n);
      }
      el.style.setProperty('--current', String(initVal));
      return { el, nums, val: initVal };
    }

    _setDigitVal(d, val) {
      d.val = val;
      d.el.style.setProperty('--current', String(val));
      d.nums.forEach((n, i) => (i === val ? n.removeAttribute('inert') : n.setAttribute('inert', '')));
    }
  }

  // ==================== 5. clauderic/dnd-kit（原生指针拖拽排序 + 相邻项提前平滑让位） ====================
  function createAppleSortable(container, { itemSelector = '.sample-chip', distance = 5, onReorder } = {}) {
    if (!container) return;
    let dragState = null;
    let suppressClickUntil = 0;
    const EASING = 'cubic-bezier(0.25, 1, 0.5, 1)';

    container.addEventListener('click', ce => {
      if (performance.now() < suppressClickUntil) {
        ce.preventDefault();
        ce.stopImmediatePropagation();
      }
    }, true);

    container.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      const item = e.target.closest(itemSelector);
      if (!item || !container.contains(item)) return;
      dragState = {
        item,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        active: false,
        overlay: null,
        rect: null,
        rafId: 0,
        prevOrder: [...container.querySelectorAll(itemSelector)]
      };
    });

    window.addEventListener('pointermove', e => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      if (!dragState.active) {
        if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) <= distance) return;
        activateDrag(e);
      }
      e.preventDefault();
      if (!dragState.rafId) dragState.rafId = requestAnimationFrame(onDragFrame);
    }, { passive: false });

    window.addEventListener('pointerup', finishDrag, true);
    window.addEventListener('pointercancel', cancelDrag, true);
    window.addEventListener('keydown', e => {
      if (dragState && dragState.active && e.key === 'Escape') cancelDrag();
    });

    function activateDrag(e) {
      dragState.active = true;
      const rect = dragState.item.getBoundingClientRect();
      dragState.rect = rect;
      const overlay = dragState.item.cloneNode(true);
      overlay.classList.add('is-drag-overlay');
      Object.assign(overlay.style, {
        position: 'fixed',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        margin: '0',
        pointerEvents: 'none',
        zIndex: '9999',
        willChange: 'translate',
        transformOrigin: 'center center'
      });
      document.body.appendChild(overlay);
      if (!prefersReducedMotion()) {
        overlay.animate({ transform: ['scale(1)', 'scale(1.05)'] }, { duration: 150, easing: 'ease-out', fill: 'forwards' });
      }
      dragState.overlay = overlay;
      dragState.item.classList.add('is-drag-placeholder');
      document.body.style.userSelect = 'none';
      try { container.setPointerCapture(e.pointerId); } catch (_) {}
    }

    function onDragFrame() {
      if (!dragState || !dragState.active) return;
      dragState.rafId = 0;
      const dx = dragState.lastX - dragState.startX;
      const dy = dragState.lastY - dragState.startY;
      dragState.overlay.style.translate = `${dx}px ${dy}px 0`;

      const dragCenterX = dragState.rect.left + dragState.rect.width / 2 + dx;
      const dragCenterY = dragState.rect.top + dragState.rect.height / 2 + dy;
      const items = [...container.querySelectorAll(itemSelector)];
      let bestTarget = null;
      let bestScore = -Infinity;

      for (const candidate of items) {
        if (candidate === dragState.item) continue;
        const r = candidate.getBoundingClientRect();
        if (dragState.lastX >= r.left && dragState.lastX <= r.right && dragState.lastY >= r.top && dragState.lastY <= r.bottom) {
          bestTarget = candidate;
          break;
        }
        const dist = Math.hypot(r.left + r.width / 2 - dragCenterX, r.top + r.height / 2 - dragCenterY);
        const score = 1 / (dist || 0.0001);
        if (score > bestScore) {
          bestScore = score;
          bestTarget = candidate;
        }
      }

      if (bestTarget) {
        const itemsNow = [...container.querySelectorAll(itemSelector)];
        const srcIdx = itemsNow.indexOf(dragState.item);
        const tgtIdx = itemsNow.indexOf(bestTarget);
        if (srcIdx !== tgtIdx) {
          const siblings = itemsNow.filter(el => el !== dragState.item);
          const beforeRects = new Map();
          for (const el of siblings) {
            beforeRects.set(el, el.getBoundingClientRect());
            el.getAnimations().forEach(a => { if (a.id === 'sortable-flip') a.cancel(); });
          }
          if (srcIdx < tgtIdx) bestTarget.after(dragState.item);
          else bestTarget.before(dragState.item);

          if (!prefersReducedMotion()) {
            for (const el of siblings) {
              const prev = beforeRects.get(el);
              const next = el.getBoundingClientRect();
              const moveX = prev.left - next.left;
              const moveY = prev.top - next.top;
              if (moveX || moveY) {
                const anim = el.animate(
                  { translate: [`${moveX}px ${moveY}px 0`, '0px 0px 0'] },
                  { duration: 250, easing: EASING }
                );
                anim.id = 'sortable-flip';
              }
            }
          }
        }
      }
    }

    function finishDrag(e) {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      if (!dragState.active) { dragState = null; return; }
      if (dragState.rafId) cancelAnimationFrame(dragState.rafId);

      // 时间窗拦截松手后的合成 click（杜绝 setTimeout(0) 竞态）
      suppressClickUntil = performance.now() + 260;

      const { item, overlay, rect, lastX, lastY, startX, startY } = dragState;
      dragState = null;
      document.body.style.userSelect = '';

      const targetRect = item.getBoundingClientRect();
      const curDx = lastX - startX;
      const curDy = lastY - startY;
      const finalDx = targetRect.left - rect.left;
      const finalDy = targetRect.top - rect.top;

      if (prefersReducedMotion()) {
        item.classList.remove('is-drag-placeholder');
        overlay.remove();
        if (onReorder) onReorder([...container.querySelectorAll(itemSelector)]);
        return;
      }

      const dropAnim = overlay.animate(
        {
          translate: [`${curDx}px ${curDy}px 0`, `${finalDx}px ${finalDy}px 0`],
          transform: ['scale(1.05)', 'scale(1)']
        },
        { duration: 240, easing: EASING, fill: 'forwards' }
      );
      dropAnim.finished.catch(() => {}).finally(() => {
        item.classList.remove('is-drag-placeholder');
        overlay.remove();
        if (onReorder) onReorder([...container.querySelectorAll(itemSelector)]);
      });
    }

    function cancelDrag() {
      if (!dragState) return;
      if (dragState.rafId) cancelAnimationFrame(dragState.rafId);
      const { item, overlay, active, prevOrder } = dragState;
      dragState = null;
      document.body.style.userSelect = '';
      if (active) {
        prevOrder.forEach(el => { if (el && el.isConnected) container.appendChild(el); });
        item.classList.remove('is-drag-placeholder');
        if (overlay) overlay.remove();
      }
    }
  }

  // ==================== 6. imskyleen/animate-ui（苹果弹性拉伸 Switch + 坐标修正 Ripple + IconSwap 三态按钮） ====================
  function initAppleSwitches(root) {
    const scope = root || document;
    scope.querySelectorAll('.ios-switch-input').forEach(input => {
      if (input.dataset.switchBound) return;
      input.dataset.switchBound = '1';
      const label = input.closest('.ios-switch-track');
      if (!label) return;
      const setPressed = v => {
        if (input.disabled) return;
        label.dataset.pressed = v ? 'true' : 'false';
      };
      label.addEventListener('pointerdown', () => setPressed(true));
      label.addEventListener('pointerup', () => setPressed(false));
      label.addEventListener('pointerleave', () => setPressed(false));
      label.addEventListener('pointercancel', () => setPressed(false));
      const sync = () => {
        label.dataset.checked = input.checked ? 'true' : 'false';
      };
      input.addEventListener('change', sync);
      sync();
    });
  }

  function syncAppleSwitches(root) {
    const scope = root || document;
    scope.querySelectorAll('.ios-switch-input').forEach(input => {
      const label = input.closest('.ios-switch-track');
      if (label) label.dataset.checked = input.checked ? 'true' : 'false';
    });
  }

  function attachRipple(btn) {
    if (!btn || btn.dataset.rippleBound) return;
    btn.dataset.rippleBound = '1';
    btn.addEventListener('pointerdown', e => {
      if (btn.disabled || e.button !== 0) return;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (e.clientX - rect.left) * (btn.offsetWidth / rect.width);
      const y = (e.clientY - rect.top) * (btn.offsetHeight / rect.height);
      const dot = document.createElement('span');
      dot.className = 'ui-ripple-dot';
      dot.style.left = `${x - 10}px`;
      dot.style.top = `${y - 10}px`;
      btn.appendChild(dot);
      const anim = dot.animate(
        prefersReducedMotion()
          ? [{ transform: 'scale(10)', opacity: 0.32 }, { transform: 'scale(10)', opacity: 0 }]
          : [{ transform: 'scale(0)', opacity: 0.42 }, { transform: 'scale(10)', opacity: 0 }],
        { duration: 600, easing: 'cubic-bezier(0, 0, 0.58, 1)' }
      );
      anim.onfinish = () => dot.remove();
      anim.oncancel = () => dot.remove();
    });
  }

  function setButtonState(btn, stateName) {
    if (!btn) return;
    btn.dataset.state = stateName || 'idle';
    if (stateName === 'loading') btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
  }

  // ==================== 7. DavidHDev/react-bits（BlurText focus 中文入场 + 低速 WebGL2 Aurora 极光背景） ====================
  function animateBlurTextFocus(el, text) {
    if (!el) return;
    const content = String(text || '');
    if (prefersReducedMotion() || content.length > 56) {
      el.textContent = content;
      return;
    }
    el.textContent = '';
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = content;
    el.appendChild(sr);

    // 中文按词/双字分段，英文保留单词，柔和聚焦入场
    const tokens = content.match(/[A-Za-z0-9._-]+|\s+|[^\sA-Za-z0-9._-]{1,2}/g) || Array.from(content);
    const frag = document.createDocumentFragment();
    const spans = [];
    tokens.forEach(tok => {
      if (/^\s+$/.test(tok)) {
        frag.appendChild(document.createTextNode(tok));
        return;
      }
      const sp = document.createElement('span');
      sp.className = 'blur-token';
      sp.setAttribute('aria-hidden', 'true');
      sp.textContent = tok;
      frag.appendChild(sp);
      spans.push(sp);
    });
    el.appendChild(frag);

    const run = () => {
      spans.forEach((sp, i) => {
        const anim = sp.animate(
          [
            { opacity: 0.2, filter: 'blur(6px)', transform: 'scale(1.06) translateY(3px)' },
            { opacity: 0.94, filter: 'blur(0.6px)', transform: 'scale(0.996) translateY(0px)', offset: 0.72 },
            { opacity: 1, filter: 'blur(0px)', transform: 'scale(1) translateY(0px)' }
          ],
          {
            duration: 380,
            delay: Math.min(420, i * 26),
            easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
            fill: 'both'
          }
        );
        anim.finished.then(() => { sp.style.willChange = 'auto'; }).catch(() => {});
      });
    };

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(run).catch(run);
    } else {
      run();
    }
  }

  // 0.5x 降采样单 Pass WebGL2 Aurora 极光背景（OKLCH 柔和色彩 + 1/255 dithering 防色带 + 隐藏停帧）
  function initAuroraCanvas(canvas, options) {
    if (!canvas) return null;
    const opts = Object.assign({ speed: 0.11, scale: 0.5, fps: 26 }, options || {});
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false
      });
    } catch (_) {}
    if (!gl) {
      canvas.classList.add('aurora-fallback');
      return null;
    }

    const vsSrc = `#version 300 es
      in vec2 a_pos;
      out vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }`;

    const fsSrc = `#version 300 es
      precision mediump float;
      in vec2 v_uv;
      uniform float u_time;
      uniform vec2 u_res;
      out vec4 fragColor;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 uv = v_uv;
        float t = u_time;
        float n1 = noise(vec2(uv.x * 2.2 + t * 0.32, uv.y * 1.5 - t * 0.16));
        float n2 = noise(vec2(uv.x * 3.8 - t * 0.24, uv.y * 2.6 + t * 0.21));
        float band = smoothstep(0.08, 0.92, n1 * 0.68 + n2 * 0.32);

        // 苹果深空暗夜液态底色：石墨蓝黑 + 极淡星云紫 + 土豆暖琥珀微光
        vec3 baseCol = vec3(0.075, 0.082, 0.108);
        vec3 coolCol = vec3(0.145, 0.185, 0.295);
        vec3 warmCol = vec3(0.325, 0.195, 0.155);

        float warmMask = smoothstep(0.32, 0.95, uv.x * 0.72 + (1.0 - uv.y) * 0.28 + n2 * 0.22 - 0.15);
        vec3 col = mix(baseCol, coolCol, band * 0.42);
        col = mix(col, warmCol, warmMask * band * 0.34);

        // 顶部极细柔和玻璃漫反射光晕
        float topGlow = exp(-pow((1.0 - uv.y) * 3.4, 2.0)) * 0.085;
        col += vec3(0.85, 0.88, 0.96) * topGlow;

        // 1/255 抖动消除 8-bit 暗部色带
        float dither = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        col += dither;
        fragColor = vec4(col, 0.94);
      }`;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      canvas.classList.add('aurora-fallback');
      return null;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      canvas.classList.add('aurora-fallback');
      return null;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uRes = gl.getUniformLocation(prog, 'u_res');

    let rafId = 0;
    let lastNow = performance.now();
    let lastDraw = 0;
    let simTime = 1.2;
    const minFrameMs = 1000 / opts.fps;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(2, Math.round(rect.width * opts.scale));
      const h = Math.max(2, Math.round(rect.height * opts.scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function drawFrame() {
      resize();
      gl.useProgram(prog);
      gl.uniform1f(uTime, simTime);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function tick(now) {
      rafId = 0;
      if (!motionState.hostVisible || document.visibilityState !== 'visible') return;
      if (prefersReducedMotion()) {
        drawFrame();
        return;
      }
      if (now - lastDraw >= minFrameMs) {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
        simTime += dt * opts.speed * 4.5;
        lastDraw = now;
        lastNow = now;
        drawFrame();
      }
      rafId = requestAnimationFrame(tick);
    }

    function wake() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (!motionState.hostVisible || document.visibilityState !== 'visible') return;
      lastNow = performance.now();
      drawFrame();
      if (!prefersReducedMotion()) {
        rafId = requestAnimationFrame(tick);
      }
    }

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      if (motionState.hostVisible && document.visibilityState === 'visible') drawFrame();
    }) : null;
    if (ro) ro.observe(canvas);
    document.addEventListener('visibilitychange', wake);
    motionState.visibilityListeners.add(wake);
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      if (rafId) cancelAnimationFrame(rafId);
      canvas.classList.add('aurora-fallback');
    });

    wake();
    return { wake };
  }

  // ==================== 8. magicuidesign/magicui（ScrollProgress 顶部阅读微光进度条） ====================
  function bindScrollProgress(scrollEl, barEl) {
    if (!scrollEl || !barEl) return;
    let rafId = 0;
    function update() {
      rafId = 0;
      const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
      if (maxScroll <= 4) {
        barEl.style.transform = 'scaleX(0)';
        barEl.style.opacity = '0';
        return;
      }
      const p = Math.max(0, Math.min(1, scrollEl.scrollTop / maxScroll));
      barEl.style.opacity = '1';
      barEl.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    scrollEl.addEventListener('scroll', () => {
      if (!rafId) rafId = requestAnimationFrame(update);
    }, { passive: true });
    return { update };
  }

  // 自动初始化弹簧 CSS 变量
  injectSpringCssVars();

  global.MotionKit = {
    bezierEasing,
    AppleEasings,
    prefersReducedMotion,
    setUserReduceMotion,
    setHostVisible,
    compileSpringLinearCSS,
    flipElements,
    smoothHide,
    smoothShow,
    initLiquidGlassSurface,
    AppleNumberFlow,
    createAppleSortable,
    initAppleSwitches,
    syncAppleSwitches,
    attachRipple,
    setButtonState,
    animateBlurTextFocus,
    initAuroraCanvas,
    bindScrollProgress
  };
})(window);
