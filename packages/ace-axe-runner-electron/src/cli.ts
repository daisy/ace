import { EventEmitter } from 'node:events';

import { app, protocol } from 'electron';

import { run } from '@daisy/ace-cli-shared';

import type { AceEventEmitter } from './ipc.js';
import { createAxeRunner } from './index.js';
import { prepareLaunch } from './init.js';

// REMEMBER to keep package.json patchElectronJestRunner* tasks up to date!

const LOG_DEBUG = false;
const ACE_LOG_PREFIX = '[ACE-AXE]';

/** The number of browser windows of the pool (same as the Puppeteer runner). */
const CONCURRENT_INSTANCES = 4;

/** The custom (stream) protocol used to serve the unpacked EPUB. */
const ACE_ELECTRON_HTTP_PROTOCOL = 'acehttps';

/**
 * The IPC emitter of this process: `send` is an alias for `emit`, so that the
 * CLI and the Electron main process can talk to each other in a single process.
 */
class ElectronMockMainRendererEmitter extends EventEmitter implements AceEventEmitter {
  readonly ace_notElectronIpcMainRenderer = true;

  send(channel: string, payload?: unknown): void {
    this.emit(channel, payload);
  }
}

const eventEmmitter = new ElectronMockMainRendererEmitter();

const axeRunner = createAxeRunner(eventEmmitter, CONCURRENT_INSTANCES);
prepareLaunch(eventEmmitter, CONCURRENT_INSTANCES);

// The scheme must be registered before the `ready` event of the application.
protocol.registerSchemesAsPrivileged([
  {
    privileges: {
      allowServiceWorkers: false,
      bypassCSP: false,
      corsEnabled: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      standard: true, // Default false
      codeCache: false, // Default false (only works with standard=true)
    },
    scheme: ACE_ELECTRON_HTTP_PROTOCOL,
  },
]);

/** The base name of the log file, which differs when running the test suite. */
function getLogFileName(): string {
  return typeof process.env.JEST_TESTS === 'undefined'
    ? 'ace-cli-electron.log'
    : 'ace-tests-cli-electron.log';
}

/** Runs the Ace CLI in the Electron main process. */
async function startAce(): Promise<void> {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner run...`);
  await run(
    axeRunner,
    (code?: number): void => {
      app.exit(code);
    },
    getLogFileName(),
  );
}

app.on('ready', () => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner CLI app ready.`);

  void startAce();
});

app.on('activate', () => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner app activate.`);
});

app.on('window-all-closed', () => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner app window-all-closed.`);
});

app.on('before-quit', () => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner app before-quit.`);
});

app.on('quit', () => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner app quit.`);
});
