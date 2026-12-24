#!/usr/bin/env bash

#set -euo pipefail

for pkg in ./packages/*/; do

  echo "$pkg";

  [ -d "$pkg" ] || continue
  [ -d "${pkg}out" ] || continue

  dest="${pkg}gen-js"
  echo "$dest";

  rm -rf "$dest"
  cp -R "${pkg}out" "$dest"

  find "$dest" -type f ! -name '*.js' -delete
  find "$dest" -type d -empty -delete

  rm -rf ./packages/ace-report/gen-js/src/report-template-assets || true
  rm -rf ./packages/ace-core/gen-js/src/scripts || true

  ls -al -R "$dest"
done

npm run fmt
npm run lint
