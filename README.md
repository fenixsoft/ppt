# ~/ppt — PPT 工作区

基于 [html-ppt-skill](https://github.com/lewislulu/html-ppt-skill) 的自包含静态 HTML 演示文稿工作区。
纯静态 HTML/CSS/JS，无构建步骤，离线可渲染（仅 webfont 走 CDN，失败时回退系统字体）。

> **装成 agent skill**：本仓库 `skills/fenix-ppt/` 是自包含的 fenix-ppt skill（DSH / Claude Code / Codex 等通用），安装步骤见 [install.md](install.md)。

## 目录结构

```
~/ppt/
├── assets/            共享框架（所有 deck 通过相对路径引用，勿在 deck 内复制）
│   ├── base.css       设计令牌 + 基础组件（.slide / .img-frame / chrome 槽位）
│   ├── fonts.css      webfont 引入
│   ├── runtime.js     键盘/触摸/滚轮导航 + 演讲者模式 + 概览网格
│   ├── themes/        36 个主题（每主题一个 CSS 令牌覆盖文件）
│   ├── animations/    27 个 CSS 入场动画 + 20 个 canvas 特效（fx/）
│   └── demo-images/   离线占位图（SVG）
├── templates/
│   ├── deck.html                最小 6 页骨架
│   ├── single-page/             36 个单页布局（带示例数据，复制即用）
│   ├── full-decks/              15 个整套模板（pitch-deck / tech-sharing / 周报 / 小红书…）
│   └── *-showcase.html          主题/布局/动画/模板 浏览器（打开按 ← → 翻阅）
├── scripts/
│   ├── new-deck.sh              新建 deck 脚手架（自动重写 assets 相对路径并自检引用）
│   ├── export-pdf.py            deck 导出矢量 PDF（分页 / 单文件 deck 通吃）
│   └── render.sh                headless Chrome 截图导出 PNG
└── <deck-name>/                 每个 deck 一个目录，index.html 为入口
    └── demo/                    工作区自带示例 deck，可随时删除
```

## 新建一份 PPT

```bash
cd ~/ppt
./scripts/new-deck.sh <deck-name>              # 从最小骨架创建
./scripts/new-deck.sh <deck-name> -t tech-sharing   # 从整套模板创建（15 选 1）
./scripts/new-deck.sh <deck-name> -t kpi-grid  # 从单个布局创建（36 选 1）
```

生成的 deck 位于 `~/ppt/<deck-name>/index.html`，引用 `../assets/`。
**直接用浏览器打开即可演示。**

## 快捷键

```
← → / 空格 / PgUp PgDn    翻页（触摸滑动、鼠标滚轮同样可用）
T                         循环切换主题
F                         全屏
O                         概览网格
S                         演讲者模式（当前页/下一页预览 + 逐字稿 + 计时器）
N                         备注抽屉
#/N                       URL 深链到第 N 页（如 index.html#/3）
```

演讲稿写在每页的 `<aside class="notes">` 内（display:none，仅 S 模式可见）。

## 导出 PNG

```bash
cd ~/ppt
./scripts/render.sh <deck-name>/index.html all     # 自动检测页数，逐页导出到 <deck-name>/png/
```

依赖本机 Chrome/Chromium（自动探测，或用 `CHROME_BIN=...` 指定）。

## 默认头像

`assets/avatar.jpg` 是作者署名的默认头像（336×336 半身照，周志明）。封面与结束页的署名处直接引用，**不要复制到 deck 内**：

- 壳 `index.html`：`assets/avatar.jpg`；页面 `slides/NN.html`：`../../assets/avatar.jpg`
- 显示为 42px 圆形：`width:42px;height:42px;border-radius:50%;object-fit:cover;object-position:center center`
- 换头像时直接覆盖这个文件（保持正方形、相近构图、≥336px），所有 deck 同步生效

## 隐藏详解页（`#hidden`）

清单行尾加 `#hidden` 的页面：可被 `go()` / 深链直达，但**翻页会跳过、总览不显示、页码不计数**。用于"点击架构图看详解"这类不打断主线的页面。

- 打开方：`<body data-interactive>` + `parent.postMessage({type:'preview-nav', to:<清单索引>}, '*')`
- 返回：详解页监听 `click` / `Esc`，缩小动画后 `postMessage` 回打开方索引
- 详见 fenix-ppt skill 的 "Hidden drill-down pages"

## 通过 HTTP 预览（交付用）

deck 通过常驻 fenix dashboard **直伺服源目录**（方式与 fenix-prototype 一致，不独立起服、不做副本）：

```bash
./scripts/deck-serve.sh context            # 校验并输出访问地址（JSON）
./scripts/deck-serve.sh . --list           # 列出工作区内所有可伺服的 deck
```

- 对外交付地址按 `~/.agents/AGENTS.md` 的「PPT 访问地址」规则替换主机：端口：`http://home.icyfenix.cn:8787/files/ppt/<deck>/`（纯 HTTP，禁用 https）；
- **改完源文件刷新即见**，地址固定，不需要再跑脚本（路由 no-store，直读源目录）；
- 路由只放行 html/css/js/字体/图片等白名单后缀，源码与配置恒 404；工作区已注册，**不要在 ppt/ 下放敏感文件**；
- 退出码即诊断：`3` dashboard 不存活，`4` 工作区未注册，`5` dashboard 版本过旧（无 `/files/` 路由）。详见 fenix-ppt skill 的「交付预览地址」。

## 导出 PDF

```bash
cd ~/ppt
./scripts/export-pdf.py <deck-name>              # 生成 <deck-name>/<deck-name>-deck.pdf
./scripts/export-pdf.py <deck-name> -o 自定.pdf  # 自定义输出路径
```

- **分页 deck**（`slides/` + `data-slides` 清单）：逐页经 Chromium `page.pdf()` 导出后合并；
  页码自动修正为真实 `N/总页数`（单页文件里的页码由 runtime 动态写入，静态导出会失真），页脚保留。
- **legacy 单文件 deck**：整份一次导出，`@media print` 样式保证一页一张 slide。
- 输出为**矢量 PDF**（文字可选中复制，非截图拼合），页面尺寸 1920×1080（16:9）。
- 全幅内嵌页（无 `deck-footer` 的页）导出后同样没有页码，与线上呈现一致。

依赖：`python3 -m pip install playwright pypdf && python3 -m playwright install chromium`。
逐页中间产物在 `.playwright-cli/pdf-<deck-name>/`（已 gitignore）。

## 约定

- **颜色一律用令牌**（`var(--text-1)` / `var(--accent)`），不写死十六进制值；
  强调色上的文字用 `var(--accent-ink)`。
- **写新页先抄布局**：从 `templates/single-page/` 找最接近的复制改造，不从零手写。
- **图片必须套 `.img-frame`**，截图/架构图加 `contain` 类避免裁切。
- **主题试戴**：浏览器打开 `templates/theme-showcase.html` 可一次看全 36 个主题。
- 改 `assets/runtime.js` 里的定制（滚轮翻页等）会影响所有 deck，改动前先确认。
