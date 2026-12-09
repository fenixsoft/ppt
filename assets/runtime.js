/* html-ppt :: runtime.js
 * Keyboard-driven deck runtime. Zero dependencies.
 *
 * Two deck layouts, auto-detected:
 *   1. Paginated (default for new decks) — index.html is a shell with a
 *      data-slides manifest ("slides/NN.html | 标题" per line) and one
 *      <iframe class="deck-frame"> per page; each page is a standalone
 *      one-slide deck under slides/, driven via postMessage (works from
 *      file://, where cross-frame script access is blocked).
 *   2. Legacy single-file — every .slide in one document, as before.
 *
 * Features (both layouts):
 *   ← → / space / PgUp PgDn / Home End  navigation
 *   wheel / touch swipe                 navigation
 *   F  fullscreen
 *   S  presenter mode (opens a NEW WINDOW with current/next slide preview + notes + timer)
 *       The original window stays as audience view, synced via BroadcastChannel.
 *       Slide previews use CSS transform:scale() at design resolution for pixel-perfect layout.
 *   N  quick notes overlay (bottom drawer)
 *   O  slide overview grid
 *   T  cycle themes (reads data-themes on <html> or <body>)
 *   A  cycle demo animation on current slide
 *   URL hash #/N  deep-link to slide N (1-based)
 *   Progress bar auto-managed
 */
(function () {
  'use strict';

  const ANIMS = ['fade-up','fade-down','fade-left','fade-right','rise-in','drop-in',
    'zoom-pop','blur-in','glitch-in','typewriter','neon-glow','shimmer-sweep',
    'gradient-flow','stagger-list','counter-up','path-draw','parallax-tilt',
    'card-flip-3d','cube-rotate-3d','page-turn-3d','perspective-zoom',
    'marquee-scroll','kenburns','confetti-burst','spotlight','morph-shape','ripple-reveal'];

  /* Every class the runtime treats as speaker notes. base.css hides the same
   * set from the audience — if you add one here, add it there too. */
  const NOTE_SEL = '.notes, aside.notes, .speaker-notes';

  function ready(fn){ if(document.readyState!='loading')fn(); else document.addEventListener('DOMContentLoaded',fn);}

  /* ========== Parse URL for preview-only mode ==========
   * When loaded as iframe.src = "index.html?preview=3", runtime enters a
   * locked single-slide mode: only slide N is visible, no chrome, no keys,
   * no hash updates. This is how the presenter window shows pixel-perfect
   * previews — by loading the actual deck file in an iframe and telling it
   * to display only a specific slide.
   */
  function getPreviewIdx() {
    const m = /[?&]preview=(\d+)/.exec(location.search || '');
    return m ? parseInt(m[1], 10) - 1 : -1;
  }

  /* ========== Design-canvas fit (issue #20) ==========
   * Slides are authored against a fixed canvas (1920x1080 by default). The
   * canvas is scaled — never reflowed — to fit whatever viewport it lands in,
   * so the browser view, the presenter preview, the overview thumbnail and a
   * headless PNG render are all the same picture.
   *
   * Opt out with <body data-fit="fluid">. Override the canvas per deck with
   * <div class="deck" data-w="1080" data-h="1440"> (e.g. a 3:4 小红书 post).
   */
  function initCanvasFit(deck) {
    if (document.body.getAttribute('data-fit') === 'fluid') return;

    /* Margins own the centring; body's flex centre would fight them (it
       centres the untransformed 1920x1080 layout box). */
    document.body.style.display = 'block';

    const w = parseInt(deck.getAttribute('data-w'), 10) || 1920;
    const h = parseInt(deck.getAttribute('data-h'), 10) || 1080;
    deck.style.setProperty('--deck-w', w + 'px');
    deck.style.setProperty('--deck-h', h + 'px');

    /* Browser zoom is deliberately neutralised (2026-10-27). fit() used to
     * multiply the scale by dpr/dpr0 so Ctrl +/- grew the canvas past the
     * viewport for panning — but any post-load dpr change (zooming in, or
     * dragging the window to a monitor with different OS display scaling)
     * then summoned horizontal AND vertical scrollbars, which is worse than
     * zoom being inert. Pure viewport fit keeps the canvas inside the window
     * at every zoom level: zooming in shrinks the CSS viewport and raises
     * dpr in the same proportion, so the on-screen size barely moves and
     * nothing ever overflows. base.css: body overflow:hidden backs this up
     * so no rounding edge can paint a scrollbar either. Scale is floored to
     * 3 decimals so the transformed canvas can't overshoot its box. */
    function fit() {
      const scale = Math.floor(
        Math.min(window.innerWidth / w, window.innerHeight / h) * 1000
      ) / 1000;
      deck.style.setProperty('--deck-scale', String(scale));
      /* Centre the transformed box with real margins (origin is top left):
         positive margin = letterbox. */
      const mx = Math.max(0, (window.innerWidth - w * scale) / 2);
      const my = Math.max(0, (window.innerHeight - h * scale) / 2);
      deck.style.margin = my + 'px ' + mx + 'px';
    }
    fit();
    window.addEventListener('resize', fit);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
    /* dpr can also change without a viewport resize (OS display-scale switch);
     * matchMedia is the only change API — re-arm it after every fire. */
    (function watchDpr() {
      if (!window.matchMedia) return;
      const mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
      const onChange = function () {
        if (mq.removeEventListener) mq.removeEventListener('change', onChange);
        else if (mq.removeListener) mq.removeListener(onChange);
        fit();
        watchDpr();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    })();
    /* Webfonts can land after first paint; re-fit once they do. */
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit).catch(function(){});
  }

  ready(function () {
    const deck = document.querySelector('.deck');
    if (!deck) return;
    const slides = Array.from(deck.querySelectorAll('.slide'));

    /* ===== Paginated deck manifest =====
     * A paginated deck's index.html is a thin shell: chrome plus one iframe
     * per page. The ordered page list lives in a data-slides manifest on
     * .deck, one "<file> | <title>" pair per line:
     *
     *   <div class="deck" data-slides="
     *     slides/01-cover.html | 封面
     *     slides/02-agenda.html | 目录
     *   "></div>
     *
     * A shell has no .slide of its own; every page under slides/ is a
     * standalone one-slide deck driven through the preview protocol. Decks
     * without the manifest take the legacy single-file path unchanged. */
      /* Manifest line: "src | title [#hidden]". A #hidden page is reachable
       * by go()/deep-link (a "drill-down" target, e.g. a detail slide opened
       * by clicking a diagram) but is skipped by keyboard/wheel stepping and
       * omitted from the overview grid, so the main narrative stays linear. */
      const HIDDEN_TAG = /\s#hidden\s*$/;
    const entries = (deck.getAttribute('data-slides') || '').split('\n')
        .map(line => line.trim()).filter(Boolean)
        .map(line => {
          const hidden = HIDDEN_TAG.test(line);
          if (hidden) line = line.replace(HIDDEN_TAG, '');
          const bar = line.indexOf('|');
          const en = bar < 0 ? { src: line, title: '' }
                             : { src: line.slice(0, bar).trim(), title: line.slice(bar + 1).trim() };
          en.hidden = hidden;
          return en;
        });
      const isDeckShell = entries.length > 0;

    if (!slides.length && !isDeckShell) return;

    initCanvasFit(deck);

    /* ===== Magnifier (Z): PowerPoint-style zoom =====
     * Z enters a "select" state: the slide dims and a 50%×50% loupe follows
     * the cursor; click to confirm and the canvas scales ×2 around that spot.
     * In "zoomed" state the picture can be dragged; Esc / click exits.
     * It composes with the fit scale (–-deck-scale) instead of replacing it,
     * so the letterbox centring and the fit-on-resize logic stay intact. */
    const Mag = (function () {
      if (document.body.getAttribute('data-fit') === 'fluid') return null;
      const root = document.documentElement;
      let state = 'idle';                 /* idle | select | zoomed */
      let sel = { x: 0.5, y: 0.5 };       /* loupe centre, in slide fractions */
      let pan = { x: 0, y: 0 };           /* zoomed pan, in viewport px */
      let base = null;                    /* fit scale + margins when zoomed */
      let mask = null, loupe = null, tip = null;

      function fitScale() {
        const w = deck.getBoundingClientRect().width || 1;
        const h = deck.getBoundingClientRect().height || 1;
        /* current on-screen scale = rendered width / layout width */
        const lw = parseFloat(getComputedStyle(deck).getPropertyValue('--deck-w')) || 1920;
        return { s: w / lw, lw, lh: lw * (parseFloat(getComputedStyle(deck).getPropertyValue('--deck-h')) || 1080) / 1920 };
      }
      function ensure() {
        if (mask) return;
        mask = document.createElement('div'); mask.className = 'mag-mask';
        loupe = document.createElement('div'); loupe.className = 'mag-loupe';
        tip = document.createElement('div'); tip.className = 'mag-tip';
        tip.textContent = '拖动选择区域 · 点击放大 2× · Esc 取消';
        document.body.appendChild(mask); mask.appendChild(loupe); mask.appendChild(tip);
      }
      function placeLoupe(cx, cy) {
        const vw = window.innerWidth, vh = window.innerHeight;
        const lw = vw * 0.5, lh = vh * 0.5;
        loupe.style.left = (cx - lw / 2) + 'px'; loupe.style.top = (cy - lh / 2) + 'px';
        loupe.style.width = lw + 'px'; loupe.style.height = lh + 'px';
        sel.x = Math.min(1, Math.max(0, cx / vw)); sel.y = Math.min(1, Math.max(0, cy / vh));
      }
      function apply() {
        if (state !== 'zoomed') { deck.style.setProperty('--deck-scale', String(base.s)); deck.style.marginLeft = base.mx + 'px'; deck.style.marginTop = base.my + 'px'; deck.style.transformOrigin = 'top left'; return; }
        const s2 = base.s * 2;
        deck.style.setProperty('--deck-scale', String(s2));
        /* Centre the selected point, then apply the user's drag pan. */
        const cx = base.mx + sel.x * base.s * base.lw, cy = base.my + sel.y * base.s * base.lh;
        let mx = window.innerWidth / 2 - (cx - base.mx) * 2 + pan.x;
        let my = window.innerHeight / 2 - (cy - base.my) * 2 + pan.y;
        /* Clamp so the ×2 canvas always covers the viewport (no letterbox). */
        const W = base.lw * s2, H = base.lh * s2;
        mx = Math.min(0, Math.max(window.innerWidth - W, mx));
        my = Math.min(0, Math.max(window.innerHeight - H, my));
        deck.style.marginLeft = mx + 'px'; deck.style.marginTop = my + 'px';
      }
      function lock(on) {
        /* Pages must not eat the pointer while selecting / dragging, and the
         * deck must not page underneath the loupe. */
        root.setAttribute('data-mag-lock', on ? '1' : '0');
        document.querySelectorAll('iframe.deck-frame').forEach(f => { f.style.pointerEvents = on ? 'none' : ''; });
      }
      function enter() {
        if (state === 'zoomed') { exit(); return; }
        if (typeof Ptr !== 'undefined' && Ptr.mode !== 'off') Ptr.set('off');   /* mutually exclusive */
        ensure(); state = 'select'; mask.classList.add('on'); root.setAttribute('data-mag', 'select'); lock(true);
        placeLoupe(window.innerWidth / 2, window.innerHeight / 2);
      }
      function confirm() {
        if (state !== 'select') return;
        const f = fitScale();
        base = { s: f.s, lw: f.lw, lh: f.lh,
                 mx: parseFloat(deck.style.marginLeft) || 0, my: parseFloat(deck.style.marginTop) || 0 };
        pan = { x: 0, y: 0 }; state = 'zoomed';
        mask.classList.remove('on'); root.setAttribute('data-mag', 'zoomed'); lock(true);
        tip.textContent = '拖动查看 · Esc 或点击退出';
        document.body.appendChild(tip); tip.classList.add('on');
        apply();
      }
      function exit() {
        if (state === 'idle') return;
        state = 'idle'; pan = { x: 0, y: 0 };
        mask.classList.remove('on'); tip.classList.remove('on');
        root.removeAttribute('data-mag'); lock(false);
        if (base) apply();
        /* Let the fit-on-resize logic take over again, then restore each
         * frame's pointer state exactly as go() would (interactive pages
         * get clicks back, hidden ones stay inert). */
        window.dispatchEvent(new Event('resize'));
        if (typeof afterExit === 'function') afterExit();
      }
      /* --- events --- */
      document.addEventListener('keydown', function (e) {
        if (e.key === 'z' || e.key === 'Z') { if (!e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); enter(); } }
        else if (e.key === 'Escape' && state !== 'idle') { e.preventDefault(); exit(); }
      }, true);
      document.addEventListener('mousemove', function (e) { if (state === 'select') placeLoupe(e.clientX, e.clientY); });
      let drag = null;
      document.addEventListener('mousedown', function (e) {
        if (state === 'select') { confirm(); e.preventDefault(); return; }
        if (state === 'zoomed' && e.button === 0) { drag = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false }; e.preventDefault(); }
      }, true);
      document.addEventListener('mousemove', function (e) {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        pan = { x: drag.px + dx, y: drag.py + dy }; apply();
      });
      document.addEventListener('mouseup', function (e) {
        if (!drag) return;
        const wasClick = !drag.moved; drag = null;
        if (wasClick && state === 'zoomed') exit();   /* click without drag = exit */
      });
      return { enter: enter, exit: exit };
    })();

    /* ===== Pointer tools (right-click menu · L laser / H highlighter / C clear)
     * A full-screen canvas above the deck. Laser = a glowing dot with a fading
     * trail that leaves nothing behind. Highlighter = hold and drag to paint a
     * translucent stroke that stays until cleared or the slide changes. */
    const Ptr = (function () {
      let mode = 'off';                      /* off | laser | pen */
      let cv = null, ctx = null, menu = null;
      let trail = [], drawing = false, last = null, raf = 0;
      let lockPrev = null;

      function ensure() {
        if (cv) return;
        cv = document.createElement('canvas'); cv.className = 'ptr-canvas';
        document.body.appendChild(cv); ctx = cv.getContext('2d');
        const st = document.createElement('style'); st.id = 'ptr-style';
        st.textContent =
          '.ptr-canvas{position:fixed;inset:0;z-index:55;pointer-events:none;display:none}' +
          '.ptr-canvas.on{display:block}' +
          '.ptr-canvas.laser{cursor:none}' +
          '.ptr-canvas.pen{cursor:crosshair;pointer-events:auto}' +
          '.ptr-menu{position:fixed;z-index:70;min-width:200px;padding:6px 0;border-radius:10px;background:#fff;box-shadow:0 12px 40px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.08);border:1px solid rgba(10,37,64,.12);font:500 14px/1.4 Inter,"Noto Sans SC",sans-serif;color:#0a2540;display:none}' +
          '.ptr-menu.on{display:block}' +
          '.ptr-menu .h{padding:6px 14px 4px;font:700 11px/1.4 "JetBrains Mono",monospace;letter-spacing:.1em;color:#8898aa;text-transform:uppercase}' +
          '.ptr-menu .it{display:flex;align-items:center;gap:10px;padding:7px 14px;cursor:pointer;white-space:nowrap}' +
          '.ptr-menu .it:hover{background:#f0f3f7}' +
          '.ptr-menu .it.on{color:#1d4ed8;font-weight:600}' +
          '.ptr-menu .it .k{margin-left:auto;font:600 11px/1 "JetBrains Mono",monospace;color:#8898aa;padding-left:18px}' +
          '.ptr-menu .sw{width:12px;height:12px;border-radius:50%;flex:none}' +
          '.ptr-menu hr{border:0;border-top:1px solid rgba(10,37,64,.08);margin:6px 0}';
        document.head.appendChild(st);
        menu = document.createElement('div'); menu.className = 'ptr-menu';
        menu.innerHTML =
          '<div class="h">指针</div>' +
          '<div class="it" data-m="off"><span class="sw" style="background:#8898aa"></span>关闭<span class="k">Esc</span></div>' +
          '<div class="it" data-m="laser"><span class="sw" style="background:#e0445a"></span>激光笔<span class="k">L</span></div>' +
          '<div class="it" data-m="pen"><span class="sw" style="background:#f5c518"></span>荧光笔<span class="k">H</span></div>' +
          '<hr><div class="it" data-m="clear"><span class="sw" style="background:#fff;border:1px solid #cbd5e1"></span>清除笔迹<span class="k">C</span></div>' +
          '<div class="it" data-m="mag"><span class="sw" style="background:#1d4ed8"></span>放大（Z）<span class="k">Z</span></div>';
        document.body.appendChild(menu);
        menu.addEventListener('click', function (e) {
          const it = e.target.closest('.it'); if (!it) return;
          const m = it.getAttribute('data-m');
          if (m === 'clear') { clear(); return; }
          if (m === 'mag') { set('off'); Mag && Mag.enter(); return; }
          set(m === 'off' ? 'off' : (mode === m ? 'off' : m));
        });
        resize(); window.addEventListener('resize', resize);
        cv.addEventListener('mousedown', onDown); cv.addEventListener('mousemove', onMove);
        cv.addEventListener('mouseup', onUp); cv.addEventListener('mouseleave', onUp);
      }
      function resize() {
        const d = window.devicePixelRatio || 1;
        cv.width = window.innerWidth * d; cv.height = window.innerHeight * d;
        cv.style.width = window.innerWidth + 'px'; cv.style.height = window.innerHeight + 'px';
        ctx.setTransform(d, 0, 0, d, 0, 0);
      }
      function sync() {
        cv.className = 'ptr-canvas ' + (mode === 'off' ? '' : 'on ' + mode);
        document.documentElement.setAttribute('data-ptr', mode);
        /* Pen must receive the pointer itself; laser only tracks the global
         * cursor. In both modes pages must not eat events under the tool. */
        const lock = mode !== 'off';
        if (lock !== lockPrev) {
          lockPrev = lock;
          if (lock) { lockPrev = lock; }
        }
        document.querySelectorAll('iframe.deck-frame').forEach(f => { f.style.pointerEvents = lock ? 'none' : ''; });
        if (!lock && typeof afterPtrUnlock === 'function') afterPtrUnlock();
        menu.classList.toggle('on', false);
        menu.querySelectorAll('.it').forEach(it => it.classList.toggle('on', it.getAttribute('data-m') === mode));
        if (mode !== 'laser') { trail = []; ctx.clearRect(0, 0, cv.width, cv.height); redraw(); }
      }
      function onDown(e) {
        if (mode !== 'pen') return;
        drawing = true; last = { x: e.clientX, y: e.clientY };
        trail.push({ pts: [last], kind: 'pen' });
        e.preventDefault();
      }
      function onMove(e) {
        if (mode === 'laser') { trail.push({ x: e.clientX, y: e.clientY, t: performance.now() }); loop(); }
        else if (mode === 'pen' && drawing) {
          trail[trail.length - 1].pts.push({ x: e.clientX, y: e.clientY });
          redraw();
        }
      }
      function onUp() { drawing = false; last = null; }
      function redraw() {
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const s of trail) {
          if (s.kind !== 'pen') continue;
          ctx.strokeStyle = 'rgba(245,197,24,.55)'; ctx.lineWidth = 14;
          ctx.beginPath(); s.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke();
        }
      }
      function loop() {
        cancelAnimationFrame(raf);
        const now = performance.now();
        trail = trail.filter(p => now - p.t < 450);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        if (trail.length > 1) {
          for (let i = 1; i < trail.length; i++) {
            const a = trail[i], b = trail[i - 1], k = 1 - (now - a.t) / 450;
            ctx.strokeStyle = 'rgba(224,68,90,' + (0.55 * k).toFixed(3) + ')'; ctx.lineWidth = 10 * k + 2;
            ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke();
          }
        }
        const h = trail[trail.length - 1];
        if (h) {
          const g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 18);
          g.addColorStop(0, 'rgba(255,80,100,.95)'); g.addColorStop(.4, 'rgba(224,68,90,.5)'); g.addColorStop(1, 'rgba(224,68,90,0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(h.x, h.y, 18, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#e0445a'; ctx.beginPath(); ctx.arc(h.x, h.y, 5, 0, Math.PI * 2); ctx.fill();
        }
        if (trail.length) raf = requestAnimationFrame(loop);
      }
      function clear() { trail = []; ctx && ctx.clearRect(0, 0, cv.width, cv.height); }
      function set(m) {
        ensure();
        if (m === 'mag') { set('off'); Mag && Mag.enter(); return; }
        if (m !== 'off' && typeof Mag !== 'undefined') Mag.exit();   /* mutually exclusive */
        mode = m; sync();
        if (mode === 'pen') { cv.style.pointerEvents = 'auto'; }
        if (mode === 'laser') document.addEventListener('mousemove', onMove); else document.removeEventListener('mousemove', onMove);
        if (mode === 'off') clear();
      }
      /* Right-click menu */
      document.addEventListener('contextmenu', function (e) {
        ensure();
        e.preventDefault();
        menu.classList.add('on');
        const x = Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8);
        const y = Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8);
        menu.style.left = x + 'px'; menu.style.top = y + 'px';
      });
      document.addEventListener('mousedown', function (e) { if (menu && !menu.contains(e.target)) menu.classList.remove('on'); }, true);
      /* Keys: L laser, H highlighter, C clear, Esc off. Ignore when typing. */
      document.addEventListener('keydown', function (e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target && e.target.tagName) || ''; if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
        const k = e.key.toLowerCase();
        if (k === 'l') { e.preventDefault(); set(mode === 'laser' ? 'off' : 'laser'); }
        else if (k === 'h') { e.preventDefault(); set(mode === 'pen' ? 'off' : 'pen'); }
        else if (k === 'c' && mode !== 'off') { e.preventDefault(); clear(); }
        else if (e.key === 'Escape' && mode !== 'off') { e.preventDefault(); set('off'); }
      }, true);
      return { set: set, clear: clear, get mode() { return mode; }, hookUnlock: function (f) { afterPtrUnlock = f; } };
    })();
    var afterPtrUnlock = null;

    /* ===== custom logo (issue #11) =====
     * Deliberately initialised BEFORE the preview-mode branch below: the
     * presenter's "pixel-perfect" preview is the audience view, so it has to
     * carry the logo too. A hand-authored <img class="deck-logo"> is left
     * exactly where it is — base.css styles both paths identically, so a deck
     * can have a logo with runtime.js absent entirely.
     */
    const logoEl = (function initLogo(){
      const attr = (n) => document.body.getAttribute(n) || document.documentElement.getAttribute(n);
      let el = deck.querySelector(':scope > .deck-logo');
      if (!el) {
        const src = attr('data-logo');
        if (!src) return null;
        el = document.createElement('img');
        el.className = 'deck-logo';
        el.src = src;
        el.alt = attr('data-logo-alt') || '';
        deck.appendChild(el);
      }
      if (!el.hasAttribute('data-pos')) {
        el.setAttribute('data-pos', attr('data-logo-position') || 'top-right');
      }
      /* Custom props go on .deck, not on the element: the element inherits
         them, and the print rules (which paint the logo per page on
         .slide::after) can read them too. An inline --logo-* on a
         hand-authored element wins for the element, so mirror it up. */
      const mirror = (attrName, prop) => {
        const v = (attrName && attr(attrName)) || el.style.getPropertyValue(prop);
        if (v) deck.style.setProperty(prop, v.trim());
      };
      mirror('data-logo-size', '--logo-size');
      mirror('data-logo-opacity', '--logo-opacity');
      mirror(null, '--logo-inset-x');
      mirror(null, '--logo-inset-y');

      /* Print can't use the element itself — see the @media print note in
         base.css. Hand the URL and the corner to the per-page painter.
         Use el.src, not getAttribute('src'): a relative url() inside a custom
         property is resolved against the stylesheet that *uses* the var()
         (assets/base.css), not against the deck, so it must be absolute. */
      const src = el.src;
      if (src) {
        deck.style.setProperty('--logo-print', 'url("' + src.replace(/["\\]/g, '\\$&') + '")');
        deck.setAttribute('data-logo-print', el.getAttribute('data-pos'));
      }
      return el;
    })();

    /* Per-slide opt-out: <section class="slide" data-no-logo> — covers and
       full-bleed image slides usually carry their own branding. */
    function syncLogo(slide){
      if (!logoEl) return;
      logoEl.style.display = (slide && slide.hasAttribute('data-no-logo')) ? 'none' : '';
    }

    const previewOnlyIdx = getPreviewIdx();
    const isPreviewMode = previewOnlyIdx >= 0 &&
      (isDeckShell ? previewOnlyIdx < entries.length : previewOnlyIdx < slides.length);

    /* ================= DECK SHELL (paginated decks) =================
     * The shell owns every interaction: keyboard, wheel, touch, progress
     * bar, notes drawer, overview, themes, presenter window. Each page is a
     * standalone one-slide deck loaded with ?preview=1 and driven over the
     * preview protocol below — postMessage only, so this works from file://
     * where script access across frames is blocked.
     */
    if (isDeckShell) {
      const CW = parseInt(deck.getAttribute('data-w'), 10) || 1920;
      const CH = parseInt(deck.getAttribute('data-h'), 10) || 1080;
      const total = entries.length;

      /* ----- theme state (shell-owned; pages follow on every change) ----- */
      const rootEl = document.documentElement;
      const themesAttr = rootEl.getAttribute('data-themes') || document.body.getAttribute('data-themes');
      const themeList = themesAttr ? themesAttr.split(',').map(s => s.trim()).filter(Boolean) : [];
      let themeIdx = 0;
      const tl0 = document.getElementById('theme-link');
      const tl0m = tl0 ? /([^\/]+)\.css$/.exec(tl0.getAttribute('href') || '') : null;
      let curTheme = (tl0m && tl0m[1]) || themeList[0] || '';

      /* ----- presenter preview passthrough: index.html?preview=N -----
       * The presenter window loads the SHELL with ?preview=N (exactly like a
       * legacy deck). Shell shows one page iframe, no chrome, and speaks the
       * same preview protocol upward; preview-goto swaps the page file. */
      if (isPreviewMode) {
        let pShown = Math.min(previewOnlyIdx, total - 1);
        const frame = document.createElement('iframe');
        frame.className = 'deck-frame';
        frame.tabIndex = -1;
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:none;pointer-events:none';
        deck.appendChild(frame);
        function pageUrl(n) {
          const u = new URL(entries[n].src, location.href);
          u.searchParams.set('preview', '1');
          return u.href;
        }
        function pload(n) { frame.src = pageUrl(n); }
        pload(pShown);
        document.documentElement.setAttribute('data-preview', '1');
        document.body.setAttribute('data-preview', '1');
        window.addEventListener('message', function (e) {
          if (!e.data) return;
          if (e.data.type === 'preview-goto') {
            const n = parseInt(e.data.idx, 10);
            if (n >= 0 && n < total && n !== pShown) { pShown = n; pload(n); }
          } else if (e.data.type === 'preview-theme' && e.data.name) {
            /* the page owns its theme link */
            try { frame.contentWindow.postMessage({ type: 'preview-theme', name: e.data.name }, '*'); } catch (err) {}
          } else if (e.data.type === 'preview-ready' && e.source === frame.contentWindow) {
            /* relay the page's rich ready payload to our own embedder */
            if (logoEl) logoEl.style.display = e.data.noLogo ? 'none' : '';
            try { window.parent.postMessage(e.data, '*'); } catch (err) {}
          }
        });
        try { window.parent && window.parent.postMessage({ type: 'preview-ready' }, '*'); } catch (e) {}
        return;
      }

      /* ----- page frames, stacked like .slide elements used to be ----- */
      const frameStyle = document.createElement('style');
      frameStyle.textContent =
        '.deck-frame{position:absolute;inset:0;width:100%;height:100%;border:none;opacity:0;pointer-events:none;background:var(--bg);' +
        'transition:opacity .5s var(--ease),transform .5s var(--ease);transform:translateX(30px)}' +
        '.deck-frame.is-active{opacity:1;transform:translateX(0);z-index:2}' +
        '.deck-frame.is-prev{transform:translateX(-30px)}';
      document.head.appendChild(frameStyle);

      function pageUrl(n) {
        const u = new URL(entries[n].src, location.href);
        u.searchParams.set('preview', '1');
        return u.href;
      }
      function postTo(i, msg) { try { frames[i].contentWindow.postMessage(msg, '*'); } catch (e) {} }

      /* Lazy window: frames are created empty (no src) and only filled for
       * [current-2, current+2]. A cold first open then fetches a few pages'
       * resources instead of the whole deck (~300 requests / ~8.5MB). */
      const LAZY_RADIUS = 2;
      const loaded = entries.map(() => false);
      const frames = entries.map((en, i) => {
        const f = document.createElement('iframe');
        f.className = 'deck-frame';
        f.tabIndex = -1;
        f.title = en.title || ('Slide ' + (i + 1));
        deck.appendChild(f);
        return f;
      });
      function ensureLoaded(n) {
        for (let j = Math.max(0, n - LAZY_RADIUS); j <= Math.min(total - 1, n + LAZY_RADIUS); j++) {
          if (loaded[j]) continue;
          loaded[j] = true;
          frames[j].src = pageUrl(j);
        }
        /* Hidden drill-down pages are always preloaded: they sit far from the
         * opener in the manifest, so the lazy window never reaches them, and a
         * click-to-open would otherwise stall on a cold fetch. They are few. */
        for (let j = 0; j < total; j++) {
          if (entries[j].hidden && !loaded[j]) { loaded[j] = true; frames[j].src = pageUrl(j); }
        }
      }

      /* Per-page metadata reported by the pages themselves via the extended
       * preview-ready payload (notes / title / noLogo / interactive). */
      const meta = entries.map(() => ({ ready: false, title: '', notes: '', noLogo: false, interactive: false }));
      let shownIdx = -1;
      let idx = 0;
      let openerIdx = -1;   /* last visible page shown before a #hidden drill-down */

      /* Visible numbering: hidden pages are not counted and not numbered, so
       * the narrative reads 1..N without gaps. A hidden page gets current=0,
       * which the page footer renders as a "click to return" hint instead. */
      const visibleCount = entries.filter(e => !e.hidden).length;
      function visibleIndex(i) {
        if (entries[i].hidden) return 0;
        let k = 0; for (let j = 0; j < i; j++) if (!entries[j].hidden) k++;
        return k + 1;
      }
      function pushMeta(i) { postTo(i, { type: 'preview-meta', current: visibleIndex(i), total: visibleCount }); }

      window.addEventListener('message', function (e) {
        if (!e.data) return;
        if (e.data.type === 'preview-ready') {
          const i = frames.findIndex(f => f.contentWindow === e.source);
          if (i < 0) return;   /* overview thumbnails post too; they are not deck frames */
          meta[i] = {
            ready: true,
            title: e.data.title || entries[i].title || ('Slide ' + (i + 1)),
            notes: e.data.notes || '',
            noLogo: !!e.data.noLogo,
            interactive: !!e.data.interactive
          };
          if (meta[i].interactive && i === idx) frames[i].style.pointerEvents = 'auto';
          if (curTheme) postTo(i, { type: 'preview-theme', name: curTheme });
          if (i === idx) {
            /* Lazy-loaded current page arriving late: refresh what go() set
             * from meta while the page was still loading. */
            if (logoEl) logoEl.style.display = meta[i].noLogo ? 'none' : '';
            notes.innerHTML = meta[i].notes || '';
            pushMeta(i);
          }
          return;
        }
        /* A page that owns the keyboard (interactive embed, e.g. a nested
         * app) hands back what it did not consume. Only the CURRENT frame
         * may ask. preview-nav {delta} moves the deck; preview-key {key}
         * replays one key through the shell handler above. */
        if (idx < 0 || e.source !== frames[idx].contentWindow) return;
        if (e.data.type === 'preview-nav' && typeof e.data.toSrc === 'string') {
          /* Target by manifest file name (stable across inserts/reorders):
           * "10-detail-aws.html" or "slides/10-detail-aws.html". */
          const want = e.data.toSrc.replace(/^.*\//, '');
          const k = entries.findIndex(en => en.src.replace(/^.*\//, '') === want);
          if (k >= 0) go(k);
        } else if (e.data.type === 'preview-nav' && e.data.back) {
          /* Return to the page that opened the current drill-down. */
          if (openerIdx >= 0) go(openerIdx);
        } else if (e.data.type === 'preview-nav' && typeof e.data.to === 'number') {
          /* Absolute target (legacy): index in the manifest. */
          go(e.data.to);
        } else if (e.data.type === 'preview-nav' && typeof e.data.delta === 'number') {
          go(step(idx, e.data.delta));
        } else if (e.data.type === 'preview-key' && typeof e.data.key === 'string') {
          handleKey({ key: e.data.key, metaKey: false, ctrlKey: false, altKey: false, preventDefault: function () {} });
        } else if (e.data.type === 'preview-wheel' && typeof e.data.deltaY === 'number' && wheelFeed) {
          wheelFeed(e.data.deltaY * (e.data.deltaMode === 1 ? 40 : 1));
        }
      });

      /* ===== progress bar ===== */
      let bar = document.querySelector('.progress-bar');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'progress-bar';
        bar.innerHTML = '<span></span>';
        document.body.appendChild(bar);
      }
      const barFill = bar.querySelector('span');

      /* ===== notes overlay (N key) ===== */
      let notes = document.querySelector('.notes-overlay');
      if (!notes) {
        notes = document.createElement('div');
        notes.className = 'notes-overlay';
        document.body.appendChild(notes);
      }

      /* ===== magnifier (Z) styles ===== */
  (function () {
    if (document.getElementById('mag-style')) return;
    const st = document.createElement('style'); st.id = 'mag-style';
    st.textContent =
      '.mag-mask{position:fixed;inset:0;z-index:60;pointer-events:none;display:none;cursor:crosshair}' +
      '.mag-mask.on{display:block}' +
      '.mag-loupe{position:absolute;border:2px solid #fff;border-radius:10px;box-shadow:0 0 0 9999px rgba(8,10,20,.55),0 12px 40px rgba(0,0,0,.35);box-sizing:border-box}' +
      '.mag-tip{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:61;padding:8px 16px;border-radius:999px;background:rgba(20,22,30,.85);color:#fff;font:600 14px/1.4 Inter,"Noto Sans SC",sans-serif;display:none;pointer-events:none}' +
      '.mag-tip.on{display:block}' +
      'html[data-mag="zoomed"] .deck-frame{cursor:grab}html[data-mag="zoomed"] .deck-frame:active{cursor:grabbing}';
    document.head.appendChild(st);
  })();

  /* ===== overview grid (O key) — built lazily, thumbs are mini iframes ===== */
      let overview = null;
      function buildOverview() {
        overview = document.createElement('div');
        overview.className = 'overview';
        entries.forEach((en, i) => {
          if (en.hidden) return;
          const t = document.createElement('div');
          t.className = 'thumb';
          t.style.padding = '0 0 56.25% 0';
          t.style.height = '0';
          t.style.position = 'relative';
          t.style.overflow = 'hidden';

          const mini = document.createElement('iframe');
          mini.className = 'mini-slide';
          mini.tabIndex = -1;
          mini.style.position = 'absolute';
          mini.style.top = '0';
          mini.style.left = '0';
          mini.style.width = CW + 'px';
          mini.style.height = CH + 'px';
          mini.style.transformOrigin = 'top left';
          mini.style.pointerEvents = 'none';
          mini.style.border = 'none';
          mini.style.background = 'var(--bg)';
          mini.src = pageUrl(i);
          t.appendChild(mini);

          const overlay = document.createElement('div');
          overlay.style.position = 'absolute';
          overlay.style.inset = '0';
          overlay.style.background = 'linear-gradient(to bottom, rgba(0,0,0,0.2) 0%, transparent 40%, transparent 60%, rgba(0,0,0,0.8) 100%)';
          overlay.style.color = '#fff';
          overlay.style.zIndex = '10';
          overlay.style.pointerEvents = 'none';

          const n = document.createElement('div');
          n.className = 'n';
          n.textContent = i + 1;
          n.style.position = 'absolute';
          n.style.top = '12px';
          n.style.left = '16px';
          n.style.fontWeight = '700';
          n.style.fontSize = '16px';
          n.style.color = '#fff';
          n.style.textShadow = '0 1px 4px rgba(0,0,0,0.8)';

          const text = document.createElement('div');
          text.className = 't';
          text.textContent = (en.title || meta[i].title || ('Slide ' + (i + 1))).trim().slice(0, 80);
          text.style.position = 'absolute';
          text.style.bottom = '12px';
          text.style.left = '16px';
          text.style.right = '16px';
          text.style.fontWeight = '600';
          text.style.fontSize = '14px';
          text.style.color = '#fff';
          text.style.textShadow = '0 1px 4px rgba(0,0,0,0.8)';

          overlay.appendChild(n);
          overlay.appendChild(text);
          t.appendChild(overlay);

          t.addEventListener('click', () => { go(i); toggleOverview(false); });
          overview.appendChild(t);
        });
        document.body.appendChild(overview);
      }

      /* ===== navigation ===== */
      /* Next/previous non-hidden page from `from`. Hidden pages are drill-down
       * targets, not stops on the narrative path; go(n) itself still reaches them. */
      function step(from, dir) {
        let n = from;
        do { n += dir; } while (n >= 0 && n < total && entries[n].hidden);
        /* Past the last visible page (or before the first): stay put. Without
         * this, go() would clamp onto a trailing hidden page. */
        return (n < 0 || n >= total) ? from : n;
      }
      /* Hook the magnifier calls after it exits, so each frame's pointer
       * state is restored exactly as go() does (Mag is defined earlier and
       * cannot see meta/idx). */
      var afterExit = function () { go(idx, true); };
      /* When a pointer tool is switched off, restore each frame's pointer
       * state exactly as go() does (Ptr is defined earlier, no meta/idx). */
      if (typeof Ptr !== 'undefined' && Ptr.hookUnlock) Ptr.hookUnlock(function () {
        document.querySelectorAll('iframe.deck-frame').forEach((f, i) => {
          f.style.pointerEvents = (i === idx && meta[i] && meta[i].interactive) ? 'auto' : '';
        });
      });
      function go(n, fromRemote) {
        if (document.documentElement.getAttribute('data-mag-lock') === '1') return;   /* magnifier active */
        n = Math.max(0, Math.min(total - 1, n));
        ensureLoaded(n);
        frames.forEach((f, i) => {
          f.classList.toggle('is-active', i === n);
          f.classList.toggle('is-prev', i < n);
          /* Interactive pages take clicks ONLY while active. A hidden page
           * with a stale inline pointer-events:auto would swallow clicks
           * aimed at the active one (css .deck-frame is pe:none, and inline
           * style would otherwise override it forever). */
          f.style.pointerEvents = (i === n && meta[i].interactive) ? 'auto' : '';
        });
        if (shownIdx >= 0 && shownIdx !== n) postTo(shownIdx, { type: 'slide-hide' });
        shownIdx = n; idx = n;
        /* A visible page becomes the "opener" for the next hidden drill-down. */
        if (!entries[n].hidden) openerIdx = n;
        /* Re-trigger the page's entry animations and renumber its footer —
           the same housekeeping go() does for legacy in-document slides. */
        postTo(n, { type: 'slide-show' });
        if (typeof Ptr !== 'undefined' && Ptr.mode !== 'off') Ptr.set('off');   /* ink does not carry across slides */
        pushMeta(n);
        if (logoEl) logoEl.style.display = (meta[n].ready && meta[n].noLogo) ? 'none' : '';
        barFill.style.width = ((n + 1) / total * 100) + '%';
        notes.innerHTML = meta[n].ready ? (meta[n].notes || '')
                                        : '<p class="dim" style="font-size:18px">（页面加载中…）</p>';
        history.replaceState(null, '', '#/' + (n + 1));
        if (!fromRemote && bc) bc.postMessage({ type: 'go', idx: n });
      }

      /* ===== BroadcastChannel for presenter sync ===== */
      const CHANNEL_NAME = 'html-ppt-presenter-' + location.pathname;
      let bc;
      try { bc = new BroadcastChannel(CHANNEL_NAME); } catch (e) { bc = null; }

      if (bc) {
        bc.onmessage = function (e) {
          if (!e.data) return;
          if (e.data.type === 'go' && typeof e.data.idx === 'number') {
            go(e.data.idx, true);
          } else if (e.data.type === 'theme' && e.data.name) {
            const i = themeList.indexOf(e.data.name);
            if (i >= 0) themeIdx = i;
            applyTheme(e.data.name);
          }
        };
      }

      function toggleNotes(force) { notes.classList.toggle('open', force !== undefined ? force : !notes.classList.contains('open')); }
      function toggleOverview(force) {
        const isOpen = force !== undefined ? force : !(overview && overview.classList.contains('open'));
        if (!overview && !isOpen) return;
        if (!overview) buildOverview();
        overview.classList.toggle('open', isOpen);
        if (isOpen) {
          requestAnimationFrame(() => {
            const thumbs = overview.querySelectorAll('.thumb');
            if (thumbs.length) {
              const scale = thumbs[0].clientWidth / CW;
              overview.querySelectorAll('.mini-slide').forEach(m => {
                m.style.transform = 'scale(' + scale + ')';
              });
            }
          });
        }
      }

      /* ===== theme cycle (T) — shell first, then tell every page ===== */
      let themeBase = rootEl.getAttribute('data-theme-base');
      if (!themeBase) {
        const existingLink = document.getElementById('theme-link');
        if (existingLink) {
          const rawHref = existingLink.getAttribute('href') || '';
          const lastSlash = rawHref.lastIndexOf('/');
          themeBase = lastSlash >= 0 ? rawHref.substring(0, lastSlash + 1) : 'assets/themes/';
        } else {
          themeBase = 'assets/themes/';
        }
      }
      function applyTheme(name) {
        let link = document.getElementById('theme-link');
        if (!link) {
          link = document.createElement('link');
          link.rel = 'stylesheet';
          link.id = 'theme-link';
          document.head.appendChild(link);
        }
        link.href = themeBase + name + '.css';
        rootEl.setAttribute('data-theme', name);
        curTheme = name;
        const ind = document.querySelector('.theme-indicator');
        if (ind) ind.textContent = name;
        frames.forEach((f, i) => postTo(i, { type: 'preview-theme', name: name }));
      }
      function cycleTheme(fromRemote) {
        if (!themeList.length) return;
        themeIdx = (themeIdx + 1) % themeList.length;
        const name = themeList[themeIdx];
        applyTheme(name);
        if (!fromRemote && bc) bc.postMessage({ type: 'theme', name: name });
      }

      /* ===== animation cycling on the current page (A) ===== */
      let animIdx = 0;
      function cycleAnim() {
        animIdx = (animIdx + 1) % ANIMS.length;
        const a = ANIMS[animIdx];
        postTo(idx, { type: 'preview-anim', name: a });
        const ind = document.querySelector('.anim-indicator');
        if (ind) ind.textContent = a;
      }

      /* ===== presenter mode — same builder, manifest-fed metadata ===== */
      let presenterWin = null;
      function openPresenterWindow() {
        if (presenterWin && !presenterWin.closed) {
          presenterWin.focus();
          return;
        }
        const deckUrl = location.protocol + '//' + location.host + location.pathname;
        const slideMeta = entries.map((en, i) => ({
          title: en.title || meta[i].title || ('Slide ' + (i + 1)),
          notes: meta[i].notes || ''
        }));
        const currentTheme = curTheme || '';
        presenterWin = window.open('', 'html-ppt-presenter', 'width=1280,height=820,menubar=no,toolbar=no');
        if (!presenterWin) {
          alert('请允许弹出窗口以使用演讲者视图');
          return;
        }
        presenterWin.document.open();
        presenterWin.document.write(buildPresenterHTML(deckUrl, slideMeta, total, idx, CHANNEL_NAME, currentTheme));
        presenterWin.document.close();
      }

      function fullscreen() {
        const el = document.documentElement;
        if (!document.fullscreenElement) el.requestFullscreen && el.requestFullscreen();
        else document.exitFullscreen && document.exitFullscreen();
      }

      /* Named so pages can hand keys back via preview-key (below) */
      function handleKey(e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
        switch (e.key) {
          case 'ArrowRight': case ' ': case 'PageDown': case 'Enter': go(step(idx, 1)); e.preventDefault(); break;
          case 'ArrowLeft': case 'PageUp': case 'Backspace': go(step(idx, -1)); e.preventDefault(); break;
          case 'Home': go(0); break;
          case 'End': go(total - 1); break;
          case 'f': case 'F': fullscreen(); break;
          case 's': case 'S': openPresenterWindow(); break;
          case 'n': case 'N': toggleNotes(); break;
          case 'o': case 'O': toggleOverview(); break;
          case 't': case 'T': cycleTheme(); break;
          case 'a': case 'A': cycleAnim(); break;
          case 'Escape': toggleOverview(false); toggleNotes(false); break;
        }
      }
      document.addEventListener('keydown', handleKey);

      /* ===== Touch navigation — same gesture rules as legacy ===== */
      (function initTouchNav() {
        var SWIPE_MIN_PX = 50;
        var SWIPE_RATIO = 1.5;
        var SWIPE_MAX_MS = 800;
        var x0 = 0, y0 = 0, t0 = 0, tracking = false;
        function interactive(target) {
          if (!target || !target.closest) return false;
          return !!target.closest('.overview, .notes-overlay, a, button, input, textarea, select, [data-no-swipe]');
        }
        document.addEventListener('touchstart', function (e) {
          if (e.touches.length !== 1 || interactive(e.target)) { tracking = false; return; }
          x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
          tracking = true;
        }, { passive: true });
        document.addEventListener('touchmove', function (e) {
          if (e.touches.length > 1) tracking = false;
        }, { passive: true });
        document.addEventListener('touchend', function (e) {
          if (!tracking) return;
          tracking = false;
          var t = e.changedTouches && e.changedTouches[0];
          if (!t) return;
          if (Date.now() - t0 > SWIPE_MAX_MS) return;
          var dx = t.clientX - x0, dy = t.clientY - y0;
          if (Math.abs(dx) < SWIPE_MIN_PX) return;
          if (Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return;
          go(step(idx, dx < 0 ? 1 : -1));
        }, { passive: true });
        document.addEventListener('touchcancel', function () { tracking = false; }, { passive: true });
      })();

      /* ===== Wheel navigation — pages never see the wheel, the shell does.
       * Interactive pages (pointer-events:auto iframes) can't be seen through,
       * so they relay their wheel back via the preview-wheel message; it feeds
       * the SAME accumulator below, keeping the feel identical on every page. */
      var wheelFeed = null;
      (function initWheelNav() {
        var LINE        = 40;
        var THRESHOLD   = 60;
        var COOLDOWN_MS = 650;
        var acc = 0, lastFlip = 0;
        wheelFeed = function (deltaLinear) {
          var now = Date.now();
          if (now - lastFlip < COOLDOWN_MS) { acc = 0; return; }
          acc += deltaLinear;
          if (Math.abs(acc) < THRESHOLD) return;
          lastFlip = now;
          var dir = acc > 0 ? 1 : -1;
          acc = 0;
          go(step(idx, dir));
        };
        function interactive(target) {
          if (!target || !target.closest) return false;
          return !!target.closest('.overview, .notes-overlay, .notes, pre, [data-no-wheel]');
        }
        document.addEventListener('wheel', function (e) {
          if (overview && overview.classList.contains('open')) return;
          if (interactive(e.target)) return;
          wheelFeed(e.deltaY * (e.deltaMode === 1 ? LINE : 1));
        }, { passive: true });
      })();

      /* ===== hash deep-link ===== */
      function fromHash() {
        const m = /^#\/(\d+)/.exec(location.hash || '');
        if (m) go(Math.max(0, parseInt(m[1], 10) - 1));
      }
      window.addEventListener('hashchange', fromHash);
      fromHash();
      go(idx);

      return;
    }


    /* ===== Preview-only mode: show one slide, hide everything else ===== */
    if (isPreviewMode) {
      let shown = -1;
      function replayAnims(slide) {
        if (!slide) return;
        slide.querySelectorAll('[data-anim]').forEach(el => {
          const a = el.getAttribute('data-anim');
          el.classList.remove('anim-' + a);
          void el.offsetWidth;
          el.classList.add('anim-' + a);
        });
        /* counter-up numbers re-run too — the legacy go() does this for the
           active slide, and a paginated parent can only ask us to replay. */
        slide.querySelectorAll('.counter').forEach(el => {
          const target = parseFloat(el.getAttribute('data-to') || el.textContent);
          const dur = parseInt(el.getAttribute('data-dur') || '1200', 10);
          const start = performance.now();
          function tick(now) {
            const t = Math.min(1, (now - start) / dur);
            const v = target * (1 - Math.pow(1 - t, 3));
            el.textContent = (target % 1 === 0) ? Math.round(v) : v.toFixed(1);
            if (t < 1) requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
        if (window.__hpxReinit) { try { window.__hpxReinit(slide); } catch (e) {} }
      }
      function stopFx() {
        const active = window.__hpxActive;
        if (!active) return;
        active.forEach(h => { if (h && typeof h.stop === 'function') { try { h.stop(); } catch (e) {} } });
        active.clear();
      }
      function showSlide(i) {
        const changed = (i !== shown);
        shown = i;
        slides.forEach((s, j) => {
          const active = (j === i);
          s.classList.toggle('is-active', active);
          s.style.display = active ? '' : 'none';
          if (active) {
            s.style.opacity = '1';
            s.style.transform = 'none';
            s.style.pointerEvents = 'auto';
          }
        });
        /* A newly shown slide replays its entry animations, so a paginated
         * parent (or the presenter preview) sees the same entrance the
         * audience sees. Same-slide gotos stay quiet. */
        if (changed) replayAnims(slides[i]);
      }
      showSlide(previewOnlyIdx);
      syncLogo(slides[previewOnlyIdx]);
      /* Hide chrome that the presenter shouldn't see in preview */
      const hideSel = '.progress-bar, .notes-overlay, .overview, ' + NOTE_SEL;
      document.querySelectorAll(hideSel).forEach(el => { el.style.display = 'none'; });
      document.documentElement.setAttribute('data-preview', '1');
      document.body.setAttribute('data-preview', '1');
      /* Auto-detect theme base path for theme switching in preview mode */
      function getPreviewThemeBase() {
        const base = document.documentElement.getAttribute('data-theme-base');
        if (base) return base;
        const tl = document.getElementById('theme-link');
        if (tl) {
          const raw = tl.getAttribute('href') || '';
          const ls = raw.lastIndexOf('/');
          if (ls >= 0) return raw.substring(0, ls + 1);
        }
        return 'assets/themes/';
      }
      const previewThemeBase = getPreviewThemeBase();

      /* ===== preview message protocol =====
       * Spoken by BOTH embedders: the paginated deck shell and the presenter
       * window (which may sit above a shell that relays to a page).
       *   preview-goto  {idx}            show slide idx, replaying entry animations
       *   preview-theme {name}           swap the theme CSS link
       *   slide-show                     replay entry animations + FX (paginated decks)
       *   slide-hide                     stop FX (this page is covered by another)
       *   preview-anim    {name}         apply one animation (parent's A key)
       *   preview-meta    {current,total} renumber .slide-number footer chrome
       */
      window.addEventListener('message', function(e) {
        if (!e.data) return;
        const slide = slides[shown] || slides[previewOnlyIdx];
        if (e.data.type === 'preview-goto') {
          const n = parseInt(e.data.idx, 10);
          if (n >= 0 && n < slides.length) { showSlide(n); syncLogo(slides[n]); }
        } else if (e.data.type === 'preview-theme' && e.data.name) {
          let link = document.getElementById('theme-link');
          if (!link) {
            link = document.createElement('link');
            link.rel = 'stylesheet';
            link.id = 'theme-link';
            document.head.appendChild(link);
          }
          link.href = previewThemeBase + e.data.name + '.css';
          document.documentElement.setAttribute('data-theme', e.data.name);
        } else if (e.data.type === 'slide-show') {
          replayAnims(slide);
        } else if (e.data.type === 'slide-hide') {
          stopFx();
        } else if (e.data.type === 'preview-anim' && e.data.name) {
          const a = String(e.data.name);
          const target = (slide && slide.querySelector('[data-anim-target]')) || slide;
          if (target) {
            ANIMS.forEach(x => target.classList.remove('anim-' + x));
            void target.offsetWidth;
            target.classList.add('anim-' + a);
            target.setAttribute('data-anim', a);
          }
        } else if (e.data.type === 'preview-meta') {
          const cur = parseInt(e.data.current, 10), tot = parseInt(e.data.total, 10);
          if (cur > 0 && tot > 0) {
            document.querySelectorAll('.slide-number').forEach(el => {
              el.setAttribute('data-current', cur);
              el.setAttribute('data-total', tot);
            });
          }
        }
      });
      /* Signal to parent that this preview iframe is ready. The paginated
       * shell also reads the extra fields — the parent must not reach into
       * this document (cross-origin under file://), so notes/title/logo
       * opt-outs ride along. Legacy listeners only check .type and ignore
       * the rest. */
      /* Interactive pages own the pointer, so the shell's wheel listener never
       * fires while the cursor is over them. Relay the wheel back to the shell
       * (preview-wheel) so paging feels identical on every page. Elements that
       * legitimately scroll in-page (code blocks, textareas, [data-no-wheel])
       * keep their wheel. */
      if (document.body.hasAttribute('data-interactive')) {
        var LINE = 40;
        var wheelInteractive = function (t) {
          return !!(t && t.closest && t.closest('pre, textarea, select, [data-no-wheel], [contenteditable="true"]'));
        };
        var wheelLock = 0;
        document.addEventListener('wheel', function (e) {
          if (e.defaultPrevented || wheelInteractive(e.target)) return;
          var now = Date.now();
          if (now < wheelLock) return;
          wheelLock = now + 120;           /* one relay per 120ms, the shell accumulates */
          try { parent.postMessage({ type: 'preview-wheel', deltaY: e.deltaY, deltaMode: e.deltaMode }, '*'); } catch (err) {}
        }, { passive: true });
      }
      const readySlide = slides[previewOnlyIdx];
      const readyNote = readySlide.querySelector(NOTE_SEL);
      try {
        window.parent && window.parent.postMessage({
          type: 'preview-ready',
          title: readySlide.getAttribute('data-title') || '',
          notes: readyNote ? readyNote.innerHTML : '',
          noLogo: readySlide.hasAttribute('data-no-logo'),
          interactive: document.body.hasAttribute('data-interactive')
        }, '*');
      } catch(e) {}
      return;
    }

    let idx = 0;
    const total = slides.length;

    /* ===== BroadcastChannel for presenter sync ===== */
    const CHANNEL_NAME = 'html-ppt-presenter-' + location.pathname;
    let bc;
    try { bc = new BroadcastChannel(CHANNEL_NAME); } catch(e) { bc = null; }

    // Are we running inside the presenter popup? (legacy flag, now unused)
    const isPresenterWindow = false;

    /* ===== progress bar ===== */
    let bar = document.querySelector('.progress-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'progress-bar';
      bar.innerHTML = '<span></span>';
      document.body.appendChild(bar);
    }
    const barFill = bar.querySelector('span');

    /* ===== notes overlay (N key) ===== */
    let notes = document.querySelector('.notes-overlay');
    if (!notes) {
      notes = document.createElement('div');
      notes.className = 'notes-overlay';
      document.body.appendChild(notes);
    }

    /* ===== overview grid (O key) ===== */
    let overview = document.querySelector('.overview');
    if (!overview) {
      overview = document.createElement('div');
      overview.className = 'overview';
      slides.forEach((s, i) => {
        const t = document.createElement('div');
        t.className = 'thumb';
        // Force 16:9 aspect ratio robustly
        t.style.padding = '0 0 56.25% 0';
        t.style.height = '0';
        t.style.position = 'relative';
        t.style.overflow = 'hidden';

        const title = s.getAttribute('data-title') ||
          (s.querySelector('h1,h2,h3')||{}).textContent || ('Slide '+(i+1));
        
        // Create a container for the mini-slide
        const mini = document.createElement('div');
        mini.className = 'mini-slide';
        mini.style.position = 'absolute';
        mini.style.top = '0';
        mini.style.left = '0';
        mini.style.width = '1920px';
        mini.style.height = '1080px';
        mini.style.transformOrigin = 'top left';
        mini.style.pointerEvents = 'none';
        mini.style.background = 'var(--bg)';
        
        // Clone the slide content
        const clone = s.cloneNode(true);
        clone.className = 'slide is-active'; // force active styles
        clone.style.position = 'absolute';
        clone.style.inset = '0';
        clone.style.transform = 'none';
        clone.style.opacity = '1';
        clone.style.padding = '72px 96px'; // ensure padding is kept
        
        mini.appendChild(clone);
        t.appendChild(mini);

        // Add the number and title overlay
        const overlay = document.createElement('div');
        overlay.style.position = 'absolute';
        overlay.style.inset = '0';
        overlay.style.background = 'linear-gradient(to bottom, rgba(0,0,0,0.2) 0%, transparent 40%, transparent 60%, rgba(0,0,0,0.8) 100%)';
        overlay.style.color = '#fff';
        overlay.style.zIndex = '10';
        overlay.style.pointerEvents = 'none';
        
        const n = document.createElement('div');
        n.className = 'n';
        n.textContent = i + 1;
        n.style.position = 'absolute';
        n.style.top = '12px';
        n.style.left = '16px';
        n.style.fontWeight = '700';
        n.style.fontSize = '16px';
        n.style.color = '#fff';
        n.style.textShadow = '0 1px 4px rgba(0,0,0,0.8)';
        
        const text = document.createElement('div');
        text.className = 't';
        text.textContent = title.trim().slice(0,80);
        text.style.position = 'absolute';
        text.style.bottom = '12px';
        text.style.left = '16px';
        text.style.right = '16px';
        text.style.fontWeight = '600';
        text.style.fontSize = '14px';
        text.style.color = '#fff';
        text.style.textShadow = '0 1px 4px rgba(0,0,0,0.8)';
        
        overlay.appendChild(n);
        overlay.appendChild(text);
        t.appendChild(overlay);

        t.addEventListener('click', () => { go(i); toggleOverview(false); });
        overview.appendChild(t);
      });
      document.body.appendChild(overview);
    }

    /* ===== navigation ===== */
    function go(n, fromRemote){
      n = Math.max(0, Math.min(total-1, n));
      slides.forEach((s,i) => {
        s.classList.toggle('is-active', i===n);
        s.classList.toggle('is-prev', i<n);
      });
      idx = n;
      syncLogo(slides[n]);
      barFill.style.width = ((n+1)/total*100)+'%';
      const numEl = document.querySelector('.slide-number');
      if (numEl) { numEl.setAttribute('data-current', n+1); numEl.setAttribute('data-total', total); }

      // notes (bottom overlay)
      const note = slides[n].querySelector(NOTE_SEL);
      notes.innerHTML = note ? note.innerHTML : '';

      // hash
      const hashTarget = '#/'+(n+1);
      if (location.hash !== hashTarget && !isPresenterWindow) {
        history.replaceState(null,'', hashTarget);
      }

      // re-trigger entry animations
      slides[n].querySelectorAll('[data-anim]').forEach(el => {
        const a = el.getAttribute('data-anim');
        el.classList.remove('anim-'+a);
        void el.offsetWidth;
        el.classList.add('anim-'+a);
      });

      // counter-up
      slides[n].querySelectorAll('.counter').forEach(el => {
        const target = parseFloat(el.getAttribute('data-to')||el.textContent);
        const dur = parseInt(el.getAttribute('data-dur')||'1200',10);
        const start = performance.now();
        const from = 0;
        function tick(now){
          const t = Math.min(1,(now-start)/dur);
          const v = from + (target-from)*(1-Math.pow(1-t,3));
          el.textContent = (target % 1 === 0) ? Math.round(v) : v.toFixed(1);
          if (t<1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });

      // Broadcast to other window (audience ↔ presenter)
      if (!fromRemote && bc) {
        bc.postMessage({ type: 'go', idx: n });
      }
    }

    /* ===== listen for remote navigation / theme changes ===== */
    if (bc) {
      bc.onmessage = function(e) {
        if (!e.data) return;
        if (e.data.type === 'go' && typeof e.data.idx === 'number') {
          go(e.data.idx, true);
        } else if (e.data.type === 'theme' && e.data.name) {
          /* Sync theme across windows */
          const i = themes.indexOf(e.data.name);
          if (i >= 0) themeIdx = i;
          applyTheme(e.data.name);
        }
      };
    }

    function toggleNotes(force){ notes.classList.toggle('open', force!==undefined?force:!notes.classList.contains('open')); }
    function toggleOverview(force){
      const isOpen = force!==undefined ? force : !overview.classList.contains('open');
      overview.classList.toggle('open', isOpen);
      if (isOpen) {
        requestAnimationFrame(() => {
          const thumbs = overview.querySelectorAll('.thumb');
          if (thumbs.length) {
            const scale = thumbs[0].clientWidth / 1920;
            overview.querySelectorAll('.mini-slide').forEach(m => {
              m.style.transform = 'scale(' + scale + ')';
            });
          }
        });
      }
    }

    /* ========== PRESENTER MODE — Magnetic-card popup window ========== */
    /* Opens a new window with 4 draggable, resizable cards:
     *   CURRENT  — iframe(?preview=N)   pixel-perfect preview of current slide
     *   NEXT     — iframe(?preview=N+1) pixel-perfect preview of next slide
     *   SCRIPT   — large speaker notes (逐字稿)
     *   TIMER    — elapsed timer + page counter + controls
     * Cards remember position/size in localStorage.
     * Two windows sync via BroadcastChannel.
     */
    let presenterWin = null;

    function openPresenterWindow() {
      if (presenterWin && !presenterWin.closed) {
        presenterWin.focus();
        return;
      }

      // Build absolute URL of THIS deck file (without hash/query)
      const deckUrl = location.protocol + '//' + location.host + location.pathname;

      // Collect slide titles + notes (HTML strings)
      const slideMeta = slides.map((s, i) => {
        const note = s.querySelector(NOTE_SEL);
        return {
          title: s.getAttribute('data-title') ||
            (s.querySelector('h1,h2,h3')||{}).textContent || ('Slide '+(i+1)),
          notes: note ? note.innerHTML : ''
        };
      });

      /* Capture current theme so presenter previews match the audience */
      const currentTheme = root.getAttribute('data-theme') || (themes[themeIdx] || '');
      const presenterHTML = buildPresenterHTML(deckUrl, slideMeta, total, idx, CHANNEL_NAME, currentTheme);

      presenterWin = window.open('', 'html-ppt-presenter', 'width=1280,height=820,menubar=no,toolbar=no');
      if (!presenterWin) {
        alert('请允许弹出窗口以使用演讲者视图');
        return;
      }
      presenterWin.document.open();
      presenterWin.document.write(presenterHTML);
      presenterWin.document.close();
    }

    function buildPresenterHTML(deckUrl, slideMeta, total, startIdx, channelName, currentTheme) {
      /* Notes are authored HTML. Escaping "<" keeps a literal </script> in a
         slide's notes from closing the inline script that carries this JSON —
         which would kill the whole presenter init. */
      const embed = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
      const metaJSON = embed(slideMeta);
      const deckUrlJSON = embed(deckUrl);
      const channelJSON = embed(channelName);
      const themeJSON = embed(currentTheme || '');
      const storageKey = 'html-ppt-presenter:' + location.pathname;

      // Build the document as a single template string for clarity
      return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Presenter View</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    background: #1a1d24;
    background-image:
      radial-gradient(circle at 20% 30%, rgba(88,166,255,.04), transparent 50%),
      radial-gradient(circle at 80% 70%, rgba(188,140,255,.04), transparent 50%);
    color: #e6edf3;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", sans-serif;
  }
  /* Stage: positioned area where cards live */
  #stage { position: absolute; inset: 0; overflow: hidden; }

  /* Magnetic card */
  .pcard {
    position: absolute;
    background: #0d1117;
    border: 1px solid rgba(255,255,255,.1);
    border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.02);
    display: flex; flex-direction: column;
    overflow: hidden;
    min-width: 180px; min-height: 100px;
    transition: box-shadow .2s, border-color .2s;
  }

  /* Default geometry. The cards used to get position and size ONLY from
     applyLayout(), which runs at the very end of the init — so anything that
     stopped that script (a blocked inline script under CSP, a stale layout in
     localStorage, any throw in the wiring above it) left four cards collapsed
     on top of each other and just the hint bar visible (#14). These rules make
     the presenter usable with zero JS; applyLayout() overrides them with px. */
  #card-cur   { left: 16px; top: 16px;
                width: calc(55% - 24px);  height: calc((100% - 36px) * 0.62 - 16px); }
  #card-nxt   { left: calc(55% + 8px); top: 16px;
                width: calc(45% - 24px);  height: calc((100% - 36px) * 0.42 - 16px); }
  #card-notes { left: calc(55% + 8px); top: calc((100% - 36px) * 0.42 + 8px);
                width: calc(45% - 24px);  height: calc((100% - 36px) * 0.58 - 16px); }
  #card-timer { left: 16px; top: calc((100% - 36px) * 0.62 + 8px);
                width: calc(55% - 24px);  height: calc((100% - 36px) * 0.38 - 16px); }

  .pcard.dragging { box-shadow: 0 16px 48px rgba(0,0,0,.6), 0 0 0 2px rgba(88,166,255,.5); border-color: #58a6ff; transition: none; z-index: 9999; }
  .pcard.resizing { box-shadow: 0 16px 48px rgba(0,0,0,.6), 0 0 0 2px rgba(63,185,80,.5); border-color: #3fb950; transition: none; z-index: 9999; }
  .pcard:hover { border-color: rgba(88,166,255,.3); }

  /* Card header (drag handle) */
  .pcard-head {
    display: flex; align-items: center; gap: 10px;
    padding: 8px 12px;
    background: rgba(255,255,255,.04);
    border-bottom: 1px solid rgba(255,255,255,.06);
    cursor: move;
    user-select: none;
    flex-shrink: 0;
  }
  .pcard-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dot-color, #58a6ff); flex-shrink: 0; }
  .pcard-title {
    font-size: 11px; letter-spacing: .15em; text-transform: uppercase;
    font-weight: 700; color: #8b949e; flex: 1;
  }
  .pcard-meta { font-size: 11px; color: #6e7681; }

  /* Card body */
  .pcard-body { flex: 1; position: relative; overflow: hidden; min-height: 0; }

  /* Preview cards (CURRENT/NEXT) — iframe-based pixel-perfect render */
  .pcard-preview .pcard-body { background: #000; }
  .pcard-preview iframe {
    position: absolute; top: 0; left: 0;
    width: 1920px; height: 1080px;
    border: none;
    transform-origin: top left;
    pointer-events: none;
    background: transparent;
  }
  .pcard-preview .preview-end {
    position: absolute; inset: 0;
    display: flex; align-items: center; justify-content: center;
    color: #484f58; font-size: 14px; letter-spacing: .12em;
  }

  /* Notes card */
  .pcard-notes .pcard-body {
    padding: 14px 18px;
    overflow-y: auto;
    font-size: 18px; line-height: 1.75;
    color: #d0d7de;
    font-family: "Noto Sans SC", -apple-system, sans-serif;
  }
  .pcard-notes .pcard-body p { margin: 0 0 .7em 0; }
  .pcard-notes .pcard-body strong { color: #f0883e; }
  .pcard-notes .pcard-body em { color: #58a6ff; font-style: normal; }
  .pcard-notes .pcard-body code {
    font-family: "SF Mono", monospace; font-size: .9em;
    background: rgba(255,255,255,.08); padding: 1px 6px; border-radius: 4px;
  }
  .pcard-notes .empty { color: #484f58; font-style: italic; }

  /* Timer card */
  .pcard-timer .pcard-body {
    display: flex; flex-direction: column; gap: 14px;
    padding: 18px 20px; justify-content: center;
  }
  .timer-display {
    font-family: "SF Mono", "JetBrains Mono", monospace;
    font-size: 42px; font-weight: 700;
    color: #3fb950;
    letter-spacing: .04em;
    line-height: 1;
  }
  .timer-row {
    display: flex; align-items: center; gap: 12px;
    font-size: 14px; color: #8b949e;
  }
  .timer-row .label { font-size: 10px; letter-spacing: .15em; text-transform: uppercase; color: #6e7681; }
  .timer-row .val { color: #e6edf3; font-weight: 600; font-family: "SF Mono", monospace; }
  .timer-controls { display: flex; gap: 8px; flex-wrap: wrap; }
  .timer-btn {
    background: rgba(255,255,255,.06);
    border: 1px solid rgba(255,255,255,.1);
    color: #e6edf3;
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
    font-family: inherit;
  }
  .timer-btn:hover { background: rgba(88,166,255,.15); border-color: #58a6ff; }
  .timer-btn:active { transform: translateY(1px); }

  /* Resize handle */
  .pcard-resize {
    position: absolute; right: 0; bottom: 0;
    width: 18px; height: 18px;
    cursor: nwse-resize;
    background: linear-gradient(135deg, transparent 50%, rgba(255,255,255,.25) 50%, rgba(255,255,255,.25) 60%, transparent 60%, transparent 70%, rgba(255,255,255,.25) 70%, rgba(255,255,255,.25) 80%, transparent 80%);
    z-index: 5;
  }
  .pcard-resize:hover { background: linear-gradient(135deg, transparent 50%, #58a6ff 50%, #58a6ff 60%, transparent 60%, transparent 70%, #58a6ff 70%, #58a6ff 80%, transparent 80%); }

  /* Bottom hint bar */
  .hint-bar {
    position: fixed; bottom: 0; left: 0; right: 0;
    background: rgba(0,0,0,.6);
    backdrop-filter: blur(10px);
    border-top: 1px solid rgba(255,255,255,.08);
    padding: 6px 16px;
    font-size: 11px; color: #8b949e;
    display: flex; gap: 18px; align-items: center;
    z-index: 1000;
  }
  .hint-bar kbd {
    background: rgba(255,255,255,.08);
    padding: 1px 6px; border-radius: 3px;
    font-family: "SF Mono", monospace;
    font-size: 10px;
    border: 1px solid rgba(255,255,255,.1);
    color: #e6edf3;
  }
  .hint-bar .reset-layout {
    margin-left: auto;
    background: transparent; border: 1px solid rgba(255,255,255,.15);
    color: #8b949e; padding: 3px 10px; border-radius: 4px;
    font-size: 11px; cursor: pointer; font-family: inherit;
  }
  .hint-bar .reset-layout:hover { background: rgba(248,81,73,.15); border-color: #f85149; color: #f85149; }

  body.is-dragging-card * { user-select: none !important; }
  body.is-dragging-card iframe { pointer-events: none !important; }
</style>
</head>
<body>

<div id="stage">
  <div class="pcard pcard-preview" id="card-cur" style="--dot-color:#58a6ff">
    <div class="pcard-head" data-drag>
      <span class="pcard-dot"></span>
      <span class="pcard-title">CURRENT</span>
      <span class="pcard-meta" id="cur-meta">—</span>
    </div>
    <div class="pcard-body"><iframe id="iframe-cur"></iframe></div>
    <div class="pcard-resize" data-resize></div>
  </div>

  <div class="pcard pcard-preview" id="card-nxt" style="--dot-color:#bc8cff">
    <div class="pcard-head" data-drag>
      <span class="pcard-dot"></span>
      <span class="pcard-title">NEXT</span>
      <span class="pcard-meta" id="nxt-meta">—</span>
    </div>
    <div class="pcard-body"><iframe id="iframe-nxt"></iframe></div>
    <div class="pcard-resize" data-resize></div>
  </div>

  <div class="pcard pcard-notes" id="card-notes" style="--dot-color:#f0883e">
    <div class="pcard-head" data-drag>
      <span class="pcard-dot"></span>
      <span class="pcard-title">SPEAKER SCRIPT · 逐字稿</span>
    </div>
    <div class="pcard-body" id="notes-body"></div>
    <div class="pcard-resize" data-resize></div>
  </div>

  <div class="pcard pcard-timer" id="card-timer" style="--dot-color:#3fb950">
    <div class="pcard-head" data-drag>
      <span class="pcard-dot"></span>
      <span class="pcard-title">TIMER</span>
    </div>
    <div class="pcard-body">
      <div class="timer-display" id="timer-display">00:00</div>
      <div class="timer-row">
        <span class="label">Slide</span>
        <span class="val" id="timer-count">1 / ${total}</span>
      </div>
      <div class="timer-controls">
        <button class="timer-btn" id="btn-prev">← Prev</button>
        <button class="timer-btn" id="btn-next">Next →</button>
        <button class="timer-btn" id="btn-reset">⏱ Reset</button>
      </div>
    </div>
    <div class="pcard-resize" data-resize></div>
  </div>
</div>

<div class="hint-bar">
  <span><kbd>← →</kbd> 翻页</span>
  <span><kbd>R</kbd> 重置计时</span>
  <span><kbd>Esc</kbd> 关闭</span>
  <span style="color:#6e7681">拖动卡片头部移动 · 拖动右下角调整大小</span>
  <button class="reset-layout" id="reset-layout">重置布局</button>
</div>

<script>
(function(){
  var slideMeta = ${metaJSON};
  var total = ${total};
  var idx = ${startIdx};
  var deckUrl = ${deckUrlJSON};
  var STORAGE_KEY = ${embed(storageKey)};
  var bc;
  try { bc = new BroadcastChannel(${channelJSON}); } catch(e) {}

  var iframeCur = document.getElementById('iframe-cur');
  var iframeNxt = document.getElementById('iframe-nxt');
  var notesBody = document.getElementById('notes-body');
  var curMeta = document.getElementById('cur-meta');
  var nxtMeta = document.getElementById('nxt-meta');
  var timerDisplay = document.getElementById('timer-display');
  var timerCount = document.getElementById('timer-count');

  /* Lay the cards out before anything else. This used to be the LAST statement
     of the init, so every line below it was a single point of failure for the
     whole presenter's visibility (#14). Function declarations hoist, so this is
     safe here. */
  applyLayout(readLayout());

  /* ===== Default card layout ===== */
  var CARD_IDS = ['card-cur','card-nxt','card-notes','card-timer'];
  var MIN_W = 180, MIN_H = 100;

  function defaultLayout() {
    /* A popup that opened minimised or in a background tab can report 0 here;
       the old code turned that into negative widths, which CSS discards. */
    var w = Math.max(640, window.innerWidth || 0);
    var h = Math.max(400, (window.innerHeight || 0) - 36); /* room for hint bar */
    return {
      'card-cur':   { x: 16,        y: 16,            w: Math.round(w*0.55) - 24, h: Math.round(h*0.62) - 16 },
      'card-nxt':   { x: Math.round(w*0.55) + 8, y: 16, w: w - Math.round(w*0.55) - 24, h: Math.round(h*0.42) - 16 },
      'card-notes': { x: Math.round(w*0.55) + 8, y: Math.round(h*0.42) + 8, w: w - Math.round(w*0.55) - 24, h: h - Math.round(h*0.42) - 16 },
      'card-timer': { x: 16,        y: Math.round(h*0.62) + 8, w: Math.round(w*0.55) - 24, h: h - Math.round(h*0.62) - 16 }
    };
  }

  /* ===== Apply / save / restore layout ===== */
  function applyLayout(layout) {
    Object.keys(layout).forEach(function(id){
      var el = document.getElementById(id);
      var l = layout[id];
      if (el && l) {
        el.style.left = l.x + 'px';
        el.style.top = l.y + 'px';
        el.style.width = l.w + 'px';
        el.style.height = l.h + 'px';
      }
    });
    rescaleAll();
  }
  /* A layout restored from localStorage was written against whatever window
     size the deck was last presented at. Replayed in a smaller window it puts
     every card off-screen, and there is no way back because the layout is
     sticky — so clamp it into view and reject anything malformed. */
  function sanitizeLayout(layout) {
    if (!layout || typeof layout !== 'object') return null;
    var vw = Math.max(MIN_W, window.innerWidth || 0);
    var vh = Math.max(MIN_H, window.innerHeight || 0);
    var out = {};
    for (var i = 0; i < CARD_IDS.length; i++) {
      var l = layout[CARD_IDS[i]];
      if (!l) return null;
      var cw = Math.min(Math.max(+l.w || 0, MIN_W), vw);
      var ch = Math.min(Math.max(+l.h || 0, MIN_H), vh);
      var cx = Math.min(Math.max(+l.x || 0, 0), Math.max(0, vw - MIN_W));
      var cy = Math.min(Math.max(+l.y || 0, 0), Math.max(0, vh - 40));
      if (!isFinite(cw) || !isFinite(ch) || !isFinite(cx) || !isFinite(cy)) return null;
      out[CARD_IDS[i]] = { x: cx, y: cy, w: cw, h: ch };
    }
    return out;
  }
  function readLayout() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch(e) {}
    return sanitizeLayout(saved) || defaultLayout();
  }
  function saveLayout() {
    var layout = {};
    CARD_IDS.forEach(function(id){
      var el = document.getElementById(id);
      if (el) {
        layout[id] = {
          x: parseInt(el.style.left,10) || 0,
          y: parseInt(el.style.top,10) || 0,
          w: parseInt(el.style.width,10) || 300,
          h: parseInt(el.style.height,10) || 200
        };
      }
    });
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch(e) {}
  }

  /* ===== iframe rescale to fit card body ===== */
  function rescaleIframe(iframe) {
    if (!iframe || iframe.style.display === 'none') return;
    var body = iframe.parentElement;
    var cw = body.clientWidth, ch = body.clientHeight;
    if (!cw || !ch) return;
    var s = Math.min(cw / 1920, ch / 1080);
    iframe.style.transform = 'scale(' + s + ')';
    /* Center the scaled iframe in the body */
    var sw = 1920 * s, sh = 1080 * s;
    iframe.style.left = Math.max(0, (cw - sw) / 2) + 'px';
    iframe.style.top = Math.max(0, (ch - sh) / 2) + 'px';
  }
  function rescaleAll() {
    rescaleIframe(iframeCur);
    rescaleIframe(iframeNxt);
  }
  window.addEventListener('resize', rescaleAll);

  /* ===== Drag (move card by header) ===== */
  document.querySelectorAll('[data-drag]').forEach(function(handle){
    handle.addEventListener('mousedown', function(e){
      if (e.button !== 0) return;
      var card = handle.closest('.pcard');
      if (!card) return;
      e.preventDefault();
      card.classList.add('dragging');
      document.body.classList.add('is-dragging-card');
      var startX = e.clientX, startY = e.clientY;
      var startL = parseInt(card.style.left,10) || 0;
      var startT = parseInt(card.style.top,10)  || 0;
      function onMove(ev){
        var nx = Math.max(0, Math.min(window.innerWidth - 100, startL + ev.clientX - startX));
        var ny = Math.max(0, Math.min(window.innerHeight - 50, startT + ev.clientY - startY));
        card.style.left = nx + 'px';
        card.style.top = ny + 'px';
      }
      function onUp(){
        card.classList.remove('dragging');
        document.body.classList.remove('is-dragging-card');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        saveLayout();
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });

  /* ===== Resize (drag bottom-right corner) ===== */
  document.querySelectorAll('[data-resize]').forEach(function(handle){
    handle.addEventListener('mousedown', function(e){
      if (e.button !== 0) return;
      var card = handle.closest('.pcard');
      if (!card) return;
      e.preventDefault(); e.stopPropagation();
      card.classList.add('resizing');
      document.body.classList.add('is-dragging-card');
      var startX = e.clientX, startY = e.clientY;
      var startW = parseInt(card.style.width,10)  || card.offsetWidth;
      var startH = parseInt(card.style.height,10) || card.offsetHeight;
      function onMove(ev){
        var nw = Math.max(180, startW + ev.clientX - startX);
        var nh = Math.max(100, startH + ev.clientY - startY);
        card.style.width = nw + 'px';
        card.style.height = nh + 'px';
        if (card.querySelector('iframe')) rescaleIframe(card.querySelector('iframe'));
      }
      function onUp(){
        card.classList.remove('resizing');
        document.body.classList.remove('is-dragging-card');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        rescaleAll();
        saveLayout();
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });

  /* ===== Preview iframe ready tracking =====
   * Each iframe loads the deck ONCE with ?preview=1 on init. Subsequent
   * slide changes are sent via postMessage('preview-goto') so the iframe
   * just toggles visibility of a different .slide — no reload, no flicker.
   */
  var iframeReady = { cur: false, nxt: false };
  var currentTheme = ${themeJSON};
  window.addEventListener('message', function(e) {
    if (!e.data || e.data.type !== 'preview-ready') return;
    var iframe = null;
    if (e.source === iframeCur.contentWindow) {
      iframeReady.cur = true;
      iframe = iframeCur;
      postPreviewGoto(iframeCur, idx);
    } else if (e.source === iframeNxt.contentWindow) {
      iframeReady.nxt = true;
      iframe = iframeNxt;
      postPreviewGoto(iframeNxt, idx + 1 < total ? idx + 1 : idx);
    }
    /* Sync current theme to the iframe */
    if (iframe && currentTheme) {
      try { iframe.contentWindow.postMessage({ type: 'preview-theme', name: currentTheme }, '*'); } catch(err) {}
    }
    if (iframe) rescaleIframe(iframe);
  });

  function postPreviewGoto(iframe, n) {
    try {
      iframe.contentWindow.postMessage({ type: 'preview-goto', idx: n }, '*');
    } catch(e) {}
  }

  /* ===== Update content =====
   * Smooth (no-reload) navigation: send postMessage to iframes instead of
   * resetting src. Iframes stay loaded, just switch visible .slide.
   */
  function update(n) {
    n = Math.max(0, Math.min(total - 1, n));
    idx = n;

    /* Current preview — postMessage (smooth) */
    if (iframeReady.cur) postPreviewGoto(iframeCur, n);
    curMeta.textContent = (n + 1) + '/' + total;

    /* Next preview */
    if (n + 1 < total) {
      iframeNxt.style.display = '';
      var endEl = document.querySelector('#card-nxt .preview-end');
      if (endEl) endEl.remove();
      if (iframeReady.nxt) postPreviewGoto(iframeNxt, n + 1);
      nxtMeta.textContent = (n + 2) + '/' + total;
    } else {
      iframeNxt.style.display = 'none';
      var body = document.querySelector('#card-nxt .pcard-body');
      if (body && !body.querySelector('.preview-end')) {
        var end = document.createElement('div');
        end.className = 'preview-end';
        end.textContent = '— END OF DECK —';
        body.appendChild(end);
      }
      nxtMeta.textContent = 'END';
    }

    /* Notes */
    var note = slideMeta[n].notes;
    notesBody.innerHTML = note || '<span class="empty">（这一页还没有逐字稿）</span>';

    /* Timer count */
    timerCount.textContent = (n + 1) + ' / ' + total;
  }

  /* ===== Timer ===== */
  var tStart = Date.now();
  setInterval(function(){
    var s = Math.floor((Date.now() - tStart) / 1000);
    var mm = String(Math.floor(s/60)).padStart(2,'0');
    var ss = String(s%60).padStart(2,'0');
    timerDisplay.textContent = mm + ':' + ss;
  }, 1000);
  function resetTimer(){ tStart = Date.now(); timerDisplay.textContent = '00:00'; }

  /* ===== BroadcastChannel sync ===== */
  if (bc) {
    bc.onmessage = function(e){
      if (!e.data) return;
      if (e.data.type === 'go') update(e.data.idx);
      else if (e.data.type === 'theme' && e.data.name) {
        currentTheme = e.data.name;
        /* Forward theme change to preview iframes */
        [iframeCur, iframeNxt].forEach(function(iframe){
          try {
            iframe.contentWindow.postMessage({ type: 'preview-theme', name: e.data.name }, '*');
          } catch(err) {}
        });
      }
    };
  }
  function go(n) {
    update(n);
    if (bc) bc.postMessage({ type: 'go', idx: idx });
  }

  /* ===== Buttons ===== */
  document.getElementById('btn-prev').addEventListener('click', function(){ go(idx - 1); });
  document.getElementById('btn-next').addEventListener('click', function(){ go(idx + 1); });
  document.getElementById('btn-reset').addEventListener('click', resetTimer);
  document.getElementById('reset-layout').addEventListener('click', function(){
    if (confirm('恢复默认卡片布局？')) {
      try { localStorage.removeItem(STORAGE_KEY); } catch(e){}
      applyLayout(defaultLayout());
    }
  });

  /* ===== Keyboard ===== */
  document.addEventListener('keydown', function(e){
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch(e.key) {
      case 'ArrowRight': case ' ': case 'PageDown': go(idx + 1); e.preventDefault(); break;
      case 'ArrowLeft':  case 'PageUp':   go(idx - 1); e.preventDefault(); break;
      case 'Home': go(0); break;
      case 'End':  go(total - 1); break;
      case 'r': case 'R': resetTimer(); break;
      case 'Escape': window.close(); break;
    }
  });

  /* ===== Iframe load → rescale (catches initial size) ===== */
  iframeCur.addEventListener('load', function(){ rescaleIframe(iframeCur); });
  iframeNxt.addEventListener('load', function(){ rescaleIframe(iframeNxt); });

  /* ===== Init =====
   * Load each iframe ONCE with the deck file. After they post
   * 'preview-ready', all subsequent navigation is via postMessage
   * (smooth, no reload, no flicker).
   */
  try {
    iframeCur.src = deckUrl + '?preview=' + (idx + 1);
    if (idx + 1 < total) iframeNxt.src = deckUrl + '?preview=' + (idx + 2);
    /* Initialize notes/timer/count without touching iframes */
    var m = slideMeta[idx] || {};
    notesBody.innerHTML = m.notes || '<span class="empty">（这一页还没有逐字稿）</span>';
    curMeta.textContent = (idx + 1) + '/' + total;
    nxtMeta.textContent = (idx + 2) + '/' + total;
    timerCount.textContent = (idx + 1) + ' / ' + total;
  } catch (e) {
    /* Report it, but never let it blank the cards. */
    if (window.console && console.error) console.error('[html-ppt] presenter init:', e);
  }
})();
</` + `script>
</body></html>`;
    }

    function fullscreen(){ const el=document.documentElement;
      if (!document.fullscreenElement) el.requestFullscreen&&el.requestFullscreen();
      else document.exitFullscreen&&document.exitFullscreen();
    }

    // theme cycling
    const root = document.documentElement;
    const themesAttr = root.getAttribute('data-themes') || document.body.getAttribute('data-themes');
    const themes = themesAttr ? themesAttr.split(',').map(s=>s.trim()).filter(Boolean) : [];
    let themeIdx = 0;

    // Auto-detect theme base path from existing <link id="theme-link">
    let themeBase = root.getAttribute('data-theme-base');
    if (!themeBase) {
      const existingLink = document.getElementById('theme-link');
      if (existingLink) {
        // el.getAttribute('href') gives the raw relative path written in HTML
        const rawHref = existingLink.getAttribute('href') || '';
        const lastSlash = rawHref.lastIndexOf('/');
        themeBase = lastSlash >= 0 ? rawHref.substring(0, lastSlash + 1) : 'assets/themes/';
      } else {
        themeBase = 'assets/themes/';
      }
    }

    function applyTheme(name) {
      let link = document.getElementById('theme-link');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'stylesheet';
        link.id = 'theme-link';
        document.head.appendChild(link);
      }
      link.href = themeBase + name + '.css';
      root.setAttribute('data-theme', name);
      const ind = document.querySelector('.theme-indicator');
      if (ind) ind.textContent = name;
    }
    function cycleTheme(fromRemote){
      if (!themes.length) return;
      themeIdx = (themeIdx+1) % themes.length;
      const name = themes[themeIdx];
      applyTheme(name);
      /* Broadcast to other window (audience ↔ presenter) */
      if (!fromRemote && bc) bc.postMessage({ type: 'theme', name: name });
    }

    // animation cycling on current slide
    let animIdx = 0;
    function cycleAnim(){
      animIdx = (animIdx+1) % ANIMS.length;
      const a = ANIMS[animIdx];
      const target = slides[idx].querySelector('[data-anim-target]') || slides[idx];
      ANIMS.forEach(x => target.classList.remove('anim-'+x));
      void target.offsetWidth;
      target.classList.add('anim-'+a);
      target.setAttribute('data-anim', a);
      const ind = document.querySelector('.anim-indicator');
      if (ind) ind.textContent = a;
    }

    document.addEventListener('keydown', function (e) {
      if (e.metaKey||e.ctrlKey||e.altKey) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
      switch (e.key) {
        case 'ArrowRight': case ' ': case 'PageDown': case 'Enter': go(idx+1); e.preventDefault(); break;
        case 'ArrowLeft': case 'PageUp': case 'Backspace': go(idx-1); e.preventDefault(); break;
        case 'Home': go(0); break;
        case 'End': go(total-1); break;
        case 'f': case 'F': fullscreen(); break;
        case 's': case 'S': openPresenterWindow(); break;
        case 'n': case 'N': toggleNotes(); break;
        case 'o': case 'O': toggleOverview(); break;
        case 't': case 'T': cycleTheme(); break;
        case 'a': case 'A': cycleAnim(); break;
        case 'Escape': toggleOverview(false); toggleNotes(false); break;
      }
    });

    /* ===== Touch navigation =====
     * Phones have no arrow keys (#15). Swipe left for next, right for prev.
     *
     * Deliberately passive: we never call preventDefault, so pinch-zoom and
     * any native scrolling keep working and the browser is free to scroll
     * while we are still deciding. A gesture only counts as a swipe if it is
     * single-finger, clearly horizontal, long enough and quick enough —
     * otherwise it falls through untouched.
     */
    (function initTouchNav(){
      /* No capability sniffing on purpose. Touch listeners cost nothing on a
         device that never fires them, and `ontouchstart in window` /
         maxTouchPoints both misreport on touchscreen laptops and some
         tablets — a guard here would silently remove the feature on exactly
         the devices that need it. */
      var SWIPE_MIN_PX = 50;    // shorter than this is a tap or a wobble
      var SWIPE_RATIO  = 1.5;   // must be this much more horizontal than vertical
      var SWIPE_MAX_MS = 800;   // slower than this is a drag, not a swipe

      var x0 = 0, y0 = 0, t0 = 0, tracking = false;

      function interactive(target) {
        if (!target || !target.closest) return false;
        /* Don't steal the gesture from the overview grid, the notes drawer,
           or anything the author made scrollable or tappable. */
        return !!target.closest('.overview, .notes-overlay, a, button, input, textarea, select, [data-no-swipe]');
      }

      document.addEventListener('touchstart', function(e){
        if (e.touches.length !== 1 || interactive(e.target)) { tracking = false; return; }
        x0 = e.touches[0].clientX;
        y0 = e.touches[0].clientY;
        t0 = Date.now();
        tracking = true;
      }, { passive: true });

      document.addEventListener('touchmove', function(e){
        /* A second finger means pinch-zoom — abandon the swipe. */
        if (e.touches.length > 1) tracking = false;
      }, { passive: true });

      document.addEventListener('touchend', function(e){
        if (!tracking) return;
        tracking = false;
        var t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        if (Date.now() - t0 > SWIPE_MAX_MS) return;
        var dx = t.clientX - x0, dy = t.clientY - y0;
        if (Math.abs(dx) < SWIPE_MIN_PX) return;
        if (Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return;
        go(dx < 0 ? idx + 1 : idx - 1);
      }, { passive: true });

      document.addEventListener('touchcancel', function(){ tracking = false; }, { passive: true });
    })();

    /* ===== Wheel navigation =====
     * 鼠标滚轮 / 触控板上下滚动翻页：向下滚下一页，向上滚上一页。
     * 触控板惯性会连发大量 wheel 事件，两层防护：
     *   1) 累计一次手势的滚动量，超过阈值才翻页；
     *   2) 翻页后进入冷却期，吸收惯性余滚，避免一滚翻多页。
     */
    (function initWheelNav(){
      var LINE        = 40;    // deltaMode=1（行滚动，Firefox）时每行的像素当量
      var THRESHOLD   = 60;    // 累计滚动量超过此值才翻页
      var COOLDOWN_MS = 650;   // 翻页后的冷却时间
      var acc = 0, lastFlip = 0;

      function interactive(target) {
        if (!target || !target.closest) return false;
        /* 不抢占概览网格、备注抽屉、备注浮层及可滚动区域的滚轮。 */
        return !!target.closest('.overview, .notes-overlay, .notes, pre, [data-no-wheel]');
      }

      document.addEventListener('wheel', function(e){
        if (overview.classList.contains('open')) return;
        if (interactive(e.target)) return;
        var d = e.deltaY * (e.deltaMode === 1 ? LINE : 1);
        var now = Date.now();
        if (now - lastFlip < COOLDOWN_MS) { acc = 0; return; }
        acc += d;
        if (Math.abs(acc) < THRESHOLD) return;
        lastFlip = now;
        var dir = acc > 0 ? 1 : -1;
        acc = 0;
        go(idx + dir);
      }, { passive: true });
    })();

    // hash deep-link
    function fromHash(){
      const m = /^#\/(\d+)/.exec(location.hash||'');
      if (m) go(Math.max(0, parseInt(m[1],10)-1));
    }
    window.addEventListener('hashchange', fromHash);
    fromHash();
    go(idx);
  });
})();
