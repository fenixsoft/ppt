# fenix-ppt skill 安装指南

> **给 agent 的指令**：用户把这份文件交给你，意思是「在本机安装 `fenix-ppt` skill」。按下面四步执行：① 获取 `fenix-ppt/` 文件夹 → ② 选定你所在 harness 的 skills 根目录 → ③ 复制进去 → ④ 跑验证与冒烟测试。每一步都写明了可检验的结果，**不要跳过第 4 步**。全程无需构建、无需 sudo，下载约 14 MB。

## 这是什么

`fenix-ppt`（HTML PPT Studio）是一个 **Agent Skill**：一个带 `SKILL.md` 的自包含文件夹，教 agent 用静态 HTML/CSS/JS 写专业演示文稿——36 个主题、36 种单页布局、15 套整 deck 模板、27 个 CSS 入场动画 + 20 个 canvas 特效、演讲者模式与逐字稿。装好之后，用户说「做一份 PPT / slides / 幻灯片 / 演讲稿」时，agent 就会加载它并按其流程工作。

- **发布位置**：GitHub 仓库 [`fenixsoft/ppt`](https://github.com/fenixsoft/ppt) 的 `skills/fenix-ppt/` 目录（GitHub Pages 镜像：<https://ppt.icyfenix.cn/skills/fenix-ppt/>）
- **形态**：符合 [agentskills.io 规范](https://agentskills.io/specification) 的目录型 skill，**与具体 harness 无关**——DeepSeek Harness、Claude Code、Codex、Cursor、Gemini CLI、Copilot 等都能用，区别只在「放到哪个目录」
- **依赖**：deck 本体零依赖（纯静态文件，字体已内置，离线可用）；脚手架脚本需要 `bash`；可选功能见第 5 步

### 前置条件

- 类 Unix 环境：Linux / macOS / WSL / Git Bash（脚本为 bash；Windows 原生 PowerShell 下脚本不可用，但 `SKILL.md` 的写作规则与 `templates/` 仍可手工使用）
- `git`（方式 B / C）或 `curl` + `unzip`（方式 D）
- `bash`、`sed`、`grep`、`find`——`scripts/new-deck.sh` 等脚本使用；`python3` 仅可选功能需要
- 约 30 MB 磁盘空间；能访问 `github.com`（否则见[故障排查](#故障排查)的离线路径）

## 第 1 步：获取 skill 文件夹

目标：得到一个完整的 `fenix-ppt/` 文件夹（421 个文件、约 14 MB，其中 12 MB 是离线字体 `assets/fonts/`——**不要删**，deck 离线渲染靠它）。四种方式任选：

**方式 A — 本机已有 ppt 仓库**（最快）：直接用 `<仓库>/skills/fenix-ppt`，跳到第 2 步。

**方式 B — 稀疏检出**（推荐，只下载 skill 目录，约 14 MB）：

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/fenixsoft/ppt.git /tmp/ppt-src
git -C /tmp/ppt-src sparse-checkout set skills/fenix-ppt
# 结果：/tmp/ppt-src/skills/fenix-ppt/
```

**方式 C — 整仓浅克隆**（同时得到「PPT 工作区」，见第 5 步）：

```bash
git clone --depth 1 https://github.com/fenixsoft/ppt.git /tmp/ppt-src
# 结果：/tmp/ppt-src/skills/fenix-ppt/
```

**方式 D — 下载 zip**（没有 git 时）：

```bash
curl -fsSL -o /tmp/ppt.zip https://github.com/fenixsoft/ppt/archive/refs/heads/master.zip
unzip -q /tmp/ppt.zip -d /tmp/ppt-zip
# 结果：/tmp/ppt-zip/ppt-master/skills/fenix-ppt/
```

拿到后先确认完整（四个关键文件都在、字体目录非空）：

```bash
SRC=/tmp/ppt-src/skills/fenix-ppt          # 按实际路径修改
test -f "$SRC/SKILL.md" && test -f "$SRC/assets/base.css" \
  && test -f "$SRC/scripts/new-deck.sh" && test -f "$SRC/templates/deck.html" \
  && [ "$(ls "$SRC/assets/fonts" | wc -l)" -gt 100 ] \
  && echo "ok: $(find "$SRC" -type f | wc -l) files, $(du -sh "$SRC" | cut -f1)"
```

期望：打印 `ok: 421 files, 14M` 左右（`du` 因文件系统块大小略有差异；文件数应与[附录 A](#a-包内容)一致）。

## 第 2 步：选择安装目录

Skill 只有放在 **agent 会扫描的 skills 根目录**下才会被发现。两条硬性规则：

1. **文件夹名必须恰好是 `fenix-ppt`**——与 `SKILL.md` 里 `name: fenix-ppt` 一致，别改成 `ppt`、`html-ppt` 之类；
2. **必须直接放在根目录下一层**：`<根>/fenix-ppt/SKILL.md`。多数 harness 只扫一层、不递归，不要套 `skills/fenix-ppt/fenix-ppt/` 这样的嵌套。

用户级目录（装一次，所有项目可用）——按你所在的 harness 选一行：

| Harness | 用户级 skills 根目录 | 安装后的路径 |
|---|---|---|
| DeepSeek Harness（DSH） | `~/.dsh/skills/` 或 `~/.agents/skills/` | `~/.dsh/skills/fenix-ppt/SKILL.md` |
| Claude Code | `~/.claude/skills/` | `~/.claude/skills/fenix-ppt/SKILL.md` |
| OpenAI Codex | `~/.codex/skills/` 或 `~/.agents/skills/` | `~/.agents/skills/fenix-ppt/SKILL.md` |
| Cursor | `~/.cursor/skills/` | `~/.cursor/skills/fenix-ppt/SKILL.md` |
| Gemini CLI | `~/.gemini/skills/` | `~/.gemini/skills/fenix-ppt/SKILL.md` |
| GitHub Copilot CLI | `~/.copilot/skills/` | `~/.copilot/skills/fenix-ppt/SKILL.md` |
| 其他兼容 agentskills.io 的 agent（OpenCode、Windsurf、Cline、Roo Code、Goose、Amp、Junie 等） | 多数读 `~/.agents/skills/`，否则查其文档 | — |

**拿不准就用 `~/.agents/skills/`**：它是 agentskills.io 生态里跨客户端共享 skill 的通用惯例目录，DSH、Codex 及上表大多数 agent 都读。注意 **Claude Code 不扫 `~/.agents/skills/`**——同时用 Claude Code 的话要另装一份到 `~/.claude/skills/`（见第 3 步「多 harness」）。

怎么判断自己运行在哪个 harness：环境变量里有 `DSH_HOME` / `DSH_PROFILE` → DSH；有 `CLAUDECODE` → Claude Code；都看不出来就问用户，或默认 `~/.agents/skills/`。

项目级目录（只在某个仓库里可用）：同一文件夹放到 `<repo>/.agents/skills/fenix-ppt/`（通用），或 `<repo>/.dsh/skills/`、`<repo>/.claude/skills/`（对应 harness）。一般用不到。

## 第 3 步：安装

先定两个变量，后面所有命令都用：

```bash
SRC=/tmp/ppt-src/skills/fenix-ppt          # 第 1 步得到的文件夹
ROOT=~/.agents/skills                       # 第 2 步选定的 skills 根目录
```

**默认做法：复制**（推荐——自包含，不依赖源目录以后是否还在）：

```bash
mkdir -p "$ROOT"
if [ -e "$ROOT/fenix-ppt" ] || [ -L "$ROOT/fenix-ppt" ]; then          # 已有则备份，可重复执行
  mv "$ROOT/fenix-ppt" "$ROOT/fenix-ppt.bak.$(date +%Y%m%d-%H%M%S)"
fi
cp -R "$SRC" "$ROOT/fenix-ppt"
chmod +x "$ROOT"/fenix-ppt/scripts/*.sh     # zip 方式会丢可执行位，统一补上
```

**可选做法：软链**（源目录是长期保留的 git 检出、希望 `git pull` 后 skill 自动跟着更新时用）：

```bash
mkdir -p "$ROOT"
if [ -e "$ROOT/fenix-ppt" ] || [ -L "$ROOT/fenix-ppt" ]; then
  mv "$ROOT/fenix-ppt" "$ROOT/fenix-ppt.bak.$(date +%Y%m%d-%H%M%S)"
fi
ln -s "$(cd "$SRC" && pwd)" "$ROOT/fenix-ppt"
```

软链注意：源目录不要留在 `/tmp`（重启即丢，先 `mv` 到如 `~/src/ppt`）；DSH 明确支持软链目录，其他 harness 未必跟随——装完按第 4 步验证，没被发现就改回复制；Windows 上建软链需开发者模式或管理员权限，直接复制即可。

**多 harness**：每个要用的 harness 各放一份。例如 DSH + Claude Code：

```bash
# 已按上面复制到 ~/.agents/skills/fenix-ppt 之后：
mkdir -p ~/.claude/skills && cp -R ~/.agents/skills/fenix-ppt ~/.claude/skills/fenix-ppt
```

## 第 4 步：验证

```bash
ROOT=~/.agents/skills             # 若这是新的 shell 会话，先重新指定第 2 步选定的根目录
SKILL="$ROOT/fenix-ppt"

# 1) 结构完整
test -f "$SKILL/SKILL.md" && test -f "$SKILL/references/themes.md" \
  && test -f "$SKILL/templates/deck.html" && test -f "$SKILL/assets/fonts.css" \
  && test -d "$SKILL/assets/fonts" && echo "✔ 结构完整"

# 2) frontmatter 合法：name 为 kebab-case 且与目录名一致，description 必填
head -3 "$SKILL/SKILL.md"        # 应看到 name: fenix-ppt 和 description: ...

# 3) 脚本可执行
ls -l "$SKILL"/scripts/*.sh      # 5 个 .sh 都带 x 位

# 4) 脚本能跑
"$SKILL/scripts/new-deck.sh" --help
```

**冒烟测试**——用 skill 自带脚手架往临时目录生成一个 deck。`new-deck.sh` 会逐个校验 deck 里每个本地引用（CSS / JS / 字体）能否解析到 skill 自带的 `assets/`，任何一个解析失败就 `exit 1`，所以这一步通过 = 资产链路完整：

```bash
SMOKE=$(mktemp -d)
"$SKILL/scripts/new-deck.sh" smoke "$SMOKE" -t pitch-deck
# 期望看到：
#   ✔ created .../smoke/index.html
#   refs:     N local reference(s) verified      （N > 0）
ls "$SMOKE/smoke/slides" | head        # 分页 deck：slides/ 下若干 NN-*.html
rm -rf "$SMOKE"
```

**让 harness 发现它**：多数 harness 在会话启动时扫描 skills 目录（DSH 例外：它监听目录，放入即生效），所以**新开一个会话**，确认 skill 列表里出现 `fenix-ppt`。然后用一句话验收——「用 fenix-ppt 做一份 3 页的测试 deck」——agent 应先加载 skill，再按它的流程确认内容 / 风格 / 模板后脚手架。

**验证通过后向用户报告**：安装路径、冒烟测试的 `refs` 数、以及「需新开会话才会出现在 skill 列表」。

## 第 5 步：装完之后

### 怎么用

用户提「做一份 PPT / slides / 幻灯片 / 演讲稿 / 小红书图文」等，agent 加载 `fenix-ppt`，先确认内容与观众、风格主题、起始模板三件事，再用

```bash
"$SKILL/scripts/new-deck.sh" <deck-name> [输出父目录] [-t <模板>]
```

生成**分页 deck**（`index.html` 壳 + `slides/NN.html` 每页一文件），然后逐页写内容。deck 里的 `../assets/` 相对路径由脚本自动算好、指向 **skill 自带**的 `assets/`，所以 deck 可以生成在任何目录，双击 `index.html` 即可离线演示（`← →` 翻页、`T` 换主题、`S` 演讲者模式、`O` 总览）。

> 建议把 deck 生成到固定的工作目录（如 `~/decks`）并显式传入父目录——不传时默认落在 `<skill>/examples/`。

### 可选：PPT 工作区（`fenixsoft/ppt` 仓库本身）

仓库根目录就是一个 deck 工作区：`assets/`（框架 + 默认作者头像 `avatar.jpg`）、`scripts/export-pdf.py`（矢量 PDF 导出）、`scripts/deck-serve.sh`、`README.md`（工作区约定）。第 1 步用方式 C 的话已经有了。**放在工作区一级子目录、引用工作区 `../assets/` 的 deck**（用工作区自己的 `scripts/new-deck.sh` 脚手架）才能用工作区脚本；skill 脚手架生成的 deck 引用的是 skill 自带的 `assets/`，两者各自独立。

### 可选依赖

| 功能 | 需要 | 备注 |
|---|---|---|
| 写 / 演示 deck | 无 | 纯静态；字体已内置，离线可用 |
| `scripts/serve.sh`（本地 HTTP 预览，带缓存头） | `python3` | 也可直接 `file://` 打开 |
| `scripts/render.sh`（导出 PNG） | Google Chrome | 脚本写死 macOS 路径 `/Applications/Google Chrome.app/…`；Linux / Windows 需把脚本第 14 行 `CHROME=` 改成本机 Chrome / Chromium 可执行文件 |
| `scripts/deck-serve.sh`（经 fenix dashboard 生成交付预览地址） | `python3`、`curl`、运行中的 fenix dashboard 且工作区已注册 | Fenix 团队内部交付流程，不用可忽略 |
| 工作区 `scripts/export-pdf.py`（矢量 PDF） | `python3` + `playwright` + `pypdf` + Chromium | 属于 ppt 工作区，不在 skill 内 |

## 更新与卸载

- **更新**：`git -C /tmp/ppt-src pull`（或重做第 1 步）后重跑第 3 步，旧版会自动改名为 `fenix-ppt.bak.<时间戳>`，确认新版可用后删掉备份即可。
- **卸载**：`rm -rf "$ROOT/fenix-ppt"`（软链则 `rm "$ROOT/fenix-ppt"`，只删链接）。

## 故障排查

| 现象 | 原因 / 处理 |
|---|---|
| 新会话里看不到 `fenix-ppt` | ① 目录名不是 `fenix-ppt`；② 放错了根（如 Claude Code 放进了 `~/.agents/skills`）；③ 多套了一层目录。用 `find ~ -path '*/fenix-ppt/SKILL.md' 2>/dev/null` 定位实际位置 |
| skill 在列表里但加载报错 / 被静默忽略 | `SKILL.md` 开头的 YAML frontmatter 不完整（`name` 或 `description` 缺失）。`head -4 SKILL.md` 检查 |
| `new-deck.sh` 报 `unresolved reference` | 复制不完整，常见于漏掉 `assets/fonts/`。回到第 1 步「确认完整」重查 |
| 软链方式不被发现 | 该 harness 不跟随软链 → 改为复制 |
| `render.sh` 报 `Chrome not found` | 见「可选依赖」表 |
| `github.com` 不可达 | 在能联网的机器上做第 1 步，把整个 `fenix-ppt/` 文件夹拷过来（scp / U 盘），再从第 2 步继续；装好后运行时不需要网络 |

## 附录

### A. 包内容

```
fenix-ppt/
├── SKILL.md                 agent 读的主指令（开头是触发条件 frontmatter）
├── references/              6 份目录：themes / layouts / animations / full-decks / presenter-mode / authoring-guide
├── assets/                  设计令牌 base.css、runtime.js、36 个主题、27+20 个动画、离线字体 fonts/（12 MB）
├── templates/               deck.html 骨架、36 个单页布局、15 套整 deck 模板、4 个 showcase
├── scripts/                 new-deck.sh · split-deck.sh · render.sh · serve.sh · deck-serve.sh
├── examples/demo-deck/      示例 deck
├── README.md                fenix-ppt 自己的说明（功能总览、快速开始、脚本用法）
└── LICENSE                  MIT
```

本版 421 个文件、约 14 MB。**完全自包含**：deck 运行与全部脚本需要的文件都在这个文件夹里，安装与使用不涉及任何其他仓库。相对 skill 的开发目录省略了上游 README 的配图 `docs/readme/`（4.7 MB）和验证截图 `scripts/verify-output/`（5.4 MB）——两者都不参与运行。

### B. 来源与版本

- 本包**自包含**：所有运行所需文件都在 `skills/fenix-ppt/` 内，安装与使用都**不需要**任何其他仓库。
- 起源：基于 MIT 开源项目 [lewislulu/html-ppt-skill](https://github.com/lewislulu/html-ppt-skill)（基线 commit `fd16290`，作者 lewis）定制并更名为 `fenix-ppt`——重写 `SKILL.md`（dashboard 交付、演讲者模式、隐藏详解页、默认头像等章节）；升级 `assets/base.css`、`assets/fonts.css`、`assets/runtime.js` 并**内置离线字体**；新增 `scripts/deck-serve.sh`、`serve.sh`、`split-deck.sh`；更新 `references/authoring-guide.md`、`scripts/new-deck.sh`、`scripts/render.sh`、`templates/deck.html`、`assets/themes/magazine-bold.css`；README 重写为 fenix-ppt 自己的说明。上游仅在 `LICENSE`（MIT 版权声明）与 README 署名中出现。
- 本文件与 `skills/fenix-ppt/` 同在 [`fenixsoft/ppt`](https://github.com/fenixsoft/ppt) 仓库 `master` 分支；在线版：<https://ppt.icyfenix.cn/install.md>。

### C. 各 harness 目录约定的依据

- **DSH**：安装包 `@deepseek-ai/dsh-skill-filesystem` 的文档——扫描 `<project>/.dsh/skills`、`<project>/.agents/skills`、`~/.dsh/skills`、`~/.agents/skills` 四个根，仅识别一层 `<根>/<name>/SKILL.md`，支持软链，目录变化热加载。
- **Claude Code / Codex / Cursor / Gemini CLI / Copilot 等**：[agentskills.io 规范](https://agentskills.io/specification)、[agentskills.io 客户端实现指南](https://agentskills.io/client-implementation/adding-skills-support)（`.agents/skills/` 作为跨客户端共享惯例）及 [Agent Skills cheatsheet](https://devhints.io/skills) 的目录对照表。
