#!/usr/bin/env bash
# Batería de evaluación local Casa Torino (web). Sin mutar prod salvo probe RLS si hay .env.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$ROOT/.." && pwd)"
cd "$ROOT/scripts"

echo "=== Evaluación web (Node) ==="
for f in test-*.js; do
  echo "-- $f"
  node "./$f"
done

echo "=== Tema claro web pública ==="
bash "$ROOT/scripts/assert-light-theme.sh"

if [[ -d "$REPO/reservas/node_modules" ]] || command -v npm >/dev/null 2>&1; then
  echo "=== Reservas (lint + build) ==="
  (cd "$REPO/reservas" && (test -d node_modules || npm ci) && npm run lint && npm run build)
fi

if [[ -d "$REPO/erp/node_modules" ]]; then
  echo "=== ERP (lint + build) ==="
  (cd "$REPO/erp" && npm run lint && npm run build)
fi

echo ""
echo "EVALUACIÓN COMPLETA: OK"