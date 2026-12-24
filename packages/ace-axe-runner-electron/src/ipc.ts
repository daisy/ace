import type { EventEmitter } from 'node:events';

import type { DocumentCheckResult } from '@daisy/ace-core';

/**
 * The channels used to communicate between the Ace CLI (the renderer side of
 * the mock IPC emitter, see `cli.ts`) and the Electron main process.
 */
export const LAUNCH_REQUEST_CHANNEL = 'AXE_RUNNER_LAUNCH';
export const LAUNCH_RESPONSE_CHANNEL = 'AXE_RUNNER_LAUNCH_';
export const CLOSE_REQUEST_CHANNEL = 'AXE_RUNNER_CLOSE';
export const CLOSE_RESPONSE_CHANNEL = 'AXE_RUNNER_CLOSE_';
export const RUN_REQUEST_CHANNEL = 'AXE_RUNNER_RUN';
export const RUN_RESPONSE_CHANNEL = 'AXE_RUNNER_RUN_';

/** Sends messages to the other side of the IPC channel. */
export interface AceIpcSender {
  send(channel: string, payload?: unknown): void;
}

/** The IPC event that carries the sender of a message. */
export interface AceIpcEvent {
  readonly sender: AceIpcSender;
}

/**
 * The emitter used to exchange messages with the Electron main process.
 *
 * In an Electron application this is `ipcRenderer` or `ipcMain`; in this package
 * it is a plain `EventEmitter` whose `send` method is an alias for `emit` (see
 * `cli.ts`), so that the CLI and the main process can live in the same process
 * while still talking over channel names.
 */
export interface AceEventEmitter extends EventEmitter {
  /** `true` when this is not the Electron IPC emitter. */
  readonly ace_notElectronIpcMainRenderer?: boolean;
  send(channel: string, payload?: unknown): void;
}

/** The payload of {@link RUN_REQUEST_CHANNEL}. */
export interface RunRequestPayload {
  /** The `file://` URL of the content document to check. */
  readonly url: string;
  /** Paths of the scripts to inject in the content document, in order. */
  readonly scripts: readonly string[];
  /** Contents of the scripts to inject in the content document, in order. */
  readonly scriptContents: readonly string[];
  /** The root directory of the unpacked EPUB. */
  readonly basedir?: string | undefined;
  /** Timeout, in milliseconds, set by the caller (overrides the default). */
  readonly cliOption_MILLISECONDS_TIMEOUT_EXTENSION?: number | undefined;
}

/** The payload of {@link RUN_RESPONSE_CHANNEL} when the check succeeded. */
export interface RunOkPayload {
  readonly ok: DocumentCheckResult;
  readonly url: string;
}

/** The payload of {@link RUN_RESPONSE_CHANNEL} when the check failed. */
export interface RunErrorPayload {
  readonly err: unknown;
  readonly url: string;
}

export type RunResponsePayload = RunOkPayload | RunErrorPayload;

/** The payload of {@link LAUNCH_RESPONSE_CHANNEL} and {@link CLOSE_RESPONSE_CHANNEL}. */
export interface OkPayload {
  readonly ok: boolean;
}

/** The payload of a response that carries an error. */
export interface ErrorPayload {
  readonly err?: unknown;
}

export type ResponsePayload = OkPayload | ErrorPayload;

/** A message that has been read from an {@link AceEventEmitter}. */
export interface AceIpcMessage {
  payload: unknown;
  sender: AceIpcSender;
}

/**
 * Reads a message from the parameters that the listener received.
 *
 * The listener of a real Electron IPC emitter is called with
 * `(event, payload)`; the listener of the mock emitter is called with the
 * payload itself, because `send` is an alias for `emit` (see `cli.ts`).
 *
 * @param eventEmmitter - The emitter that the listener was registered on.
 * @param eventOrPayload - The first parameter of the listener.
 * @param payloadFromMain - The second parameter of the listener.
 */
export function readIpcMessage(
  eventEmmitter: AceEventEmitter,
  eventOrPayload: unknown,
  payloadFromMain: unknown,
): AceIpcMessage {
  if (eventEmmitter.ace_notElectronIpcMainRenderer) {
    return { payload: eventOrPayload, sender: eventEmmitter };
  }

  return { payload: payloadFromMain, sender: (eventOrPayload as AceIpcEvent).sender };
}

/**
 * Returns `true` if `payload` is a response that carries a result.
 *
 * @typeParam T - The type of the result that is carried by the payload.
 */
export function isOkPayload<T = boolean>(payload: unknown): payload is { ok: T } {
  if (typeof payload !== 'object' || payload === null) return false;

  const { ok } = payload as { ok?: unknown };
  return ok !== null && typeof ok !== 'undefined';
}
