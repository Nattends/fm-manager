#!/usr/bin/env bash
# Benchmark des performances de l'application FM27 Manager
# Usage: ./scripts/benchmark.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

echo "=== FM27 Manager - Benchmark des performances ==="
echo ""

# 1. Temps de compilation TypeScript
echo "--- 1. Compilation TypeScript (tsc -b) ---"
cd "$PROJECT_ROOT"
start=$(date +%s%N)
npx tsc -b 2>&1 || true
end=$(date +%s%N)
elapsed=$(( (end - start) / 1000000 ))
echo "Temps: ${elapsed}ms"
echo ""

# 2. Temps des tests
echo "--- 2. Tests Vitest ---"
start=$(date +%s%N)
npx vitest run 2>&1 | tail -5 || true
end=$(date +%s%N)
elapsed=$(( (end - start) / 1000000 ))
echo "Temps total: ${elapsed}ms"
echo ""

# 3. Temps de lint
echo "--- 3. Lint (oxlint) ---"
start=$(date +%s%N)
npx oxlint 2>&1 | tail -3 || true
end=$(date +%s%N)
elapsed=$(( (end - start) / 1000000 ))
echo "Temps: ${elapsed}ms"
echo ""

# 4. Compilation Rust (cargo check)
echo "--- 4. Vérification Rust (cargo check) ---"
cd "$PROJECT_ROOT/src-tauri"
start=$(date +%s%N)
cargo check --release 2>&1 | tail -5 || true
end=$(date +%s%N)
elapsed=$(( (end - start) / 1000000 ))
echo "Temps: ${elapsed}ms"
echo ""

# 5. Taille du bundle (si dist existe)
echo "--- 5. Taille du bundle frontend ---"
if [ -d "$PROJECT_ROOT/dist" ]; then
  du -sh "$PROJECT_ROOT/dist" 2>/dev/null || echo "dist/ non trouvé"
  find "$PROJECT_ROOT/dist" -name "*.js" -exec ls -la {} \; 2>/dev/null | head -5 || true
else
  echo "dist/ non trouvé - lancer 'npm run build' d'abord"
fi
echo ""

# 6. Nombre de fichiers et lignes de code
echo "--- 6. Métriques du code ---"
echo "Fichiers TS/TSX (hors tests, hors node_modules):"
find "$PROJECT_ROOT/src" -name "*.ts" -o -name "*.tsx" | grep -v test | grep -v node_modules | wc -l
echo "Lignes TS/TSX (hors tests):"
find "$PROJECT_ROOT/src" -name "*.ts" -o -name "*.tsx" | grep -v test | grep -v node_modules | xargs wc -l 2>/dev/null | tail -1
echo "Fichiers Rust:"
find "$PROJECT_ROOT/src-tauri/src" -name "*.rs" | wc -l
echo "Lignes Rust:"
find "$PROJECT_ROOT/src-tauri/src" -name "*.rs" | xargs wc -l 2>/dev/null | tail -1
echo ""

echo "=== Fin du benchmark ==="
