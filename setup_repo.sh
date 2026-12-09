#!/usr/bin/env bash
# One-time setup: make this folder a git repo and add the UI kit as a submodule.
set -euo pipefail
cd "$(dirname "$0")"
[ -d .git ] || git init
if [ ! -e libs/tkinter-ui-kit/.git ]; then
  git submodule add https://github.com/CyrilGendarme/tk-ui-kit-popuri.git libs/tkinter-ui-kit
fi
git submodule update --init
echo "Done. Next: python -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt"
