import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronPath = require('electron') as string;
const workerBootstrap = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'vitest-electron-worker.mjs',
);

const SIGKILL_TIMEOUT = 500;

function streamFlushed(stream: {
  readableEnded: boolean;
  destroyed: boolean;
  once: (event: string, listener: () => void) => void;
}): Promise<void> {
  if (stream.readableEnded || stream.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    stream.once('end', resolve);
    stream.once('close', resolve);
  });
}

class ElectronPoolWorker {
  readonly name = 'electron';
  readonly cacheFs = true;
  readonly stdout;
  readonly stderr;
  readonly env;
  readonly distPath: string;
  private child: ChildProcess | undefined;
  private errorEmitter = new EventEmitter();

  constructor(options: any) {
    this.env = options.env;
    this.distPath = options.distPath;
    this.stdout = options.project.vitest.logger.outputStream;
    this.stderr = options.project.vitest.logger.errorStream;
  }

  on(event: string, callback: (...args: any[]) => void): void {
    if (event === 'error') this.errorEmitter.on('error', callback);
    else this.child?.on(event, callback);
  }

  off(event: string, callback: (...args: any[]) => void): void {
    if (event === 'error') this.errorEmitter.off('error', callback);
    else this.child?.off(event, callback);
  }

  send(message: unknown): void {
    this.child?.send(message as any);
  }

  async start(): Promise<void> {
    if (this.child) return;

    const child = spawn(electronPath, [workerBootstrap], {
      env: {
        ...this.env,
        ELECTRON_RUN_AS_NODE: undefined,
        VITEST_ELECTRON_WORKER_ENTRY: path.join(this.distPath, 'workers/forks.js'),
      },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      serialization: 'advanced',
    });
    this.child = child;

    child.on('error', (error) => this.errorEmitter.emit('error', error));

    if (child.stdout) {
      this.stdout.setMaxListeners(1 + this.stdout.getMaxListeners());
      child.stdout.pipe(this.stdout, { end: false });
    }
    if (child.stderr) {
      this.stderr.setMaxListeners(1 + this.stderr.getMaxListeners());
      child.stderr.pipe(this.stderr, { end: false });
    }

    await new Promise<void>((resolve, reject) => {
      const onMessage = (message: any): void => {
        if (message?.__vitest_electron_ready__) {
          child.off('message', onMessage);
          child.off('exit', onExit);
          child.off('error', onError);
          resolve();
        }
      };
      const onExit = (code: number | null, signal: string | null): void => {
        reject(new Error(`Electron worker exited before ready (code=${code}, signal=${signal})`));
      };
      const onError = (error: Error): void => reject(error);
      child.on('message', onMessage);
      child.once('exit', onExit);
      child.once('error', onError);
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = undefined;

    const waitForExit = new Promise<void>((resolve) => {
      if (child.exitCode != null || child.signalCode != null) resolve();
      else child.once('exit', () => resolve());
    });

    const sigkillTimeout = setTimeout(() => child.kill('SIGKILL'), SIGKILL_TIMEOUT);
    child.kill();
    await waitForExit;
    clearTimeout(sigkillTimeout);

    if (child.stdout) {
      await streamFlushed(child.stdout as any);
      child.stdout.unpipe(this.stdout);
      this.stdout.setMaxListeners(this.stdout.getMaxListeners() - 1);
    }
    if (child.stderr) {
      await streamFlushed(child.stderr as any);
      child.stderr.unpipe(this.stderr);
      this.stderr.setMaxListeners(this.stderr.getMaxListeners() - 1);
    }
  }

  deserialize(data: unknown): unknown {
    return data;
  }
}

export default {
  name: 'electron',
  createPoolWorker(options: any) {
    return new ElectronPoolWorker(options);
  },
};
