#!/bin/sh
# Compile, signe et publie une version que les téléphones installeront. Usage : tools/release.sh "Ce qui change"
set -eu
cd "$(dirname "$0")/.."
[ -f keystore.properties ] || { echo "keystore.properties manquant : l'APK ne serait pas signé."; exit 1; }
[ -n "${1:-}" ] || { echo 'Usage : tools/release.sh "Ce qui change"'; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Modifications non enregistrées dans Git."; exit 1; }
git fetch -q origin main && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "Poussez d'abord sur main."; exit 1; }
name=$(sed -n "s/.*versionName '\(.*\)'.*/\1/p" app/build.gradle)
${GRADLE:-./gradlew} testReleaseUnitTest assembleRelease
out=build/release; mkdir -p "$out"; cp app/build/outputs/apk/release/app-release.apk "$out/voie-libre.apk"
printf '%s\n' "$1" > "$out/notes.md"; tools/version-json.sh "$out/voie-libre.apk" "$out/notes.md" > "$out/version.json"
gh release create "v$name" "$out/voie-libre.apk" "$out/version.json" --target "$(git rev-parse HEAD)" --title "Voie Libre $name" --notes "$1"
