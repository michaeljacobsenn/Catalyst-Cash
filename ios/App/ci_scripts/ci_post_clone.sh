#!/bin/sh
set -eu

REPOSITORY_PATH="${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../../.." && pwd)}"
cd "$REPOSITORY_PATH"

: "${VITE_REVENUECAT_KEY:?Configure VITE_REVENUECAT_KEY in the Xcode Cloud workflow environment.}"
: "${VITE_LOGO_DEV_TOKEN:?Configure VITE_LOGO_DEV_TOKEN in the Xcode Cloud workflow environment.}"

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is required in the Xcode Cloud build environment." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  brew install node@22
  export PATH="$(brew --prefix node@22)/bin:$PATH"
fi

if ! command -v pod >/dev/null 2>&1; then
  brew install cocoapods
fi

npm ci --no-audit --no-fund
npm run sync

(
  cd ios/App
  LANG=en_US.UTF-8 pod install
)
