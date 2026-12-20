#!/usr/bin/env bash
# Lance les tests de parité TS/Rust avec vérification des prérequis.
# Usage: ./scripts/check-parity.sh [chemin-scouting.bin] [dossier-dumps]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

SCOUT_BIN="${1:-${FM_SCOUT:-}}"
RATING_DIR="${2:-${FM_RATING_DIR:-}}"

error() {
  echo "Erreur: $1" >&2
  exit 1
}

info() {
  echo "→ $1"
}

# Vérification des prérequis
if [ -z "$SCOUT_BIN" ]; then
  error "Chemin vers scouting.bin manquant.
Usage: $0 <chemin-scouting.bin> <dossier-dumps>
Ou définissez FM_SCOUT et FM_RATING_DIR."
fi

if [ ! -f "$SCOUT_BIN" ]; then
  error "Fichier introuvable: $SCOUT_BIN"
fi

if [ -z "$RATING_DIR" ]; then
  error "Dossier des dumps TS manquant.
Les dumps sont générés par le front (voir CLAUDE.md section Architecture)."
fi

if [ ! -d "$RATING_DIR" ]; then
  error "Dossier introuvable: $RATING_DIR"
fi

info "Base scouting: $SCOUT_BIN"
info "Dumps TS: $RATING_DIR"

# Vérifie que les fichiers de dumps attendus existent
REQUIRED_FILES=(
  "best.json"
  "best.bin"
  "parts.json"
  "parts.bin"
)

MISSING=()
for f in "${REQUIRED_FILES[@]}"; do
  if [ ! -f "$RATING_DIR/$f" ]; then
    MISSING+=("$f")
  fi
done

if [ ${#MISSING[@]} -gt 0 ]; then
  echo ""
  echo "Fichiers de dumps manquants dans $RATING_DIR:"
  for f in "${MISSING[@]}"; do
    echo "  - $f"
  done
  echo ""
  echo "Générez-les d'abord depuis le front TypeScript."
  echo "Voir CLAUDE.md pour le procédure exacte."
  exit 1
fi

# Lance les tests Rust
info "Lancement des tests de parité Rust..."
cd "$PROJECT_ROOT/src-tauri"

FM_SCOUT="$SCOUT_BIN" \
FM_RATING_DIR="$RATING_DIR" \
  cargo test --release -- --ignored matches_typescript --nocapture

info "Tests de parité terminés."
