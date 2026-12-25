// Runs the Vitest worker inside the Electron main process so that the test
// files can import Electron's `app`, `BrowserWindow`, `session`, etc.
import { app, protocol } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-vitest-electron-'));
app.setPath('userData', userData);
process.on('exit', () => {
  fs.rmSync(userData, { recursive: true, force: true });
});

protocol.registerSchemesAsPrivileged([
  {
    privileges: {
      allowServiceWorkers: false,
      bypassCSP: false,
      corsEnabled: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      standard: true,
      codeCache: false,
    },
    scheme: 'acehttps',
  },
]);

// Do not quit Electron when the runner closes its browser windows.
app.on('window-all-closed', () => {});

void app
  .whenReady()
  .then(async () => {
    const entry = process.env.VITEST_ELECTRON_WORKER_ENTRY;
    if (!entry) {
      throw new Error('VITEST_ELECTRON_WORKER_ENTRY is not set');
    }

    await import(pathToFileURL(entry).href);

    // The Vitest worker protocol listener is now registered, tell the pool that
    // it can send the `start` request.
    process.send?.({ __vitest_electron_ready__: true });
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
