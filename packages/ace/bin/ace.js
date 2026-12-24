#!/usr/bin/env node

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// `@daisy/ace-axe-runner-electron` does not export its `bin` subpath, so the
// package is located through its (exported) `package.json`; importing the bin
// module runs it, which in turn spawns the Electron application.
const require = createRequire(import.meta.url);
const packageJsonPath = require.resolve('@daisy/ace-axe-runner-electron/package.json');
const binPath = path.join(path.dirname(packageJsonPath), 'bin', 'ace.js');

await import(pathToFileURL(binPath).href);
