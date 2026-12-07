#!/usr/bin/env bash

for pkg in ./packages/*/; do

  echo "$pkg";

  jq '.type = "module"' "${pkg}package.json" > tmp.json && mv tmp.json "${pkg}package.json"

  [ -d "$pkg" ] || continue
  [ -d "${pkg}lib" ] || continue
  [ -d "${pkg}gen-js" ] || continue

  rm -rf "${pkg}lib_"
  #mkdir -p "${pkg}lib_"
  cp -R "${pkg}lib" "${pkg}lib_"

  rsync -av --ignore-times --prune-empty-dirs --include="*/" --include="*.js" --exclude="*" "${pkg}gen-js/" "${pkg}lib/"
done
