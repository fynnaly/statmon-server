#!/usr/bin/env bash
# Download binary Rust ARM64 terbaru hasil build GitHub Actions ke ./bin/statmon-rust
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${PROJECT_DIR}/bin"
OUT_BIN="${OUT_DIR}/statmon-rust"
REPO="${GITHUB_REPO:-fynnaly/statmon-server}"
TAG="${RUST_RELEASE_TAG:-rust-latest}"
ASSET="statmon-rust-aarch64-linux-musl"

mkdir -p "$OUT_DIR"

echo "Mengunduh ${ASSET} dari release ${TAG} (${REPO})..."
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh release download "$TAG" -R "$REPO" -p "$ASSET" -p "SHA256SUMS.txt" -D "$OUT_DIR" --clobber
else
  curl -fL -o "${OUT_DIR}/${ASSET}" "https://github.com/${REPO}/releases/download/${TAG}/${ASSET}"
  curl -fL -o "${OUT_DIR}/SHA256SUMS.txt" "https://github.com/${REPO}/releases/download/${TAG}/SHA256SUMS.txt"
fi

(cd "$OUT_DIR" && sha256sum -c SHA256SUMS.txt)
mv -f "${OUT_DIR}/${ASSET}" "$OUT_BIN"
chmod 755 "$OUT_BIN"

echo "Selesai: ${OUT_BIN}"
ls -lh "$OUT_BIN"
