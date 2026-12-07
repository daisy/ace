#!/usr/bin/env node
import fs from "node:fs";
import { minifySync } from "oxc-minify";

const pattern = "packages/*/gen-js/**/*.js";

for (const file of fs.globSync(pattern)) {
  let code = fs.readFileSync(file, "utf8");

  code = code.replace(/\/package(["|'])\)/, "/package.json$1)");
  code = code.replace(/\/package(["|']);/, "/package.json$1 with { type: 'json' };");
  code = code.replace(/\/defaults(["|'])\)/, "/defaults.json$1)");
  code = code.replace(/\/defaults(["|']);/, "/defaults.json$1 with { type: 'json' };");
  code = code.replace(/\/constants(["|'])\)/, "/constants.json$1)");
  code = code.replace(/\/constants(["|']);/, "/constants.json$1 with { type: 'json' };");

  const result = minifySync(file, code, {
    compress: false,
    mangle: false,
    codegen: {
      removeWhitespace: false,
      legalComments: "none",
    },
  });

  if (result.errors.length) {
    console.error(`Errors in ${file}:`, result.errors);
    process.exitCode = 1;
    continue;
  }

  fs.writeFileSync(file, result.code, "utf8");
}
