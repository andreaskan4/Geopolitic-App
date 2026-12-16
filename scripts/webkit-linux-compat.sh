#!/usr/bin/env bash
# Makes Playwright's WebKit run on Linux distributions other than Ubuntu (tested on Arch) without root.
#
# Playwright ships WebKit built for Ubuntu 24.04. It needs ICU 74 and libxml2.so.2, which other
# distributions ship under newer sonames, plus libjxl 0.8 and libbacktrace. This script:
#   - downloads Ubuntu 24.04's libicu74 and libxml2 packages and checks their SHA-256,
#   - builds stub libjxl.so.0.8 / libbacktrace.so.0 (JPEG XL images won't decode; nothing else changes),
#   - links them into the WebKit bundle's own sys/lib folder, which its launcher already searches.
# Re-run it after `npx playwright install webkit` downloads a new WebKit build. Needs curl, bsdtar, gcc.
set -euo pipefail

CACHE="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
OUT="$CACHE/webkit-compat"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fetch() { # path sha256
  local file="$WORK/$(basename "$1")"
  curl -sfL "http://archive.ubuntu.com/ubuntu/$1" -o "$file"
  echo "$2  $file" | sha256sum -c --quiet -
  bsdtar -xOf "$file" 'data.tar*' | bsdtar -xf - -C "$WORK"
}

mkdir -p "$OUT"
if [[ ! -e "$OUT/libicuuc.so.74" ]]; then
  fetch pool/main/i/icu/libicu74_74.2-1ubuntu3.3_amd64.deb 8f7ffb2b03dbad52edd6244b80ea17a08c6ac72852a0755c799cfa0ad29548d0
  fetch pool/main/libx/libxml2/libxml2_2.9.14+dfsg-1.3ubuntu3.10_amd64.deb c5a065f85c1e6f605741e365e40cad71c3ceb0e85e2791400bd35b8896e12ad1
  cp -P "$WORK"/usr/lib/x86_64-linux-gnu/libicu{uc,i18n,data}.so.74* "$WORK"/usr/lib/x86_64-linux-gnu/libxml2.so.2* "$OUT/"
fi

cat > "$WORK/jxl.c" <<'EOF'
#include <stddef.h>
void *JxlDecoderCreate(const void *m) { return NULL; }
void JxlDecoderDestroy(void *d) {}
int JxlSignatureCheck(const unsigned char *b, size_t n) { return 1; }
int JxlDecoderGetBasicInfo(void *d, void *i) { return 1; }
int JxlDecoderGetColorAsICCProfile(void *d, const void *f, int t, unsigned char *o, size_t n) { return 1; }
int JxlDecoderGetFrameHeader(void *d, void *h) { return 1; }
int JxlDecoderGetICCProfileSize(void *d, const void *f, int t, size_t *n) { return 1; }
int JxlDecoderProcessInput(void *d) { return 1; }
size_t JxlDecoderReleaseInput(void *d) { return 0; }
void JxlDecoderRewind(void *d) {}
int JxlDecoderSetImageOutCallback(void *d, const void *f, void *cb, void *o) { return 1; }
int JxlDecoderSetInput(void *d, const unsigned char *b, size_t n) { return 1; }
void JxlDecoderSkipFrames(void *d, size_t n) {}
int JxlDecoderSubscribeEvents(void *d, int e) { return 1; }
EOF
echo 'JXL_0 { global: Jxl*; local: *; };' > "$WORK/jxl.map"
cat > "$WORK/bt.c" <<'EOF'
void *backtrace_create_state(const char *f, int t, void *e, void *d) { return 0; }
int backtrace_pcinfo(void *s, unsigned long pc, void *cb, void *e, void *d) { return 0; }
int backtrace_syminfo(void *s, unsigned long pc, void *cb, void *e, void *d) { return 0; }
EOF
gcc -shared -fPIC -O2 -Wl,-soname,libjxl.so.0.8 -Wl,--version-script="$WORK/jxl.map" "$WORK/jxl.c" -o "$OUT/libjxl.so.0.8"
gcc -shared -fPIC -O2 -Wl,-soname,libbacktrace.so.0 "$WORK/bt.c" -o "$OUT/libbacktrace.so.0"

shopt -s nullglob
linked=0
for bundle in "$CACHE"/webkit-*/minibrowser-{wpe,gtk}; do
  mkdir -p "$bundle/sys/lib"
  ln -sf "$OUT"/* "$bundle/sys/lib/"
  linked=$((linked + 1))
done
[[ $linked -gt 0 ]] || { echo "No WebKit found under $CACHE. Run: npx playwright install webkit" >&2; exit 1; }
echo "WebKit compatibility libraries linked into $linked bundle(s)."
