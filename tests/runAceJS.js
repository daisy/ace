'use strict';

const path = require('path');

// The bundled Jest runtime of the Electron runner does not support requiring
// ES modules, so load them through Node's native require instead.
const nativeRequire = process.getBuiltinModule('node:module').createRequire(__filename);

const ace = nativeRequire('@daisy/ace-core').default;
const logger = nativeRequire('@daisy/ace-logger');

let axeRunnerPuppeteer = undefined;
let axeRunnerElectron = undefined;
if (process.env.AXE_ELECTRON_RUNNER) {
  // Removes the deprecation warning message in the console
  // https://github.com/electron/electron/issues/18397
  // require('electron').app.allowRendererProcessReuse = true;
  // done in patching ./node_modules/@jest-runner/electron/build/electron_process_injected_code.js
  // https://www.electronjs.org/releases/stable#breaking-changes-1400

  const EventEmitter = require('events');
  class ElectronMockMainRendererEmitter extends EventEmitter {}
  const eventEmmitter = new ElectronMockMainRendererEmitter();
  eventEmmitter.send = (...args) => eventEmmitter.emit(...args);
  eventEmmitter.ace_notElectronIpcMainRenderer = true;

  const CONCURRENT_INSTANCES = 4; // same as the Puppeteer Axe runner

  const axeRunnerElectronFactory = nativeRequire('@daisy/ace-axe-runner-electron');
  axeRunnerElectron = axeRunnerElectronFactory.createAxeRunner(eventEmmitter, CONCURRENT_INSTANCES);

  const electronPackageRoot = path.dirname(
    nativeRequire.resolve('@daisy/ace-axe-runner-electron/package.json'),
  );
  const prepareLaunch = nativeRequire(
    path.join(electronPackageRoot, 'out/src/init.js'),
  ).prepareLaunch;
  prepareLaunch(eventEmmitter, CONCURRENT_INSTANCES);
} else {
  axeRunnerPuppeteer = nativeRequire('@daisy/ace-axe-runner-puppeteer').default;
}

function runAce(
  epub,
  { cwd = process.cwd(), outdir, tmpdir, verbose = false, silent = true, lang = 'en' } = {},
) {
  logger.initLogger({ verbose, silent, fileName: 'ace-tests.log', maxMinutes: 1 });

  return ace(
    epub,
    {
      cwd,
      outdir,
      tmpdir,
      verbose,
      silent,
      lang,
    },
    process.env.AXE_ELECTRON_RUNNER ? axeRunnerElectron : axeRunnerPuppeteer,
  );
}

module.exports = runAce;
