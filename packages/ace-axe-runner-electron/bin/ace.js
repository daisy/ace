#!/usr/bin/env node

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import electron from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// --no-sandbox
// --in-process-gpu
// --disable-software-rasterizer
// --disable-gpu see app.commandLine.appendSwitch("disable-gpu") in cli.js
const args = [path.resolve(__dirname, '../out/src/cli.js'), ...process.argv.slice(2)];
const child = spawn(electron, args, { stdio: 'inherit', windowsHide: false });

child.on('close', (code, signal) => {
  if (code === null || code === undefined) {
    console.error(electron, 'exited with signal', signal);
    process.exit(1);
    return;
  }
  process.exit(code);
});

const handleTerminationSignal = (signal) => {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
};

handleTerminationSignal('SIGINT');
handleTerminationSignal('SIGTERM');
