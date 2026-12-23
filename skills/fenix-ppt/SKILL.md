---
name: fenix-ppt
description: Fenix PPT (HTML PPT Studio) — author professional static HTML presentations in many styles, layouts, and animations, all driven by templates. Use when the user asks for a presentation, PPT, slides, keynote, deck, slideshow, "幻灯片", "演讲稿", "做一份 PPT", "做一份 slides", a reveal-style HTML deck, a 小红书 图文, or any kind of multi-slide pitch/report/sharing document that should look tasteful and be usable with keyboard navigation. Triggers include keywords like "presentation", "ppt", "slides", "deck", "keynote", "reveal", "slideshow", "幻灯片", "演讲稿", "分享稿", "小红书图文", "talk slides", "pitch deck", "tech sharing", "technical presentation".
---

# fenix-ppt — HTML PPT Studio

Author professional HTML presentations as static files. One theme file = one
look. One layout file = one page type. One animation class = one entry effect.
All pages share a token-based design system in `assets/base.css`.

## Install

fenix-ppt ships as one self-contained folder, `skills/fenix-ppt/`, inside the
`fenixsoft/ppt` repository (no build step). It is harness-agnostic: drop the
folder — named exactly `fenix-ppt` — into whichever skills directory your
agent scans. The full, per-harness procedure (acquire → place → verify) lives
in [install.md](https://github.com/fenixsoft/ppt/blob/master/install.md)
(mirror: <https://ppt.icyfenix.cn/install.md>). Quick path for agents that
scan `~/.agents/skills/`:

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/fenixsoft/ppt.git /tmp/ppt-src
git -C /tmp/ppt-src sparse-checkout set skills/fenix-ppt
mkdir -p ~/.agents/skills && cp -R /tmp/ppt-src/skills/fenix-ppt ~/.agents/skills/fenix-ppt
```

Claude Code reads `~/.claude/skills/` instead — see install.md for it and
other agents. Pure static HTML/CSS/JS; the webfonts ship in `assets/fonts/`,
so decks render fully offline (no Google Fonts requests at runtime).

## Serving a deck while developing

Opening `index.html` from `file://` works. When iterating over HTTP, use the
bundled cache-friendly server instead of `python3 -m http.server` — it sends
strong `Cache-Control` headers, so a paginated deck's shared assets
(fonts / base.css / theme / runtime) cross the network **once** and every
page's iframe hits the cache afterwards:

```bash
./scripts/serve.sh 8000 .           # then open http://localhost:8000/<deck>/index.html
```

Pages themselves are sent `no-cache`, so edits to a slide show up on refresh
while static assets stay cached.

## 交付预览地址（经 fenix dashboard 直伺服源目录，与 fenix-prototype 同一口径）

deck 做完**必须**通过 HTTP 交给用户预览，交付方式与 fenix-prototype 一致：
**不独立起服、不交给用户 127.0.0.1 地址**，由常驻 fenix dashboard（systemd 单例，
默认 `127.0.0.1:8787`，经 frp 对外）伺服，生命周期零管理。

**直伺服源目录，不做副本**：dashboard 的 `GET /files/<project>/<relpath>` 路由把
**已注册工作区根**直接映射到 URL 路径段，deck 页面里的 `../assets/` 按工作区根解析、
无需改写。用户改完源文件**刷新即见**，不需要再跑任何脚本。

```bash
./scripts/deck-serve.sh <deck 目录> [--pretty]      # 生成 / 校验访问地址
./scripts/deck-serve.sh <工作区根> --list             # 列出工作区内可伺服的 deck
# 例：./scripts/deck-serve.sh context
```

- 输出 JSON：`ok` 时 `url` 字段可直接交付（如
  `http://127.0.0.1:8787/files/ppt/context/`，本机自检基座，`mode: "direct"`）；
- 脚本**只校验不复制**：① deck 目录含 `index.html` 且位于工作区一级子目录（工作区含
  `assets/`）；② 探测存活 dashboard；③ 确认工作区已注册；④ 端到端验证首页与
  `assets/base.css` 均 HTTP 200 后才输出 `url`。地址一经生成就固定，
  **之后改页面不需要重跑**（该路由恒 `no-store`）；只有改了工作区注册或 dashboard
  端口才需要重跑；
- **退出码即诊断**：`0` 可交付；`2` 输入错；`3` dashboard 不存活（按 hint 拉起后
  重跑）；`4` 工作区未注册（`hint` 给出处理方式）；`5` URL 验证失败（非 200，
  通常是 dashboard 版本过旧、没有 `/files/` 路由，按 hint 升级 dashboard）；
- **对外交付地址（机器相关，MUST 读用户级约定）**：`url` 里的 `127.0.0.1` 仅作
  服务器本机自检，MUST NOT 直接交给用户。交付前查用户级约定文件
  （`~/.agents/AGENTS.md`、`~/.claude/CLAUDE.md`，其次项目 `CLAUDE.md`）的
  「原型访问地址」/「PPT 访问地址」规则：有公网入口约定则把交付 URL 的
  主机：端口换成该入口（**路径不变，协议以约定为准**），交付前用最终地址端到端
  探测一次（HTTP 200）；约定入口不可达时退回「SSH 隧道指向 dashboard 端口」
  方案并向用户明示备用地址；无约定时向用户说明地址仅本机可达，需先打通访问通道；
- **安全边界**：路由只放行白名单后缀（html/css/js/json/svg/png/jpg/webp/gif/ico/
  woff/woff2/ttf/otf/txt/map），源码、yaml、密钥类文件恒 404；`..`、绝对段、
  指向工作区外的 symlink 均 403。工作区一旦注册，其下所有白名单文件都对外可达，
  **不要在 PPT 工作区放敏感文件**；
- **工作区注册**（一次性）：dashboard 只伺服已注册工作区。`deck-serve.sh` 退出
  `4` 时按 hint 处理。`fenix_dashboard.py --add-project` 要求目录是 Fenixd 项目
  （含 `.fenix/STATE.md`），纯 PPT 工作区通常不满足：此时直接在
  `~/.config/fenixd/dashboard.yaml` 的 `projects:` 下追加
  `- name: <名>\n  path: <工作区绝对路径>`（与 CLI 落盘格式一致，dashboard 热重载，
  无需重启）。`discover` 侧 `exists` 只看目录是否存在，`/files/` 路由只校验
  `exists`，不要求 `STATE.md`；
- **dashboard 版本要求**：`/files/` 路由为 add-project-files-serving 新增。老版本
  只有 `/proto/`（钉死在 `.fenix/prototypes/`），脚本会退出 `5`，按 hint 升级
  dashboard 后重跑；
- **告诉用户**：地址固定、改完刷新即见；换主题按 `T`、演讲者视图按 `S`。

**对领导的汇报版本**：除技术版外，若用户要「面向领导 / 管理层」版本，另建
`<deck>-exec/` 目录（同一框架、同一风格），叙事改为 **价值 / 收益 / 决策 / 成本**
四条线：少讲架构与实现，多讲「解决什么问题、带来什么收益、需要拍板什么、要投入
多少」，技术细节收进备注页或附页。两份 deck 都经 `deck-serve.sh` 交付。

## What the skill gives you

- **36 themes** (`assets/themes/*.css`) — minimal-white, editorial-serif, soft-pastel, sharp-mono, arctic-cool, sunset-warm, catppuccin-latte/mocha, dracula, tokyo-night, nord, solarized-light, gruvbox-dark, rose-pine, neo-brutalism, glassmorphism, bauhaus, swiss-grid, terminal-green, xiaohongshu-white, rainbow-gradient, aurora, blueprint, memphis-pop, cyberpunk-neon, y2k-chrome, retro-tv, japanese-minimal, vaporwave, midcentury, corporate-clean, academic-paper, news-broadcast, pitch-deck-vc, magazine-bold, engineering-whiteprint
- **15 full-deck templates** (`templates/full-decks/<name>/`) — complete multi-slide decks with scoped `.tpl-<name>` CSS. 8 extracted from real-world decks (xhs-white-editorial, graphify-dark-graph, knowledge-arch-blueprint, hermes-cyber-terminal, obsidian-claude-gradient, testing-safety-alert, xhs-pastel-card, dir-key-nav-minimal), 7 scenario scaffolds (pitch-deck, product-launch, tech-sharing, weekly-report, xhs-post 3:4, course-module, **presenter-mode-reveal** — 演讲者模式专用)
- **36 layouts** (`templates/single-page/*.html`) with realistic demo data, including **5 real-image layouts** (single / full-bleed / image+text / gallery / before-after)
- **27 CSS animations** (`assets/animations/animations.css`) via `data-anim`
- **20 canvas FX animations** (`assets/animations/fx/*.js`) via `data-fx` — particle-burst, confetti-cannon, firework, starfield, matrix-rain, knowledge-graph (force-directed), neural-net (pulses), constellation, orbit-ring, galaxy-swirl, word-cascade, letter-explode, chain-react, magnetic-field, data-stream, gradient-blob, sparkle-trail, shockwave, typewriter-multi, counter-explosion
- **Keyboard runtime** (`assets/runtime.js`) — arrows, T (theme), A (anim), F/O, **S (presenter mode: magnetic-card popup with CURRENT / NEXT / SCRIPT / TIMER cards)**, N (notes drawer), R (reset timer in presenter)
- **Touch navigation** — swipe left/right to change slides on phones and tablets
- **FX runtime** (`assets/animations/fx-runtime.js`) — auto-inits `[data-fx]` on slide enter, cleans up on leave
- **Showcase decks** for themes / layouts / animations / full-decks gallery
- **Headless Chrome render script** for PNG export

## When to use

Use when the user asks for any kind of slide-based output or wants to turn
text/notes into a presentable deck. Prefer this over building from scratch.

### 🎤 Presenter Mode (演讲者模式 + 逐字稿)

If the user mentions any of: **演讲 / 分享 / 讲稿 / 逐字稿 / speaker notes / presenter view / 演讲者视图 / 提词器**, or says things like "我要去给团队讲 xxx", "要做一场技术分享", "怕讲不流畅", "想要一份带逐字稿的 PPT" — **use the `presenter-mode-reveal` full-deck template** and write 150–300 words of 逐字稿 in each slide's `<aside class="notes">`.

See [references/presenter-mode.md](references/presenter-mode.md) for the full authoring guide including the 3 rules of speaker script writing:
1. **不是讲稿，是提示信号** — 加粗核心词 + 过渡句独立成段
2. **每页 150–300 字** — 2–3 分钟/页的节奏
3. **用口语，不用书面语** — "因此"→"所以"，"该方案"→"这个方案"

All full-deck templates support the S key presenter mode (it's built into `runtime.js`). **S opens a new popup window with 4 magnetic cards**:
- 🔵 **CURRENT** — pixel-perfect iframe preview of the current slide
- 🟣 **NEXT** — pixel-perfect iframe preview of the next slide
- 🟠 **SPEAKER SCRIPT** — large-font 逐字稿 (scrollable)
- 🟢 **TIMER** — elapsed time + slide counter + prev/next/reset buttons

Each card is **draggable by its header** and **resizable by the bottom-right corner handle**. Card positions/sizes persist to `localStorage` per deck. A "Reset layout" button restores the default arrangement.

**Why the previews are pixel-perfect**: each preview is an `<iframe>` that loads the actual deck HTML with a `?preview=N` query param; `runtime.js` detects this and renders only slide N with no chrome. So the preview uses the **same CSS, theme, fonts, and viewport as the audience view** — colors and layout are guaranteed identical.

**Smooth navigation**: on slide change, the presenter window sends `postMessage({type:'preview-goto', idx:N})` to each iframe. The iframe just toggles `.is-active` between slides — **no reload, no flicker**. The two windows also stay in sync via `BroadcastChannel`.

Only `presenter-mode-reveal` is designed from the ground up around the feature with proper example 逐字稿 on every slide.

Keyboard in presenter window: `← →` navigate (syncs audience) · `R` reset timer · `Esc` close popup.
Keyboard in audience window: `S` open presenter · `T` cycle theme · `← →` navigate (syncs presenter) · `F` fullscreen · `O` overview.

## Before you author anything — ALWAYS ask or recommend

**Do not start writing slides until you understand three things.** Either ask
the user directly, or — if they already handed you rich content — propose a
tasteful default and confirm.

1. **Content & audience.** What's the deck about, how many slides, who's
   watching (engineers / execs / 小红书读者 / 学生 / VC)?
2. **Style / theme.** Which of the 36 themes fits? If unsure, recommend 2-3
   candidates based on tone:
   - Business / investor pitch → `pitch-deck-vc`, `corporate-clean`, `swiss-grid`
   - Tech sharing / engineering → `tokyo-night`, `dracula`, `catppuccin-mocha`,
     `terminal-green`, `blueprint`
   - 小红书图文 → `xiaohongshu-white`, `soft-pastel`, `rainbow-gradient`,
     `magazine-bold`
   - Academic / report → `academic-paper`, `editorial-serif`, `minimal-white`
   - Edgy / cyber / launch → `cyberpunk-neon`, `vaporwave`, `y2k-chrome`,
     `neo-brutalism`
3. **Starting point.** One of the 15 full-deck templates, or scratch? Point
   to the closest `templates/full-decks/<name>/` and ask if it fits. If the
   user's content suggests something obvious (e.g. "我要做产品发布会" →
   `product-launch`), propose it confidently instead of asking blindly.

A good opening message looks like:

> 我可以给你做这份 PPT！先确认三件事：
> 1. 大致内容 / 页数 / 观众是谁？
> 2. 风格偏好？我建议从这 3 个主题里选一个：`tokyo-night`（技术分享默认好看）、`xiaohongshu-white`（小红书风）、`corporate-clean`（正式汇报）。
> 3. 要不要用我现成的 `tech-sharing` 全 deck 模板打底？

Only after those are clear, scaffold the deck and start writing.

## Quick start

1. **Scaffold a new deck.** From the repo root:
   ```bash
   ./scripts/new-deck.sh my-talk
   open examples/my-talk/index.html
   ```
   The scaffold is a **paginated deck**: `my-talk/index.html` (shell +
   manifest) plus one standalone page per slide under `my-talk/slides/`.
2. **Pick a theme.** Open the deck and press `T` to cycle. Or hard-code it
   (`../assets/` here is a placeholder — use whatever prefix the rest of the
   file already uses; `new-deck.sh` has set it to the right depth):
   ```html
   <link rel="stylesheet" id="theme-link" href="../assets/themes/aurora.css">
   ```
   Catalog in [references/themes.md](references/themes.md).
3. **Author pages.** Each file in `slides/` holds one `<section class="slide">…</section>`.
   Copy the closest layout from `templates/single-page/` into a page file and
   replace the demo data. See *Paginated mode* below for the workflow.
   Catalog in [references/layouts.md](references/layouts.md).
4. **Add animations.** Put `data-anim="fade-up"` (or `class="anim-fade-up"`) on
   any element. On `<ul>`/grids, use `anim-stagger-list` for sequenced reveals.
   For canvas FX, use `<div data-fx="knowledge-graph">...</div>` and include
   `<script src="../assets/animations/fx-runtime.js"></script>`.
   Catalog in [references/animations.md](references/animations.md).
5. **Use a full-deck template.** Scaffold from it, don't copy it by hand —
   the template's `../../../assets/` is relative to *its own* location, so a
   manual copy lands the paths at the wrong depth:
   ```bash
   ./scripts/new-deck.sh my-talk -t pitch-deck
   ```
   Each folder is self-contained with scoped CSS. Catalog in
   [references/full-decks.md](references/full-decks.md) and gallery at
   `templates/full-decks-index.html`.
6. **Render to PNG.**
   ```bash
   ./scripts/render.sh templates/theme-showcase.html       # one shot
   ./scripts/render.sh examples/my-talk/index.html 12      # 12 slides
   ```

## Paginated mode (default — one file per page)

Every deck is authored as a **deck shell + per-page files**. The shell owns all
interaction (keyboard, wheel, touch, progress bar, overview, notes, themes,
presenter window); each page is a standalone one-slide HTML file that the shell
loads into an `<iframe>` at runtime. This is the default output of
`new-deck.sh`, and it is what makes **concurrent editing safe**: different
agents/sessions can edit different pages without writing conflicts.

```
my-talk/
├── index.html          # shell: <head> chrome + .deck[data-slides manifest]
└── slides/
    ├── 01-cover.html   # one <section class="slide"> + the deck's <head>
    ├── 02-agenda.html
    └── …
```

The ordered page list is a manifest on the shell's `.deck` — one
`<file> | <title>` pair per line (titles feed the overview grid, presenter
cards and deep-links):

```html
<div class="deck" data-slides="
  slides/01-cover.html | 封面
  slides/02-agenda.html | 目录
"></div>
```

Everyday operations:

- **Add a page**: create `slides/NN-name.html` (copy a page file, keep the
  `<head>` and `<body>` attributes, swap the section), then add one manifest
  line in `index.html`. Slides are numbered by manifest order — page footers
  renumber themselves at runtime.
- **Edit a page**: touch only `slides/NN.html`. Don't open `index.html` for
  content edits.
- **Remove / reorder**: edit the manifest (and delete the file). No other
  page changes.
- **Asset depth**: pages live one level deeper, so deck-local references gain
  one `../`: `../assets/…`, `../style.css`, `../shot.png` (template assets
  that were already `../assets/` become `../../assets/`). `new-deck.sh`
  writes and verifies all of this; `split-deck.sh <deck>/index.html` converts
  any legacy single-file deck in place (backup kept as
  `index.html.single.bak`).
- **Standalone pages**: each `slides/NN.html` opens by itself (fonts, theme,
  runtime all wired), which is how you preview or PNG-render one page.
- **Legacy single-file decks** (all `.slide` in one `index.html`) still work —
  the runtime detects them by the absence of `data-slides`.

Notes for specific features:

- A page needing mouse interaction (links, scrolling panes) opts out of the
  shell's wheel/swipe handling with `data-interactive` on its `<body>`.
- Export: `render.sh deck/index.html all` still shoots every page via `#/N`
  deep-links; rendering `slides/NN.html` directly gives you a single page.
- Whole-book printing degrades in paginated mode (the shell shows one iframe);
  print a PDF from the legacy file or per-page instead.

## Authoring rules (important)

- **Always start from a template.** Don't author slides from scratch — copy the
  closest layout from `templates/single-page/` first, then replace content.
- **Use tokens, not literal colors.** Every color, radius, shadow should come
  from CSS variables defined in `assets/base.css` and overridden by a theme.
  Good: `color: var(--text-1)`. Bad: `color: #111`.
  Text on top of an `--accent` fill is the one people get wrong: it needs
  `color: var(--accent-ink)`, because accents here run from `#ffffff` to
  `#000000` and no literal ink is readable on all of them.
- **Don't invent new layout files.** Prefer composing existing ones. Only add
  a new `templates/single-page/*.html` if none of the 36 fit.
- **Putting images on a slide?** Start from one of the five `image-*` layouts and
  use `.img-frame` — see *Images* below. Never drop a bare `<img>` into a slide:
  an unframed image ignores the slide's height and pushes the rest off the page.
- **Respect chrome slots.** `.deck-header`, `.deck-footer`, `.slide-number`
  and the progress bar are provided by `assets/base.css` + `runtime.js`.
- **Add a logo declaratively, once.** Put `data-logo` on `<body>` — don't paste
  an `<img>` into every slide. See *Custom logo* below.
- **Keyboard-first.** Always include the runtime, e.g.
  `<script src="../assets/runtime.js"></script>`, so the deck supports
  ← → / T / A / F / S / O / hash deep-links.
- **Never hand-edit the `../` depth in asset paths.** Every `assets/` reference
  is relative to the file that holds it: `templates/deck.html` uses
  `../assets/`, `templates/single-page/*.html` use `../../assets/`, and
  `templates/full-decks/*/index.html` use `../../../assets/`. Copying a file to
  a new depth silently breaks all of them. Scaffold with
  `./scripts/new-deck.sh <name> [parent] [-t <template>]`, which computes the
  prefix for wherever the deck lands and verifies every reference resolves.
- **One page file per logical slide.** New decks are paginated (see above):
  author each slide in its own `slides/NN.html` and register it in the
  shell's manifest — never grow one giant `index.html`. In legacy single-file
  decks `runtime.js` makes `.slide.is-active` visible and the rest hidden.
- **Supply notes.** Wrap speaker notes in `<div class="notes">…</div>` inside
  each slide. Press S to open the overlay.
- **NEVER put presenter-only text on the slide itself.** Descriptive text like
  "这一页展示了……" or "Speaker: 这里可以补充……" or small explanatory captions
  aimed at the presenter MUST go inside `<div class="notes">`, NOT as visible
  `<p>` / `<span>` elements on the slide. The `.notes` class is `display:none`
  by default — it only appears in the S overlay. Slides should contain ONLY
  audience-facing content (titles, bullet points, data, charts, images).

## Images

Five layouts in `templates/single-page/` take real images. Pick by how many
images the page has to carry:

| I have… | Use | Why |
|---|---|---|
| one screenshot / diagram / chart | `image-single.html` | `.img-frame.contain` — letterboxed, **never cropped** |
| one photo that should carry the page | `image-full-bleed.html` | fills the slide, gradient scrim keeps the title readable |
| one image plus an argument | `image-text-split.html` | 50/50; add `flip` to `.split` to move the image right |
| 3–6 images | `image-gallery.html` | uniform grid; mixed source ratios are normalised by the frame |
| a before and an after | `image-compare.html` | both sides identical size, conclusion under each |

`image-grid.html` and `image-hero.html` are **not** in this list: they are
gradient-placeholder layouts with no `<img>` at all. Reach for them when you
want the shape of a bento wall without supplying pictures.

All five are built on one primitive from `assets/base.css`:

```html
<figure class="img-frame"><img src="shot.png" alt=""></figure>
<figure class="img-frame contain" style="--img-ratio:4/3"><img src="diagram.svg" alt=""></figure>
```

- `.img-frame` owns the **aspect ratio and the crop**; the `<img>` fills it with
  `object-fit: cover`. That's what lets a user swap in a photo of any shape
  without the layout breaking.
- `.img-frame.contain` letterboxes instead of cropping — **always use it for
  screenshots, diagrams and logos.**
- `--img-ratio` (default `16/10`) and `--img-pos` (`object-position`) tune it.
- `.img-scrim` / `.img-cap` / `.img-tag` are the scrim, caption and corner pill.
- Images referenced from a deck are resolved relative to the deck's own
  `index.html` — keep them in the deck folder, e.g. `examples/my-talk/shot.png`.
- `assets/demo-images/` holds the placeholder artwork used by these layouts:
  hand-written SVG, ~1 KB each, **no network needed**.

## Custom logo

To brand a deck with a company / product logo, declare it once on `<body>`:

```html
<body data-logo="logo.svg"
      data-logo-position="bottom-right"
      data-logo-size="40px">
```

| Attribute | Default | Notes |
|---|---|---|
| `data-logo` | — | Image URL, relative to the deck's own HTML file. Required. |
| `data-logo-position` | `top-right` | `top-left` / `top-right` / `bottom-left` / `bottom-right` |
| `data-logo-size` | `44px` | Any CSS length; sets the logo's **height**, width follows the aspect ratio |
| `data-logo-opacity` | `.9` | `1` for full strength |
| `data-logo-alt` | `""` | Alt text |

- **Skip it on one slide** with `<section class="slide" data-no-logo>` — usually
  the cover and any full-bleed image slide that carries its own branding.
- **Fine-tune the inset** with `--logo-inset-x` / `--logo-inset-y` on `.deck-logo`.
- **Place it by hand** instead, if you want it inside the chrome slots or in a
  spot the four presets don't cover:
  ```html
  <div class="deck">
    <img class="deck-logo" data-pos="bottom-left" src="logo.svg" alt="">
  ```
  This path needs no JS at all — `base.css` styles both the same way.
- The logo shows in the **presenter preview**, and on **every page of a
  print/PDF export** (unlike the header/footer/progress chrome, which print
  hides). `data-no-logo` slides are skipped there too. Per-page printing is
  painted by `runtime.js` + `@media print`; a deck that omits the runtime still
  gets the logo on screen, but only on one page of a PDF.

## Pointer tools (right-click menu · `L` laser · `H` highlighter · `C` clear)

A PowerPoint-style **right-click menu** with a 指针 group. Both tools draw on a
full-screen canvas above the deck; built into `assets/runtime.js`, so every
paginated deck gets them.

- **激光笔 / Laser (`L`)**: a glowing red dot with a ~450 ms fading trail that
  leaves nothing behind. Follows the global cursor; the page cursor is hidden.
- **荧光笔 / Highlighter (`H`)**: hold and drag to paint a translucent yellow
  stroke (14px, `rgba(245,197,24,.55)`) that stays until cleared, the slide
  changes, or the tool is switched off.
- **清除笔迹 (`C`)** clears ink without leaving the tool. `Esc` turns the tool off.
- Ink **does not carry across slides**: paging clears it and exits highlighter mode.
- While a tool is active, page iframes drop `pointer-events` so the canvas
  receives the drag; on exit each frame's pointer state is restored exactly as
  `go()` does (interactive pages get clicks back).
- Mutually exclusive with the magnifier: `Z` turns the tool off, `L`/`H` exits
  the zoom.
- The menu also lists 放大（Z）. Items show the shortcut on the right.

## Magnifier (`Z`) — PowerPoint-style zoom

Press `Z` to enter a **select** state: the slide dims and a 50%-wide × 50%-high
loupe follows the cursor. Click to confirm; the canvas scales ×2 around that
spot and the picture can be **dragged** to look around. `Esc` or a plain click
exits back to the fitted view. Built into `assets/runtime.js`, so every paginated
deck gets it for free.

- Composes with the fit scale (`--deck-scale`) rather than replacing it, so
  letterbox centring and fit-on-resize stay intact after exit.
- While active, paging is locked and page iframes drop `pointer-events`, so
  interactive pages cannot swallow the drag; both are restored on exit exactly
  as `go()` would.
- Drag is clamped: the ×2 canvas always covers the viewport, no white edges.
- Opt out per deck with `<body data-fit="fluid">` (the magnifier is disabled
  there), or just never press `Z`. Add `Z 放大` to the deck's hint bar so
  presenters discover it.

## Unified slide header (`<header class="slide-head">`)

Every body page puts its kicker + title in one **fixed header element** so the
title sits at the same position and size on every slide, regardless of how the
page's content is laid out (centred, top-aligned, grid, …). The header is
absolutely positioned and **outside** the content flow:

```html
<section class="slide" data-title="…">
  <header class="slide-head">
    <p class="kicker">模型</p>
    <h2 class="h2">企业上下文四层：<span class="accent">从消费到接入</span></h2>
  </header>
  <div class="slide-body">
    … page content …
  </div>
  <div class="deck-footer">…</div>
  <aside class="notes">…</aside>
</section>
```

- Geometry (defined once in the deck's `style.css`): header at `top:0`,
  `padding-top:64px`, `height:162px`; kicker lands at y=64, title at y=98
  (40px). `.slide-body` starts at y=162 with `margin-top:162px`.
- **Never** set `justify-content` on `.slide` to centre a page any more: put
  `.slide-body{justify-content:center}` in the page's own `<style>` instead.
  The header is not affected because it is out of flow. This was the original
  bug: pages that centred their content dragged the title down by 55–67px.
- Cover and closing slides keep their own `.h1` layout and do not use
  `.slide-head` (they are intentionally different).
- Keep the kicker short (2–8 chars: 问题 / 方案 / 模型 / 华为 / 决策 …); put the
  long sentence in the `h2`, with the key phrase wrapped in `<span class="accent">`.

## Default avatar (default portrait for the author byline)

Workspace-level shared asset: **`<workspace>/assets/avatar.jpg`** (336×336, square,
half-body portrait of 周志明). Every deck references it with the depth-relative
prefix, the same way it references `base.css` / `runtime.js`:

| File location | Reference |
|---|---|
| shell `index.html` | `assets/avatar.jpg` |
| page `slides/NN.html` | `../../assets/avatar.jpg` |

Use it on the cover byline and the closing slide, as a **42px circle**:

```html
<div class="speaker">
  <img class="av" src="../../assets/avatar.jpg" alt="周志明头像">
  <div><b>周志明</b><span>2026 年 12 月 · 内部汇报</span></div>
</div>
```

```css
.speaker .av{width:42px;height:42px;border-radius:50%;object-fit:cover;object-position:center center}
```

- **Never copy the file into a deck** (`<deck>/assets/avatar.jpg`) and never
  re-crop the source photo per deck: the shared file is the single source of
  truth. Changing the portrait once changes it everywhere.
- The crop is a **half-body** portrait on purpose (head, shoulders, hand-held
  mic), subject centred in the circle. A tight head crop reads badly at 42px.
- To replace the portrait, overwrite `assets/avatar.jpg` with another square
  image of similar framing (≥ 336px). Keep the filename.
- Author name / date live in the slide text next to the avatar, not in the asset.

## Hidden drill-down pages (`#hidden`)

A manifest line may end with `#hidden`. The page is still loaded and reachable
by `go()` / deep-link, but **keyboard, wheel and touch stepping skip it, and it is
omitted from the overview grid**; page numbering counts visible pages only. Use it
for detail slides that should not interrupt the narrative ("drill-down" targets):

```
slides/09-thanks.html              | 结束页
slides/10-detail-aws.html          | 附 · AWS Context 架构详解 #hidden
slides/11-detail-snowflake.html    | 附 · Snowflake 架构详解 #hidden
```

- **Open it from a visible page**: the opener needs `<body data-interactive>`
  (otherwise the shell keeps the frame `pointer-events:none`), then post the
  target **by manifest file name**, never by index, so inserting or reordering
  pages cannot break the link:
  ```js
  parent.postMessage({ type: 'preview-nav', toSrc: '10-detail-aws.html' }, '*');
  ```
  `preview-nav` also accepts `{ delta: ±1 }` (relative, skips hidden pages) and
  `{ to: <index> }` (legacy absolute; do not use in new pages).
  Interactive pages relay the wheel back to the shell automatically
  (`preview-wheel`), so paging keeps working while the cursor is over a
  clickable diagram; mark in-page scroll regions with `data-no-wheel` to opt out.
- **Return**: the hidden page listens for `click` anywhere (and Esc / Backspace),
  plays a scale-down on `.slide`, then posts `{ type: 'preview-nav', back: true }`
  to go back to whichever visible page opened it. Give it a footer hint like
  `点击任意位置返回 ↩` instead of a page number.
- Zoom-in on open: scale the clicked element to ~1.6 and fade it (~360ms) before
  posting `preview-nav`, so the cut to the detail page reads as a zoom.
- Hidden pages are real pages: they inherit theme, fonts and runtime like any
  other; a direct link (`index.html#/11`) opens them, which is fine for sharing.

## Writing guide

See [references/authoring-guide.md](references/authoring-guide.md) for a
step-by-step walkthrough: file structure, naming, how to transform an outline
into a deck, how to choose layouts and themes per audience, how to do a
Chinese + English deck, and how to export.

## Catalogs (load when needed)

- [references/themes.md](references/themes.md) — all 36 themes with when-to-use.
- [references/layouts.md](references/layouts.md) — all 36 layout types.
- [references/animations.md](references/animations.md) — 27 CSS + 20 canvas FX animations.
- [references/full-decks.md](references/full-decks.md) — all 15 full-deck templates.
- [references/presenter-mode.md](references/presenter-mode.md) — **演讲者模式 + 逐字稿编写指南（技术分享/演讲必看）**.
- [references/authoring-guide.md](references/authoring-guide.md) — full workflow.

## File structure

```
fenix-ppt/
├── SKILL.md                 (this file)
├── references/              (detailed catalogs, load as needed)
├── assets/
│   ├── base.css             (tokens + primitives — do not edit per deck)
│   ├── demo-images/*.svg    (tiny offline placeholders for the image-* layouts)
│   ├── fonts.css            (webfont imports)
│   ├── runtime.js           (keyboard + presenter + overview + theme cycle)
│   ├── themes/*.css         (36 token overrides, one per theme)
│   └── animations/
│       ├── animations.css   (27 named CSS entry animations)
│       ├── fx-runtime.js    (auto-init [data-fx] on slide enter)
│       └── fx/*.js          (20 canvas FX modules: particles/graph/fireworks…)
├── templates/
│   ├── deck.html                  (minimal 6-slide starter — single-file source,
│   │                               scaffolded as a paginated deck by new-deck.sh)
│   ├── theme-showcase.html        (36 slides, iframe-isolated per theme)
│   ├── layout-showcase.html       (iframe tour of all 36 layouts)
│   ├── animation-showcase.html    (20 FX + 27 CSS animation slides)
│   ├── full-decks-index.html      (gallery of all 15 full-deck templates)
│   ├── full-decks/<name>/         (15 scoped multi-slide deck templates)
│   └── single-page/*.html         (36 layout files with demo data)
├── scripts/
│   ├── deck-serve.sh           (经 fenix dashboard /files/ 直伺服源目录，见「交付预览地址」)
│   ├── new-deck.sh                (scaffold a paginated deck from any template)
│   ├── split-deck.sh              (convert a legacy single-file deck in place)
│   └── render.sh                  (headless Chrome → PNG)
└── examples/demo-deck/            (complete working deck)
```

## Rendering to PNG

`scripts/render.sh` wraps headless Chrome at
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. For multi-slide
capture, runtime.js exposes `#/N` deep-links, and render.sh iterates 1..N.

```bash
./scripts/render.sh templates/single-page/kpi-grid.html        # single page
./scripts/render.sh examples/demo-deck/index.html 8 out-dir    # 8 slides, custom dir
```

## Keyboard cheat sheet

```
←  →  Space  PgUp  PgDn  Home  End    navigate
swipe left / right (touch)              navigate — phones and tablets, no keyboard needed
Z                                       magnifier (PowerPoint-style zoom, see below)
right-click                             pointer menu: laser (L) / highlighter (H) / clear (C)
F                                       fullscreen
S                                       open presenter window (magnetic cards: current/next/script/timer)
N                                       quick notes drawer (bottom overlay)
R                                       reset timer (in presenter window)
?preview=N                              URL param — force preview-only mode (single slide, no chrome)
O                                       slide overview grid
T                                       cycle themes (reads data-themes attr)
A                                       cycle demo animation on current slide
#/N in URL                              deep-link to slide N
Esc                                     close all overlays
```

## License & author

MIT. Copyright (c) 2026 lewis &lt;sudolewis@gmail.com&gt;.
