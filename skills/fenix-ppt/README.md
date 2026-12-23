# fenix-ppt · HTML PPT Studio

一个**自包含的 Agent Skill**：教 agent 用静态 HTML/CSS/JS 写专业演示文稿。36 个主题、36 种单页布局、15 套整 deck 模板、27 个 CSS 入场动画 + 20 个 canvas 特效、带逐字稿的演讲者模式。与 harness 无关——DeepSeek Harness、Claude Code、Codex、Cursor、Gemini CLI 等都能用，区别只在放到哪个目录。

## 安装

三步：取 `skills/fenix-ppt/` → 放进 agent 的 skills 根目录 → 验证。完整步骤（各 harness 目录表、验证与冒烟测试、故障排查）见仓库根目录的 **[install.md](https://github.com/fenixsoft/ppt/blob/master/install.md)**（镜像：<https://ppt.icyfenix.cn/install.md>）。最快路径（适用于扫描 `~/.agents/skills/` 的 agent）：

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/fenixsoft/ppt.git /tmp/ppt-src
git -C /tmp/ppt-src sparse-checkout set skills/fenix-ppt
mkdir -p ~/.agents/skills && cp -R /tmp/ppt-src/skills/fenix-ppt ~/.agents/skills/fenix-ppt
```

Claude Code 改放 `~/.claude/skills/fenix-ppt`。无需构建、无需安装依赖；字体已内置在 `assets/fonts/`，deck 离线可用。

## 能做什么

| | 数量 | 位置 | 目录文档 |
|---|---|---|---|
| 主题 | 36 | `assets/themes/` | `references/themes.md` |
| 整 deck 模板 | 15 | `templates/full-decks/` | `references/full-decks.md` |
| 单页布局 | 36 | `templates/single-page/` | `references/layouts.md` |
| CSS 入场动画 | 27 | `assets/animations/animations.css` | `references/animations.md` |
| canvas 特效 | 20 | `assets/animations/fx/` | `references/animations.md` |
| 演讲者模式 + 逐字稿 | `S` 键 | `assets/runtime.js` | `references/presenter-mode.md` |

浏览器里直接打开 deck：`← →` 翻页、`T` 换主题、`S` 演讲者视图、`O` 总览、`Z` 放大、右键激光笔 / 荧光笔、`#/N` 深链。

## 快速开始

```bash
S=~/.agents/skills/fenix-ppt                            # 按实际安装位置
$S/scripts/new-deck.sh my-talk ~/decks -t pitch-deck    # 从模板脚手架一份分页 deck
open ~/decks/my-talk/index.html
```

- `new-deck.sh <name> [父目录] [-t <模板>]`——模板可选 `deck`（最小骨架）、15 个 full-deck 名、36 个 single-page 名。自动把 `assets/` 相对路径算到 skill 自带的 `assets/`，并校验每个本地引用都能解析，任何一个解析失败即退出 1。
- `split-deck.sh <deck>/index.html`——旧版单文件 deck 原地转分页（备份为 `index.html.single.bak`）。
- `serve.sh [port] [root]`——带缓存头的本地静态服务，分页 deck 的共享资源只走一次网络。
- `render.sh <html> [N|all] [out-dir]`——headless Chrome 导出 PNG（需 Google Chrome）。
- `deck-serve.sh <deck>`——经 fenix dashboard 生成交付预览地址（Fenix 团队内部流程，不用可忽略）。

## 目录结构

```
fenix-ppt/
├── SKILL.md                 agent 读的主指令（开头是触发条件 frontmatter）
├── references/              按需加载的目录：themes / layouts / animations / full-decks / presenter-mode / authoring-guide
├── assets/                  base.css 令牌与原语、runtime.js、36 主题、27+20 动画、离线字体 fonts/
├── templates/               deck.html 骨架、36 单页布局、15 整 deck 模板、4 个 showcase（浏览器打开按 ← → 浏览）
├── scripts/                 new-deck.sh · split-deck.sh · render.sh · serve.sh · deck-serve.sh
├── examples/demo-deck/      示例 deck
└── LICENSE                  MIT
```

## 给 agent

agent 读的是 `SKILL.md`——开头的 frontmatter 决定何时触发（用户要 PPT / slides / 幻灯片 / 演讲稿 / 小红书图文……），正文是写作规则与工作流，`references/` 按需加载。想预览全部主题 / 布局 / 动画 / 模板，浏览器打开 `templates/*-showcase.html` 与 `templates/full-decks-index.html`。

## 来源与许可

MIT，版权声明见 [LICENSE](LICENSE)。基于开源项目 [lewislulu/html-ppt-skill](https://github.com/lewislulu/html-ppt-skill)（作者 lewis）定制并更名为 fenix-ppt：内置离线字体，新增 dashboard 交付、演讲者模式、隐藏详解页、默认头像等章节与脚本。**本包完全自包含，安装与使用都不需要上游仓库。**
