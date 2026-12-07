#!/usr/bin/env bash

#set -euo pipefail

yarn build

for pkg in ./packages/*/; do

  echo "$pkg";

  [ -d "$pkg" ] || continue
  [ -d "${pkg}lib" ] || continue

  dest="${pkg}gen-js"
  echo "$dest";

  rm -rf "$dest"
  cp -R "${pkg}lib" "$dest"

  find "$dest" -type f ! -name '*.js' -delete
  find "$dest" -type d -empty -delete

  ls -al -R "$dest"
done

rm -rf ./packages/ace-report/gen-js/report-template-assets || true
rm -rf ./packages/ace-core/gen-js/scripts || true

yarn fmt "packages/*/gen-js/**/*.js"
node scripts/strip-comments.mjs

yarn --ignore-scripts add -W -D codemod
for pkg in ./packages/*/; do

  echo "$pkg";

  [ -d "$pkg" ] || continue
  [ -d "${pkg}lib" ] || continue

  dest="${pkg}gen-js"
  echo "$dest";

  ls -al -R "$dest"

  # npx --yes -p typescript@5 -p cjstoesm cjstoesm "$dest/**/*.js"

  export DISABLE_ANALYTICS=1
  export DO_NOT_TRACK=1
  npm exec --no --offline -- codemod run commonjs-to-esm --target "$dest" --disable-analytics
done
npm exec --no --offline -- codemod cache info

yarn fmt "packages/*/gen-js/**/*.js"
#yarn lint
