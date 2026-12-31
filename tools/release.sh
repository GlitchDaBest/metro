#!/bin/sh
# Compile, signe et publie une version que les téléphones installeront. Usage : tools/release.sh "Ce qui change"
set -eu
cd "$(dirname "$0")/.."
[ -f keystore.properties ] || { echo "keystore.properties manquant : l'APK ne serait pas signé."; exit 1; }
[ -n "${1:-}" ] || { echo 'Usage : tools/release.sh "Ce qui change"'; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Modifications non enregistrées dans Git."; exit 1; }
git fetch -q origin main && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "Poussez d'abord sur main."; exit 1; }
code=$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' app/build.gradle)
name=$(sed -n "s/.*versionName '\(.*\)'.*/\1/p" app/build.gradle)
${GRADLE:-./gradlew} testReleaseUnitTest assembleRelease
out=build/release; mkdir -p "$out"; cp app/build/outputs/apk/release/app-release.apk "$out/voie-libre.apk"
CODE=$code NAME=$name NOTES=$1 node -e '
const fs = require("fs"); const sha256 = require("crypto").createHash("sha256").update(fs.readFileSync(process.argv[1] + "/voie-libre.apk")).digest("hex");
fs.writeFileSync(process.argv[1] + "/version.json", JSON.stringify({ versionCode: +process.env.CODE, versionName: process.env.NAME, sha256, notes: process.env.NOTES }));' "$out"
gh release create "v$name" "$out/voie-libre.apk" "$out/version.json" --target "$(git rev-parse HEAD)" --title "Voie Libre $name" --notes "$1"
