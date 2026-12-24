import type { AxeRunner, DocumentCheckResult } from '@daisy/ace-core';

import {
  CLOSE_REQUEST_CHANNEL,
  CLOSE_RESPONSE_CHANNEL,
  LAUNCH_REQUEST_CHANNEL,
  LAUNCH_RESPONSE_CHANNEL,
  RUN_REQUEST_CHANNEL,
  RUN_RESPONSE_CHANNEL,
  isOkPayload,
  readIpcMessage,
} from './ipc.js';
import type {
  AceEventEmitter,
  ErrorPayload,
  RunRequestPayload,
  RunResponsePayload,
} from './ipc.js';

const LOG_DEBUG = false;
const ACE_LOG_PREFIX = '[ACE-AXE]';

/** Timeout, in milliseconds, set by the caller (overrides the env default). */
let cliOption_MILLISECONDS_TIMEOUT_EXTENSION: number | undefined;

/**
 * Creates the Electron-based {@link AxeRunner}.
 *
 * The returned runner does not load any content document itself: it sends
 * messages to the Electron main process, which owns the browser windows (see
 * `init.ts`).
 *
 * @param eventEmmitter - The emitter used to exchange messages with the
 *   Electron main process.
 * @param concurrency - The maximum number of content documents to check
 *   concurrently, i.e. the number of browser windows of the pool.
 */
export function createAxeRunner(eventEmmitter: AceEventEmitter, concurrency: number): AxeRunner {
  return {
    electron: true,
    concurrency,
    setTimeout(milliseconds: number): void {
      cliOption_MILLISECONDS_TIMEOUT_EXTENSION = Number.parseInt(String(milliseconds), 10);
    },
    launch(): Promise<void> {
      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner will launch ...`);

      return new Promise<void>((resolve, reject) => {
        const callback = (eventOrPayload: unknown, payloadFromMain?: unknown): void => {
          const { payload } = readIpcMessage(eventEmmitter, eventOrPayload, payloadFromMain);

          if (eventEmmitter.ace_notElectronIpcMainRenderer) {
            eventEmmitter.removeListener(LAUNCH_RESPONSE_CHANNEL, callback);
          }

          if (isOkPayload(payload)) {
            if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner did launch OK.`);
            resolve();
          } else {
            const { err } = payload as ErrorPayload;
            if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner did launch FAIL.`);
            console.log(err);
            reject(err);
          }
        };
        if (eventEmmitter.ace_notElectronIpcMainRenderer) {
          eventEmmitter.on(LAUNCH_RESPONSE_CHANNEL, callback);
        } else {
          eventEmmitter.once(LAUNCH_RESPONSE_CHANNEL, callback);
        }

        if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner about to launch ...`);
        eventEmmitter.send(LAUNCH_REQUEST_CHANNEL, {});
      });
    },
    close(): Promise<void> {
      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner will close ...`);

      return new Promise<void>((resolve, reject) => {
        const callback = (eventOrPayload: unknown, payloadFromMain?: unknown): void => {
          const { payload } = readIpcMessage(eventEmmitter, eventOrPayload, payloadFromMain);

          if (eventEmmitter.ace_notElectronIpcMainRenderer) {
            eventEmmitter.removeListener(CLOSE_RESPONSE_CHANNEL, callback);
          }

          if (isOkPayload(payload)) {
            if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner did close OK.`);
            resolve();
          } else {
            const { err } = payload as ErrorPayload;
            if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner did close FAIL.`);
            console.log(err);
            reject(err);
          }
        };
        if (eventEmmitter.ace_notElectronIpcMainRenderer) {
          eventEmmitter.on(CLOSE_RESPONSE_CHANNEL, callback);
        } else {
          eventEmmitter.once(CLOSE_RESPONSE_CHANNEL, callback);
        }

        if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner about to close ...`);
        eventEmmitter.send(CLOSE_REQUEST_CHANNEL, {});
      });
    },
    run(
      url: string,
      scripts: readonly string[],
      scriptContents: readonly string[],
      basedir: string | undefined,
    ): Promise<DocumentCheckResult> {
      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner will run ... ${url}`);

      return new Promise<DocumentCheckResult>((resolve, reject) => {
        const callback = (eventOrPayload: unknown, payloadFromMain?: unknown): void => {
          const { payload } = readIpcMessage(eventEmmitter, eventOrPayload, payloadFromMain);
          const response = payload as RunResponsePayload;

          if (response.url !== url) {
            if (LOG_DEBUG) {
              console.log(
                `${ACE_LOG_PREFIX} axeRunner received AXE_RUNNER_RUN_ but filter out: ${url} ${response.url}`,
              );
            }
            return;
          }

          eventEmmitter.removeListener(RUN_RESPONSE_CHANNEL, callback);

          if (isOkPayload<DocumentCheckResult>(response)) {
            if (LOG_DEBUG) {
              console.log(`${ACE_LOG_PREFIX} axeRunner did run OK. ${url} ${response.url}`);
            }
            resolve(response.ok);
          } else {
            const { err } = response as ErrorPayload;
            if (LOG_DEBUG) {
              console.log(`${ACE_LOG_PREFIX} axeRunner did run FAIL. ${url} ${response.url}`);
            }
            console.log(err);
            reject(err);
          }
        };
        eventEmmitter.on(RUN_RESPONSE_CHANNEL, callback);

        if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner about to run ... ${url}`);
        const request: RunRequestPayload = {
          url,
          scripts,
          scriptContents,
          basedir,
          cliOption_MILLISECONDS_TIMEOUT_EXTENSION,
        };
        eventEmmitter.send(RUN_REQUEST_CHANNEL, request);
      });
    },
  };
}
