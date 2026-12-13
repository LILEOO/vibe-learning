#!/bin/bash
# Vibe Learning：安装，或者更新到最新（只支持 Mac）。
#
#   curl -fsSL https://raw.githubusercontent.com/Tasihi89/vibe-learning/main/install.sh | bash
#
# 做的事：
#   1. 确认这台 Mac 上装了 Claude Code
#   2. 把程序放到 ~/.claude/skills/vibe-learning/（它同时是一个 Claude Code skill，打 /vibe-learning 就能用）
#   3. 找一个 18 版以上的 Node；没有就下载官方的一份，只放在 ~/.vibe-learning/_node/，不动系统
#   4. 运行 setup.mjs：在「应用程序」里做 Vibe Learning 图标、桌面放一个快捷方式、打开首页
# 学习记录在 ~/.vibe-learning/，更新时不动。
#
# 测试用的环境变量（平时不用）：VIBE_LEARNING_SOURCE（从本地文件夹装，不下载）、VIBE_LEARNING_DIR（装到哪）、
# VIBE_LEARNING_HOME（数据目录）、VIBE_LEARNING_APP_DIR、VIBE_LEARNING_DESKTOP、VIBE_LEARNING_NO_OPEN、VIBE_LEARNING_NODE_DOWNLOAD
set -euo pipefail

# 整个脚本包在 main 里：用 curl … | bash 运行时，bash 先读完整个脚本再执行
main() {

  REPO="Tasihi89/vibe-learning"
  BRANCH="main"
  DIR="${VIBE_LEARNING_DIR:-$HOME/.claude/skills/vibe-learning}"
  DATA="${VIBE_LEARNING_HOME:-$HOME/.vibe-learning}"
  NODE_MAJOR=22

  step() { printf '\n▶ %s\n' "$*"; }
  fail() { printf '\n✗ 没装好：%s\n' "$*" >&2; exit 1; }

  [ "$(uname -s)" = "Darwin" ] || fail "Vibe Learning 目前只支持 Mac。"

  # ---------- 1. Claude Code / Antigravity CLI ----------
  step "检查命令行 AI（Claude Code / Antigravity）"
  CLAUDE="$(command -v claude 2>/dev/null || true)"
  for c in "$HOME/.local/bin/claude" "$HOME/.npm-global/bin/claude" "$HOME/.claude/local/claude" /opt/homebrew/bin/claude /usr/local/bin/claude; do
    if [ -z "$CLAUDE" ] && [ -x "$c" ]; then CLAUDE="$c"; fi
  done
  AGY="$(command -v agy 2>/dev/null || true)"
  for a in "$HOME/.local/bin/agy" "$HOME/.gemini/antigravity/bin/agy" /opt/homebrew/bin/agy /usr/local/bin/agy; do
    if [ -z "$AGY" ] && [ -x "$a" ]; then AGY="$a"; fi
  done
  [ -n "$CLAUDE" ] || [ -n "$AGY" ] || fail "这台电脑上找不到 Claude Code（claude）或 Antigravity CLI（agy）。先装好其中任意一个并登录，再运行一次。"
  # 图标会记下现在的 PATH，确保里面包含找到的命令行工具
  if [ -n "$AGY" ]; then export PATH="$(dirname "$AGY"):$PATH"; echo "  找到了 Antigravity：$AGY"; fi
  if [ -n "$CLAUDE" ]; then export PATH="$(dirname "$CLAUDE"):$PATH"; echo "  找到了 Claude Code：$CLAUDE"; fi

  # ---------- 2. 程序 ----------
  step "下载 Vibe Learning"
  mkdir -p "$(dirname "$DIR")"
  if [ -e "$DIR" ] && [ ! -f "$DIR/serve.mjs" ]; then
    fail "$DIR 已经有别的东西了（不是 Vibe Learning）。挪走它再运行一次。"
  fi
  can_git() { /usr/bin/xcode-select -p >/dev/null 2>&1 && command -v git >/dev/null 2>&1; }
  if [ -n "${VIBE_LEARNING_SOURCE:-}" ]; then
    mkdir -p "$DIR"
    rsync -a --delete --exclude .git --exclude local "$VIBE_LEARNING_SOURCE/" "$DIR/"
    echo "  从 $VIBE_LEARNING_SOURCE 复制好了"
  elif [ -d "$DIR/.git" ] && can_git; then
    git -C "$DIR" pull --ff-only --quiet || fail "$DIR 里的文件改过，没法自动更新。用 git 自己合并一下，或者删掉这个文件夹再装。"
    echo "  更新好了"
  elif [ ! -e "$DIR" ] && can_git; then
    git clone --quiet --depth 1 -b "$BRANCH" "https://github.com/$REPO.git" "$DIR" || fail "下载失败，看看网络（上 GitHub 要开代理的话，先打开代理）。"
    echo "  下载好了"
  else
    # 没有 git（新 Mac 上常见）：下载压缩包
    TMP="$(mktemp -d)"
    trap 'rm -rf "$TMP"' EXIT
    curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP" \
      || fail "下载失败，看看网络（上 GitHub 要开代理的话，先打开代理）。"
    SRC="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
    [ -f "$SRC/serve.mjs" ] || fail "下载下来的东西不对。"
    mkdir -p "$DIR"
    rsync -a --delete --exclude .git --exclude local "$SRC/" "$DIR/"
    echo "  下载好了"
  fi

  # 若检测到 Antigravity（或显式指定 VIBE_LEARNING_AGY_SKILL_DIR），同步建软链让 /vibe-learning 在 Antigravity 里也能用
  AGY_SKILL_DIR="${VIBE_LEARNING_AGY_SKILL_DIR:-}"
  if [ -z "$AGY_SKILL_DIR" ] && [ -n "$AGY" ] && [ -z "${VIBE_LEARNING_DIR:-}" ]; then
    AGY_SKILL_DIR="$HOME/.gemini/config/skills"
  fi
  if [ -n "$AGY_SKILL_DIR" ]; then
    mkdir -p "$AGY_SKILL_DIR"
    AGY_LINK="$AGY_SKILL_DIR/vibe-learning"
    if [ -L "$AGY_LINK" ]; then rm -f "$AGY_LINK"; fi
    if [ ! -e "$AGY_LINK" ]; then
      ln -s "$DIR" "$AGY_LINK"
      echo "  已链接 Antigravity skill：$AGY_LINK"
    fi
  fi

  # ---------- 3. Node ----------
  step "检查 Node"
  node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 18 ]; }
  NODE=""
  # VIBE_LEARNING_NODE_DOWNLOAD=1：测试用，不管有没有 Node 都下载一份
  if [ -z "${VIBE_LEARNING_NODE_DOWNLOAD:-}" ]; then
    for n in "$DATA/_node/bin/node" "$(command -v node 2>/dev/null || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
      if [ -z "$NODE" ] && [ -n "$n" ] && node_ok "$n"; then NODE="$n"; fi
    done
  fi
  if [ -z "$NODE" ]; then
    case "$(uname -m)" in arm64) ARCH=arm64 ;; x86_64) ARCH=x64 ;; *) fail "不认识这台 Mac 的芯片：$(uname -m)" ;; esac
    TMPN="$(mktemp -d)"
    got=""
    # 官方源连不上时，换国内的镜像（内容一样，下面会对校验码）
    for base in "https://nodejs.org/dist/latest-v$NODE_MAJOR.x" "https://npmmirror.com/mirrors/node/latest-v$NODE_MAJOR.x"; do
      echo "  没有合适的 Node，从 $(echo "$base" | cut -d/ -f3) 下载一份（只给 Vibe Learning 用）"
      sums="$(curl -fsSL --retry 3 --retry-delay 2 --retry-all-errors --max-time 60 "$base/SHASUMS256.txt")" || continue
      file="$(printf '%s\n' "$sums" | awk -v a="darwin-$ARCH.tar.gz" '$2 ~ a"$" {print $2; exit}')"
      want="$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1; exit}')"
      [ -n "$file" ] && [ -n "$want" ] || continue
      curl -fsSL --retry 3 --retry-delay 2 --retry-all-errors --max-time 900 -o "$TMPN/$file" "$base/$file" || continue
      [ "$(shasum -a 256 "$TMPN/$file" | awk '{print $1}')" = "$want" ] || { echo "  校验码对不上，换一个源"; continue; }
      got="$TMPN/$file"; break
    done
    [ -n "$got" ] || fail "Node 下载失败，看看网络。也可以自己从 https://nodejs.org 装好 Node，再运行一次。"
    rm -rf "$DATA/_node"; mkdir -p "$DATA/_node"
    tar -xzf "$got" -C "$DATA/_node" --strip-components 1
    rm -rf "$TMPN"
    NODE="$DATA/_node/bin/node"
    node_ok "$NODE" || fail "Node 装上了却运行不了：$NODE"
  fi
  echo "  用这个：${NODE}（$("$NODE" -v)）"

  # ---------- 4. 图标、快捷方式、打开 ----------
  step "做图标，打开首页"
  "$NODE" "$DIR/setup.mjs"
}

main "$@"
