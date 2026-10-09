#!/usr/bin/env bash
set -euo pipefail

# Pin the same Community scanner used for local qualification. Verify the
# release binary before adding it to the ephemeral runner's executable path.
case "$(uname -s):$(uname -m)" in
  Darwin:arm64)
    asset=trestle-community-1.3.0-macos-apple-silicon
    expected=2b84d149136d288526a666ad15fd9bdfe0f5bbedeaa21bb383adc00a60f7e8e7 ;;
  Darwin:x86_64)
    asset=trestle-community-1.3.0-macos-intel
    expected=0abe70c4d5d58161fd2d4fde620fc7dcebc09437599786280da1a284fe37916b ;;
  Linux:aarch64|Linux:arm64)
    asset=trestle-community-1.3.0-linux-arm64
    expected=fa53205bc92d195f2787633a65d60230cfb0107dcaf41e46a09033b95330db20 ;;
  Linux:x86_64)
    asset=trestle-community-1.3.0-linux-x86-64
    expected=87c0439ab920699247012aa2a291fa7a5be28861a98536957a694df2b8681ce1 ;;
  *) echo 'Unsupported Trestle runner platform' >&2; exit 1 ;;
esac
directory=$(mktemp -d "${RUNNER_TEMP:?}/trestle.XXXXXX")
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
  "https://github.com/toro-guapo/trestle/releases/download/v1.3.0/$asset" \
  --output "$directory/trestle"
node --input-type=module - "$directory/trestle" "$expected" <<'NODE'
import fs from "node:fs";
import crypto from "node:crypto";
const [file, expected] = process.argv.slice(2);
if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== expected) {
  throw new Error("Trestle release digest mismatch");
}
NODE
chmod 700 "$directory/trestle"
"$directory/trestle" --version
printf '%s\n' "$directory" >> "${GITHUB_PATH:?}"
