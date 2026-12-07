#!/usr/bin/env bash

for pkg in ./packages/*/; do

  echo "$pkg";

  jq 'del(.type)' "${pkg}package.json" > tmp.json && mv tmp.json "${pkg}package.json"

  [ -d "$pkg" ] || continue
  [ -d "${pkg}lib" ] || continue
  [ -d "${pkg}lib_" ] || continue

  rm -rf "${pkg}lib"
  mv "${pkg}lib_" "${pkg}lib"
done
