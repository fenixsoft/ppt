#!/usr/bin/env bash
# fenix-ppt :: deck-serve.sh — 生成经 fenix dashboard 直伺服**源目录**的 PPT 访问地址
#
# 用法:
#   ./scripts/deck-serve.sh <deck 目录> [--pretty]
#   ./scripts/deck-serve.sh <deck 目录>/index.html            # 同上，取其所在目录
#   ./scripts/deck-serve.sh <工作区根> --list                   # 列出工作区内可伺服的 deck
#
# 与 fenix-prototype 的 proto_serve.py 同一交付口径：不独立起服、生命周期零管理，
# 由常驻 fenix dashboard（默认 127.0.0.1:8787，经 frp 对外）伺服。
#
# **不复制、不暂存**：dashboard 的 GET /files/<project>/<relpath> 路由把已注册
# 工作区根直接映射到 URL 路径段，deck 页面里的 ../assets/ 按工作区根解析，
# 源文件改完刷新即见（该路由恒 no-store）。本脚本只做三件事：
#   1. 校验输入（deck 目录含 index.html；所在工作区含 assets/）；
#   2. 探测存活 dashboard，确认工作区已注册；
#   3. 端到端验证 deck 首页与共享资产均 HTTP 200，通过后才输出 url。
# 之后改页面**不需要**再跑本脚本（地址不变，刷新即可）；改了工作区注册 /
# dashboard 端口时才需要重跑。
#
# 输出：JSON（stdout）。退出码即诊断：
#   0 ok（url 可直接交付）  2 输入错误  3 dashboard 不存活  4 工作区未注册
#   5 URL 验证失败（非 200，通常是 dashboard 版本过旧无 /files/ 路由）
set -euo pipefail

PRETTY=0
LIST=0
DASH_PORT=""
DECK=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pretty) PRETTY=1; shift ;;
    --list) LIST=1; shift ;;
    --dashboard-port) DASH_PORT="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) DECK="$1"; shift ;;
  esac
done

emit() { if [[ $PRETTY -eq 1 ]]; then printf '%s' "$1" | python3 -m json.tool; else printf '%s\n' "$1"; fi; }
fail() { # fail <code> <error> <message> [hint]
  local js; js=$(python3 - "$2" "$3" "${4:-}" <<'PY'
import json,sys
e,m,h=sys.argv[1:4]; d={"ok":False,"error":e,"message":m}
if h: d["hint"]=h
print(json.dumps(d,ensure_ascii=False))
PY
); emit "$js" >&2; exit "$1"; }

[[ -n "$DECK" ]] || fail 2 "usage" "用法: deck-serve.sh <deck 目录|index.html> [--pretty] | <工作区根> --list"
[[ -d "$DECK" ]] && DIR="$(cd "$DECK" && pwd)" || DIR="$(cd "$(dirname "$DECK")" && pwd)"

if [[ $LIST -eq 1 ]]; then
  WS="$DIR"
  [[ -d "$WS/assets" ]] || fail 2 "workspace-assets-missing" "不是 PPT 工作区（无 assets/）：$WS"
  python3 - "$WS" <<'PY'
import json,sys
from pathlib import Path
ws=Path(sys.argv[1]); out=[]
for idx in sorted(ws.glob("*/index.html")):
    if idx.parent.name.startswith(".") or (idx.parent/".fenix").exists() and idx.parent.name==".fenix": continue
    out.append({"deck": idx.parent.name, "path": str(idx.parent)})
print(json.dumps({"ok":True,"workspace":str(ws),"decks":out},ensure_ascii=False,indent=1))
PY
  exit 0
fi

[[ -f "$DIR/index.html" ]] || fail 2 "deck-not-found" "deck 目录内没有 index.html：$DIR"
DECK_NAME="$(basename "$DIR")"
WORKSPACE="$(cd "$DIR/.." && pwd)"
[[ -d "$WORKSPACE/assets" ]] || fail 2 "workspace-assets-missing" "找不到工作区共享资产目录：$WORKSPACE/assets（deck 应位于工作区的一级子目录）"
[[ "$DECK_NAME" == ".fenix" || "$DIR" == *"/.fenix/"* ]] && fail 2 "deck-in-staging" "deck 位于 .fenix 暂存区内，已不再需要暂存；请改用工作区下的源 deck"

# ---- 探测 dashboard（端口候选链同 proto_serve.py）----
CFG="${HOME:-/root}/.config/fenixd/dashboard.yaml"
cands=()
[[ -n "$DASH_PORT" ]] && cands+=("$DASH_PORT")
if [[ -f "$CFG" ]]; then
  p=$(grep -E '^\s*port:\s*[0-9]+' "$CFG" | head -1 | sed -E 's/.*port:\s*([0-9]+).*/\1/'); [[ -n "$p" ]] && cands+=("$p")
fi
cands+=(8787)
mapfile -t cands < <(printf '%s\n' "${cands[@]}" | awk 'NF && !seen[$0]++')

alive=()
for port in "${cands[@]}"; do
  payload=$(curl -s --max-time 3 "http://127.0.0.1:$port/api/projects" || true)
  [[ -z "$payload" ]] && continue
  alive+=("$port")
  reg=$(PAYLOAD="$payload" WORKSPACE="$WORKSPACE" python3 -c '
import json,os
try: d=json.loads(os.environ["PAYLOAD"])
except Exception: raise SystemExit
ps=d.get("projects",d) if isinstance(d,dict) else d
ws=os.path.realpath(os.environ["WORKSPACE"])
for p in ps:
    if os.path.realpath(str(p.get("path","")))==ws and p.get("exists",True):
        print(p.get("name","")); break')
  [[ -z "$reg" ]] && continue
  base="http://127.0.0.1:$port/files/$reg/$DECK_NAME/"
  # 端到端验证：首页 + 一张共享资产都须 200（资产 404 说明 dashboard 版本
  # 过旧只认 /proto/ 或工作区 assets 缺失），传输层失联重试一次再定性
  for u in "$base" "http://127.0.0.1:$port/files/$reg/assets/base.css"; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 "$u" || echo 000)
    [[ "$code" == "000" ]] && code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 "$u" || echo 000)
    [[ "$code" == "200" ]] || fail 5 "deck-url-unreachable" "dashboard 存活但 URL 验证失败（HTTP $code）：$u" "确认 dashboard 已升级到含 /files/ 路由的版本；核对工作区 assets/base.css 存在"
  done
  emit "{\"ok\":true,\"url\":\"$base\",\"dashboard\":\"http://127.0.0.1:$port\",\"port\":$port,\"project\":\"$reg\",\"deck\":\"$DECK_NAME\",\"source_dir\":\"$DIR\",\"mode\":\"direct\"}"
  exit 0
done
[[ ${#alive[@]} -gt 0 ]] && fail 4 "workspace-not-registered" "dashboard 存活（端口：${alive[*]}）但工作区未注册：$WORKSPACE" "在 ~/.config/fenixd/dashboard.yaml 的 projects: 下追加 {name, path}（dashboard 热重载）"
fail 3 "dashboard-not-alive" "dashboard 不存活（探测端口：${cands[*]}）" "sudo systemctl start fenix-dashboard；存活后重跑"
