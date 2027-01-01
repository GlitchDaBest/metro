#!/bin/sh
# Décrit un APK pour l'API de mise à jour. Usage : tools/version-json.sh fichier.apk notes.md > version.json
set -eu
gradle="$(dirname "$0")/../app/build.gradle"
jq -n --arg version "$(sed -n "s/.*versionName '\(.*\)'.*/\1/p" "$gradle")" --argjson code "$(sed -n 's/.*versionCode \([0-9]*\).*/\1/p' "$gradle")" \
  --rawfile notes "$2" --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson size "$(wc -c < "$1")" --arg sha256 "$(sha256sum "$1" | cut -d' ' -f1)" \
  '{version: $version, code: $code, notes: ($notes | gsub("^\\s+|\\s+$"; "")), date: $date, size: $size, sha256: $sha256}'
