#!/usr/bin/env bash
# Local mirror of CI checks. Run before every commit.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== typecheck =="
npx tsc --noEmit

echo "== lint =="
npx eslint .

echo "== edge function typecheck =="
if command -v deno >/dev/null 2>&1; then
  deno check supabase/functions/paypal-api/index.ts
else
  echo "deno not installed, skipping edge function check"
fi

echo "== shellcheck =="
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck scripts/*.sh
else
  echo "shellcheck not installed, skipping"
fi

echo "== git diff --check =="
git diff --check
git diff --cached --check

echo "All checks passed."
