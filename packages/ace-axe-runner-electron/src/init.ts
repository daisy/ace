import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { Event, ProtocolRequest, ProtocolResponse, Session } from 'electron';
import { BrowserWindow, app, session } from 'electron';
import mime from 'mime-types';

import type { DocumentCheckResult } from '@daisy/ace-core';

import type {
  AceEventEmitter,
  AceIpcSender,
  RunRequestPayload,
  RunResponsePayload,
} from './ipc.js';
import {
  CLOSE_REQUEST_CHANNEL,
  CLOSE_RESPONSE_CHANNEL,
  LAUNCH_REQUEST_CHANNEL,
  LAUNCH_RESPONSE_CHANNEL,
  RUN_REQUEST_CHANNEL,
  RUN_RESPONSE_CHANNEL,
  readIpcMessage,
} from './ipc.js';

const isDev = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';
const showWindow = false;

const LOG_DEBUG = false;
const LOG_DEBUG_URLS = process.env.LOG_DEBUG_URLS === '1';
const ACE_LOG_PREFIX = '[ACE-AXE]';

/** The Electron session (partition) that holds the browser windows of the pool. */
const SESSION_PARTITION = 'persist:axe';

/** The query parameter used to tell a content document from a resource. */
const HTTP_QUERY_PARAM = 'AXE_RUNNER';

/** The custom (stream) protocol used to serve the unpacked EPUB. */
const ACE_ELECTRON_HTTP_PROTOCOL = 'acehttps';
const rootUrl = `${ACE_ELECTRON_HTTP_PROTOCOL}://0.0.0.0`;

/** Default time, in milliseconds, allowed for the browser window to load. */
const DEFAULT_MILLISECONDS_TIMEOUT_INITIAL = 5000;
/** Default time, in milliseconds, allowed for the Ace scripts to run in a page. */
const DEFAULT_MILLISECONDS_TIMEOUT_EXTENSION = 240000;

const MILLISECONDS_TIMEOUT_INITIAL =
  Number.parseInt(process.env.ACE_TIMEOUT_INITIAL ?? '', 10) ||
  DEFAULT_MILLISECONDS_TIMEOUT_INITIAL;
const MILLISECONDS_TIMEOUT_EXTENSION =
  Number.parseInt(process.env.ACE_TIMEOUT_EXTENSION ?? '', 10) ||
  DEFAULT_MILLISECONDS_TIMEOUT_EXTENSION;

/** A `[seconds, nanoseconds]` tuple, as returned by `process.hrtime`. */
type Hrtime = [number, number];

/**
 * The state that is attached to every browser window of the pool (the `ace__`
 * prefixed properties of the original JavaScript implementation).
 */
interface AxeWindowState {
  /** The index of the browser window in the pool. */
  ace__poolIndex: number;
  /** The previous document that was loaded in the browser window. */
  ace__previousUrl: string;
  /** The `file://` URL of the document that is loaded in the browser window. */
  ace__currentUrlOriginal: string;
  /** The path of the document that is loaded in the browser window. */
  ace__currentUrl: string;
  /** The document that is waiting for the protocol handler to be ready. */
  ace__loadUrlPending?: string | undefined;
  /** `true` when the result of the current document has been sent back. */
  ace__replySent: boolean;
  /** The pending timeout of the current document. */
  ace__timeout?: ReturnType<typeof setTimeout> | undefined;
  /** `true` when the timeout of the current document has been extended. */
  ace__timeoutExtended: boolean;
  /** The high resolution time at which the browser window started loading. */
  ace__TIME_loadURL: Hrtime;
  /** The time that the browser window took to load the current document. */
  ace__TIME_loadURL_ELLAPSED?: Hrtime | undefined;
  /** The high resolution time at which the Ace scripts started running. */
  ace__TIME_executeJavaScript?: Hrtime | undefined;
  /** The sender to which the result of the current document is sent. */
  ace__eventEmmitterSender?: AceIpcSender | undefined;
}

/** A browser window of the pool, with the state of its current document. */
type AxeBrowserWindow = BrowserWindow & AxeWindowState;

/** The headers of a stream protocol response. */
type ResponseHeaders = Record<string, string>;

/** The callback that sends a stream protocol response. */
type StreamCallback = (response: ProtocolResponse) => void;

/** The callback that Electron hands to a stream protocol handler. */
type ProtocolCallback = (response: NodeJS.ReadableStream | ProtocolResponse) => void;

/** Serves the files of the unpacked EPUB to the browser windows. */
type StreamHandler = (
  request: ProtocolRequest,
  callback: StreamCallback,
  headers: ResponseHeaders,
) => Promise<void>;

/** The browser windows of the pool, `undefined` when the pool is closed. */
let browserWindows: AxeBrowserWindow[] | undefined;

/** The contents of the injected scripts, by path. */
const jsCache: Record<string, string> = {};

let firstTimeInit = true;
let iHttpReq = 0;
let httpServerStartWasRequested = false;
let httpServerStarted = false;
let initTodo = true;

/** Timeout, in milliseconds, set by the caller (overrides the env default). */
let cliOption_MILLISECONDS_TIMEOUT_EXTENSION: number | undefined;

/** Serves the files of the unpacked EPUB, once it has been started. */
let _streamProtocolHandler: StreamHandler | undefined;

/** Serves a `Buffer` as a Node.js readable stream. */
class BufferReadableStream extends Readable {
  private readonly buffer: Buffer;
  private alreadyRead = 0;

  constructor(buffer: Buffer) {
    super();
    this.buffer = buffer;
  }

  override _read(size: number): void {
    if (this.alreadyRead >= this.buffer.length) {
      this.push(null);
      return;
    }

    let chunk = this.alreadyRead ? this.buffer.subarray(this.alreadyRead) : this.buffer;

    if (size) {
      chunk = chunk.subarray(0, Math.min(size, chunk.length));
    }

    this.alreadyRead += chunk.length;
    this.push(chunk);
  }
}

function bufferToStream(buffer: Buffer): Readable {
  return new BufferReadableStream(buffer);
}

/** Sends a `500` or `404` error page to the browser window. */
function sendErrorResponse(
  callback: StreamCallback,
  headers: ResponseHeaders,
  statusCode: number,
  message: string,
): void {
  const buff = Buffer.from(
    `<html><body><p>Internal Server Error</p><p>${message}</p></body></html>`,
  );
  headers['Content-Length'] = buff.length.toString();
  headers['Content-Type'] = 'text/html';
  callback({
    data: bufferToStream(buff),
    headers,
    statusCode,
  });
}

/** Sends a result back to the caller of `run` (see `index.ts`). */
function sendRunResponse(browserWindow: AxeBrowserWindow, payload: RunResponsePayload): void {
  browserWindow.ace__eventEmmitterSender?.send(RUN_RESPONSE_CHANNEL, payload);
}

/** Serves the requests of the browser windows with the files of the EPUB. */
const streamProtocolHandler = async (
  request: ProtocolRequest,
  callback: ProtocolCallback,
): Promise<void> => {
  if (LOG_DEBUG) {
    console.log(`${ACE_LOG_PREFIX} streamProtocolHandler req.url: ${request.url}`);
  }
  const u = new URL(request.url);

  if (LOG_DEBUG) {
    Object.keys(request.headers).forEach((header) => {
      const val = request.headers[header];

      console.log(`${ACE_LOG_PREFIX} streamProtocolHandler req.header: ${header} => ${val}`);
    });
  }

  let ref = u.origin;
  if (LOG_DEBUG) {
    console.log(`${ACE_LOG_PREFIX} streamProtocolHandler u.origin: ${ref}`);
  }
  if (request.referrer.trim()) {
    ref = request.referrer;
    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} streamProtocolHandler req.referrer: ${ref}`);
    }
  }

  const headers: ResponseHeaders = {};

  if (
    ref &&
    ref !== 'null' &&
    !/^https?:\/\/localhost.+/.test(ref) &&
    !/^https?:\/\/127\.0\.0\.1.+/.test(ref)
  ) {
    headers.referer = ref;
  } else {
    headers.referer = `${ACE_ELECTRON_HTTP_PROTOCOL}://0.0.0.0/`;
  }

  // CORS everything!
  headers['Access-Control-Allow-Origin'] = '*';
  headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS'; // POST, DELETE, PUT, PATCH
  headers['Access-Control-Allow-Headers'] =
    'Content-Type, Content-Length, Accept-Ranges, Content-Range, Range, Link, Transfer-Encoding, X-Requested-With, Authorization, Accept, Origin, User-Agent, DNT, Cache-Control, Keep-Alive, If-Modified-Since';
  headers['Access-Control-Expose-Headers'] =
    'Content-Type, Content-Length, Accept-Ranges, Content-Range, Range, Link, Transfer-Encoding, X-Requested-With, Authorization, Accept, Origin, User-Agent, DNT, Cache-Control, Keep-Alive, If-Modified-Since';

  if (!_streamProtocolHandler) {
    if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} !? _streamProtocolHandler`);

    sendErrorResponse(callback, headers, 500, '!_streamProtocolHandler');
    return;
  }
  if (LOG_DEBUG) {
    console.log(`${ACE_LOG_PREFIX} BEFORE _streamProtocolHandler ${request.url}`);
  }
  await _streamProtocolHandler(request, callback, headers);
  if (LOG_DEBUG) {
    console.log(`${ACE_LOG_PREFIX} AFTER _streamProtocolHandler ${request.url}`);
  }
};

void app.whenReady().then(() => {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} Electron app ready`);

  const sess = session.fromPartition(SESSION_PARTITION, { cache: true });
  sess.protocol.registerStreamProtocol(ACE_ELECTRON_HTTP_PROTOCOL, streamProtocolHandler);

  sess.setPermissionRequestHandler((webContents, permission, callback) => {
    if (LOG_DEBUG) {
      console.log(
        `${ACE_LOG_PREFIX} setPermissionRequestHandler ${webContents.getURL()} => ${permission}`,
      );
    }
    callback(false);
  });

  sess.setPermissionCheckHandler((webContents, permission, origin) => {
    if (LOG_DEBUG) {
      console.log(
        `${ACE_LOG_PREFIX} setPermissionRequestHandler ${webContents ? webContents.getURL() : '!WC'} => ${permission} (${origin})`,
      );
    }
    return false;
  });
});

/**
 * Loads the current document of a browser window in the browser window.
 *
 * The document is served by the stream protocol handler, which also injects the
 * Ace scripts in the document.
 */
function loadUrl(browserWindow: AxeBrowserWindow): void {
  browserWindow.ace__loadUrlPending = undefined;

  if (LOG_DEBUG) {
    console.log(
      `${ACE_LOG_PREFIX} axeRunner LOAD URL ... ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
    );
  }

  browserWindow.ace__TIME_loadURL_ELLAPSED = undefined;
  browserWindow.ace__TIME_loadURL = process.hrtime();
  browserWindow.ace__TIME_executeJavaScript = undefined;

  if (browserWindow.ace__timeout) {
    clearTimeout(browserWindow.ace__timeout);
  }
  browserWindow.ace__timeout = undefined;

  const options = {}; // { extraHeaders: 'pragma: no-cache\n' };
  const url = `${rootUrl}${browserWindow.ace__currentUrl}?${HTTP_QUERY_PARAM}=${iHttpReq++}`;
  if (LOG_DEBUG_URLS) {
    console.log('======>>>>>> URL TO LOAD');
    console.log(url);
  }

  try {
    browserWindow.loadURL(url, options).catch((error: unknown) => {
      // Load failures are reported by the `did-fail-load` handler; this only
      // prevents the returned promise from being rejected without a handler.
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} axeRunner loadURL rejected ${url}`, error);
      }
    });
  } catch {
    if (LOG_DEBUG) {
      console.log(
        `${ACE_LOG_PREFIX} axeRunner failed loadURL??! ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
      );
    }
    browserWindow.ace__replySent = true;
    browserWindow.ace__timeout = undefined;
    browserWindow.ace__timeoutExtended = false;
    return;
  }

  const timeoutExtension =
    cliOption_MILLISECONDS_TIMEOUT_EXTENSION || MILLISECONDS_TIMEOUT_EXTENSION;

  const timeoutFunc = (): void => {
    if (browserWindow.ace__replySent) {
      browserWindow.ace__timeout = undefined;
      browserWindow.ace__timeoutExtended = false;
      return;
    }

    const timeElapsedLoad =
      browserWindow.ace__TIME_loadURL_ELLAPSED ??
      (browserWindow.ace__TIME_loadURL_ELLAPSED = process.hrtime(browserWindow.ace__TIME_loadURL));
    const timeElapsedExecute: Hrtime = browserWindow.ace__TIME_executeJavaScript
      ? process.hrtime(browserWindow.ace__TIME_executeJavaScript)
      : [0, 0];

    if (browserWindow.ace__timeoutExtended) {
      browserWindow.ace__replySent = true;
      browserWindow.ace__timeout = undefined;

      if (LOG_DEBUG) {
        console.log(
          `${ACE_LOG_PREFIX} axeRunner ${MILLISECONDS_TIMEOUT_INITIAL + timeoutExtension}ms timeout [[FAIL]] (${timeElapsedLoad[0]} seconds + ${timeElapsedLoad[1]} nanoseconds) (${timeElapsedExecute[0]} seconds + ${timeElapsedExecute[1]} nanoseconds) ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
        );
      }
      sendRunResponse(browserWindow, {
        err: `Timeout :( ${MILLISECONDS_TIMEOUT_INITIAL + timeoutExtension}ms (${timeElapsedLoad[0]} seconds + ${timeElapsedLoad[1]} nanoseconds) (${timeElapsedExecute[0]} seconds + ${timeElapsedExecute[1]} nanoseconds)`,
        url: browserWindow.ace__currentUrlOriginal,
      });
      return;
    }

    if (!browserWindow.ace__TIME_executeJavaScript) {
      if (LOG_DEBUG) {
        console.log(
          `${ACE_LOG_PREFIX} axeRunner ${MILLISECONDS_TIMEOUT_INITIAL}ms timeout [[RELOAD]] (${timeElapsedLoad[0]} seconds + ${timeElapsedLoad[1]} nanoseconds) (${timeElapsedExecute[0]} seconds + ${timeElapsedExecute[1]} nanoseconds) ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
        );
      }

      browserWindow.ace__TIME_loadURL_ELLAPSED = undefined;
      browserWindow.ace__TIME_loadURL = process.hrtime();
      browserWindow.ace__TIME_executeJavaScript = undefined;
      try {
        browserWindow.webContents.reload();
      } catch {
        if (LOG_DEBUG) {
          console.log(
            `${ACE_LOG_PREFIX} axeRunner failed [[RELOAD]] ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
          );
        }
        // This can happen if a single document in the window pool triggered a
        // total abort, and then pending timeouts wake up only to find that the
        // windows have been closed.
        browserWindow.ace__replySent = true;
        browserWindow.ace__timeout = undefined;
        browserWindow.ace__timeoutExtended = false;
        return;
      }
      browserWindow.ace__timeoutExtended = false;
      browserWindow.ace__timeout = setTimeout(timeoutFunc, MILLISECONDS_TIMEOUT_INITIAL);
      return;
    }

    if (LOG_DEBUG) {
      console.log(
        `${ACE_LOG_PREFIX} axeRunner ${MILLISECONDS_TIMEOUT_INITIAL}ms timeout [[EXTEND]] (${timeElapsedLoad[0]} seconds + ${timeElapsedLoad[1]} nanoseconds) (${timeElapsedExecute[0]} seconds + ${timeElapsedExecute[1]} nanoseconds) ${browserWindow.ace__currentUrlOriginal} => ${rootUrl}${browserWindow.ace__currentUrl}`,
      );
    }

    browserWindow.ace__timeoutExtended = true;
    browserWindow.ace__timeout = setTimeout(timeoutFunc, timeoutExtension);
  };
  browserWindow.ace__timeoutExtended = false;
  browserWindow.ace__timeout = setTimeout(timeoutFunc, MILLISECONDS_TIMEOUT_INITIAL);
}

/** Loads the documents that are waiting for the protocol handler to be ready. */
function poolCheck(): void {
  for (const browserWindow of browserWindows ?? []) {
    if (browserWindow.ace__loadUrlPending) {
      loadUrl(browserWindow);
    }
  }
}

/**
 * Creates the pool of browser windows that check the content documents.
 *
 * The first time that the pool is created, the IPC listeners of the main
 * process are registered as well.
 */
function axeRunnerInit(eventEmmitter: AceEventEmitter, CONCURRENT_INSTANCES: number): void {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunnerInit ...`);

  if (!initTodo) {
    return;
  }
  initTodo = false;

  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunnerInit TODO ...`);

  const firstInit = firstTimeInit;
  firstTimeInit = false;

  const windows: AxeBrowserWindow[] = [];
  browserWindows = windows;

  for (let i = 0; i < CONCURRENT_INSTANCES; i++) {
    const browserWindow = new BrowserWindow({
      show: showWindow,
      title: 'Axe Electron runner',
      webPreferences: {
        allowRunningInsecureContent: false,
        backgroundThrottling: false,
        devTools: isDev && showWindow,
        nodeIntegration: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        webviewTag: false,

        partition: SESSION_PARTITION,
      },
    }) as AxeBrowserWindow;

    browserWindow.setSize(1024, 768);
    browserWindow.setPosition(0, 0);

    browserWindow.webContents.session.webRequest.onBeforeRequest(
      {
        urls: ['<all_urls>'],
      },
      (details, callback) => {
        if (!details.url || !details.url.startsWith(rootUrl)) {
          if (LOG_DEBUG) {
            console.log(`${ACE_LOG_PREFIX} onBeforeRequest BLOCK: ${details.url} (${rootUrl})`);
          }

          // Causes ERR_BLOCKED_BY_CLIENT -20 did-fail-load
          callback({
            cancel: true,
          });
          return;
        }

        if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} onBeforeRequest OKAY: ${details.url}`);
        }
        callback({ cancel: false });
      },
    );

    if (typeof browserWindow.webContents.audioMuted !== 'undefined') {
      browserWindow.webContents.audioMuted = true;
    } else {
      browserWindow.webContents.setAudioMuted(true);
    }

    browserWindow.ace__poolIndex = windows.length;
    browserWindow.ace__previousUrl = '';
    browserWindow.ace__currentUrlOriginal = '';
    browserWindow.ace__currentUrl = '';
    browserWindow.ace__replySent = false;
    browserWindow.ace__timeoutExtended = false;
    browserWindow.ace__TIME_loadURL = process.hrtime();

    windows.push(browserWindow);
  }

  if (!firstInit) {
    return;
  }

  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunnerInit firstTimeInit ...`);

  eventEmmitter.on(CLOSE_REQUEST_CHANNEL, (eventOrPayload: unknown, payloadFromMain?: unknown) => {
    const { sender } = readIpcMessage(eventEmmitter, eventOrPayload, payloadFromMain);

    if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner closing ...`);

    initTodo = true;

    if (browserWindows && !(isDev && showWindow)) {
      for (let i = browserWindows.length - 1; i >= 0; i--) {
        try {
          browserWindows[i].close();
        } catch (err) {
          if (LOG_DEBUG) console.log(err);
        }
      }
    }
    browserWindows = undefined;

    _streamProtocolHandler = undefined;

    httpServerStarted = false;
    httpServerStartWasRequested = false;

    let timeOutId: ReturnType<typeof setTimeout> | undefined;
    let hasClosed = false;

    function closed(): void {
      if (timeOutId) {
        clearTimeout(timeOutId);
        timeOutId = undefined;
      }
      if (hasClosed) {
        return;
      }
      hasClosed = true;

      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} axeRunner sending closed event ...`);
      }
      sender.send(CLOSE_RESPONSE_CHANNEL, {
        ok: true,
      });
    }

    timeOutId = setTimeout(() => {
      timeOutId = undefined;
      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} xxxx axeRunner timeout.`);
      closed();
    }, 3000);

    let doneCount = 0;
    function done(): void {
      doneCount++;
      if (doneCount === 2) {
        closed();
      }
    }

    const sess = session.fromPartition(SESSION_PARTITION, { cache: true });
    setTimeout(() => {
      void clearSession(sess, done);
    }, 0);
  });

  eventEmmitter.on(RUN_REQUEST_CHANNEL, (eventOrPayload: unknown, payloadFromMain?: unknown) => {
    const { payload: rawPayload, sender } = readIpcMessage(
      eventEmmitter,
      eventOrPayload,
      payloadFromMain,
    );
    const payload = rawPayload as RunRequestPayload;

    const basedir = payload.basedir ?? '';
    const uarel = payload.url;
    const scripts = payload.scripts;
    const scriptContents = payload.scriptContents;
    cliOption_MILLISECONDS_TIMEOUT_EXTENSION = payload.cliOption_MILLISECONDS_TIMEOUT_EXTENSION;

    if (LOG_DEBUG_URLS) {
      console.log('######## URL 1');
      console.log(uarel);
    }
    // windows! file://C:\aa\bb\chapter.xhtml

    const uarelObj = new URL(uarel.replace(/\\/g, '/'));
    const windowsDrive = uarelObj.hostname ? `${uarelObj.hostname.toUpperCase()}:` : '';
    if (LOG_DEBUG_URLS) {
      console.log('######## URL 2');
      console.log(windowsDrive);
    }
    const bd = basedir.replace(/\\/g, '/');
    if (LOG_DEBUG_URLS) {
      console.log('######## URL 3');
      console.log(uarelObj.pathname);
    }
    const full = windowsDrive + decodeURIComponent(uarelObj.pathname);
    if (LOG_DEBUG_URLS) {
      console.log('######## URL 4');
      console.log(full);
    }
    let httpUrl = full.replace(bd, '');
    if (LOG_DEBUG_URLS) {
      console.log('######## URL 5');
      console.log(httpUrl);
    }
    httpUrl = encodeURI(httpUrl);
    if (LOG_DEBUG_URLS) {
      console.log('######## URL 6');
      console.log(httpUrl);
    }

    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} axeRunner running ... ${basedir} --- ${uarel} => ${httpUrl}`);
    }

    function poolPush(): void {
      const browserWindow = browserWindows?.find(
        (bw) => !bw.ace__loadUrlPending && (!bw.ace__currentUrl || bw.ace__replySent),
      );

      if (!browserWindow) {
        if (LOG_DEBUG) {
          console.log(
            `${ACE_LOG_PREFIX} axeRunner xxxxx no free browser window in pool?! ${uarel} --- ${httpUrl}`,
          );
        }
        setTimeout(() => {
          if (LOG_DEBUG) {
            console.log(
              `${ACE_LOG_PREFIX} axeRunner xxxxx trying another free browser window in pool ... ${uarel} --- ${httpUrl}`,
            );
          }
          poolPush();
        }, 1000);
        return;
      }

      browserWindow.ace__eventEmmitterSender = sender;
      browserWindow.ace__replySent = false;
      browserWindow.ace__timeout = undefined;
      browserWindow.ace__previousUrl = browserWindow.ace__currentUrl;
      browserWindow.ace__currentUrlOriginal = uarel;
      browserWindow.ace__currentUrl = httpUrl;

      if (LOG_DEBUG) {
        console.log(
          `\n\n${ACE_LOG_PREFIX} axeRunner free browser window in pool: ${browserWindow.ace__poolIndex} ${browserWindow.ace__previousUrl} ${browserWindow.ace__currentUrlOriginal} ${browserWindow.ace__currentUrl}\n\n`,
        );
      }

      browserWindow.webContents.once('did-start-loading', () => {
        if (LOG_DEBUG) {
          console.log(
            `${ACE_LOG_PREFIX} axeRunner did-start-loading ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
          );
        }
      });

      const didFailLoadHandler = (
        _event: Event,
        errorCode: number,
        errorDescription: string,
        validatedURL: string,
        isMainFrame: boolean,
        frameProcessId: number,
        frameRoutingId: number,
      ): void => {
        if (LOG_DEBUG) {
          console.log(
            `${ACE_LOG_PREFIX} axeRunner did-fail-load ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
            '\n',
            `${errorCode} - ${errorDescription} - ${validatedURL} - ${isMainFrame} - ${frameProcessId} - ${frameRoutingId}`,
          );
        }

        // https://cs.chromium.org/chromium/src/net/base/net_error_list.h
        if (errorCode === -20) {
          // ERR_BLOCKED_BY_CLIENT
          if (LOG_DEBUG) {
            console.log(
              `${ACE_LOG_PREFIX} axeRunner ERR_BLOCKED_BY_CLIENT (ignore) ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
            );
          }
          return;
        }

        if (browserWindow.ace__replySent) {
          if (LOG_DEBUG) {
            console.log(
              `${ACE_LOG_PREFIX} axeRunner WAS TIMEOUT! ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
            );
          }
          return;
        }

        browserWindow.ace__replySent = true;
        if (browserWindow.ace__timeout) {
          clearTimeout(browserWindow.ace__timeout);
        }
        browserWindow.ace__timeout = undefined;

        sendRunResponse(browserWindow, {
          err: `did-fail-load: ${errorCode} - ${errorDescription} - ${validatedURL} - ${isMainFrame} - ${frameProcessId} - ${frameRoutingId}`,
          url: browserWindow.ace__currentUrlOriginal,
        });
      };
      browserWindow.webContents.once('did-fail-load', didFailLoadHandler);

      browserWindow.webContents.once('did-finish-load', () => {
        // The `did-fail-load` listener must be removed, otherwise the
        // listeners add up (MaxListenersExceededWarning).
        browserWindow.webContents.removeListener('did-fail-load', didFailLoadHandler);

        browserWindow.ace__TIME_loadURL_ELLAPSED = process.hrtime(browserWindow.ace__TIME_loadURL);

        const timeElapsedLoad = browserWindow.ace__TIME_loadURL_ELLAPSED;
        if (LOG_DEBUG) {
          console.log(
            `${ACE_LOG_PREFIX} axeRunner did-finish-load (${timeElapsedLoad[0]} seconds + ${timeElapsedLoad[1]} nanoseconds) ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
          );
        }

        const executeJavaScriptStart = process.hrtime();
        browserWindow.ace__TIME_executeJavaScript = executeJavaScriptStart;

        const js = `
new Promise((resolve, reject) => {
    try {
        window.tryAceAxe = () => {
            if (!window.daisy ||
                !window.daisy.ace ||
                !window.daisy.ace.run ||
                !window.daisy.ace.createReport
                || !window.axe
                ) {

                window.tryAceAxeN++;
                if (window.tryAceAxeN < 15) {
                    setTimeout(window.tryAceAxe, 400);
                    return;
                }

                reject("window.tryAceAxe " + window.tryAceAxeN);
                return;
            }

            window.daisy.ace.run((err, res) => {
                if (err) {
                    reject(err);
                    return;
                }
                resolve(res);
            });
        };
        window.tryAceAxeN = 0;
        window.tryAceAxe();
    } catch (exc) {
        reject(exc);
    }
}).then(res => res).catch(err => { throw err; });
`;
        browserWindow.webContents
          .executeJavaScript(js, true)
          .then((results: unknown) => {
            const timeElapsed = process.hrtime(executeJavaScriptStart);

            if (LOG_DEBUG) {
              console.log(
                `${ACE_LOG_PREFIX} axeRunner done. (${timeElapsed[0]} seconds + ${timeElapsed[1]} nanoseconds) ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
              );
            }
            if (browserWindow.ace__replySent) {
              if (LOG_DEBUG) {
                console.log(
                  `${ACE_LOG_PREFIX} axeRunner WAS TIMEOUT! ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
                );
              }
              return;
            }

            browserWindow.ace__replySent = true;
            if (browserWindow.ace__timeout) {
              clearTimeout(browserWindow.ace__timeout);
            }
            browserWindow.ace__timeout = undefined;

            sendRunResponse(browserWindow, {
              ok: results as DocumentCheckResult,
              url: browserWindow.ace__currentUrlOriginal,
            });
          })
          .catch((error: unknown) => {
            const timeElapsed = process.hrtime(executeJavaScriptStart);

            if (LOG_DEBUG) {
              console.log(
                `${ACE_LOG_PREFIX} axeRunner fail! (${timeElapsed[0]} seconds + ${timeElapsed[1]} nanoseconds) ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
              );
              console.log(error);
            }
            if (browserWindow.ace__replySent) {
              if (LOG_DEBUG) {
                console.log(
                  `${ACE_LOG_PREFIX} axeRunner WAS TIMEOUT! ${browserWindow.ace__poolIndex} ${browserWindow.ace__currentUrlOriginal} --- ${browserWindow.ace__currentUrl}`,
                );
              }
              return;
            }

            browserWindow.ace__replySent = true;
            if (browserWindow.ace__timeout) {
              clearTimeout(browserWindow.ace__timeout);
            }
            browserWindow.ace__timeout = undefined;

            sendRunResponse(browserWindow, {
              err: error,
              url: browserWindow.ace__currentUrlOriginal,
            });
          });
      });

      if (httpServerStarted) {
        loadUrl(browserWindow);
      } else {
        browserWindow.ace__loadUrlPending = httpUrl;
      }
    }

    if (!httpServerStartWasRequested) {
      // lazy init
      httpServerStartWasRequested = true;

      poolPush();

      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} axeRunner starting server ...`);
      }

      try {
        startAxeServer(basedir, scripts, scriptContents);
      } catch (err) {
        if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} axeRunner server error`);
        }
        console.log(err);
        // There is no browser window in this scope (the pool may be empty at
        // this point); the reply is sent to the caller of `run` instead.
        sender.send(RUN_RESPONSE_CHANNEL, { err, url: uarel });
        return;
      }

      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner server started`);
      httpServerStarted = true;
      poolCheck();
    } else {
      poolPush();
    }
  });
}

/** Clears the cache and the storage data of the session (once closed). */
async function clearSession(sess: Session, done: () => void): Promise<void> {
  try {
    await sess.clearCache();
  } catch (err) {
    if (LOG_DEBUG) console.log(err);
  }
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} session cache cleared`);
  done();

  try {
    await sess.clearStorageData({
      origin: '*',
      // quotas: [
      //   'temporary',
      //   // 'persistent',
      //   // 'syncable',
      // ],
      storages: [
        // 'appcache',
        'cookies',
        'filesystem',
        'indexdb',
        // 'localstorage', BLOCKS!?
        'shadercache',
        // 'websql',
        'serviceworkers',
        'cachestorage',
      ],
    });
  } catch (err) {
    if (LOG_DEBUG) console.log(err);
  }
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} session storage cleared`);
  done();
}

/**
 * Serves the unpacked EPUB at `basedir`, and injects the Ace `scripts` (by
 * path) and `scriptContents` (by content) in every content document.
 */
function startAxeServer(
  basedir: string,
  scripts: readonly string[],
  scriptContents: readonly string[],
): void {
  if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} axeRunner startAxeServer...`);

  let scriptsMarkup = '';
  scriptContents.forEach((scriptCode) => {
    scriptsMarkup += `<script data-ace="" type="text/javascript">
            // <![CDATA[
            ${scriptCode}
            // ]]>
            </script>`;
  });
  scripts.forEach((scriptPath) => {
    const filename = path.basename(scriptPath);
    scriptsMarkup += `<script data-ace="" src="/${HTTP_QUERY_PARAM}/${filename}"> </script>`;
  });

  _streamProtocolHandler = async (req, callback, headers): Promise<void> => {
    const u = new URL(req.url);

    for (const scriptPath of scripts) {
      const filename = path.basename(scriptPath);
      if (req.url.endsWith(`${HTTP_QUERY_PARAM}/${filename}`)) {
        let js = jsCache[scriptPath];
        if (!js) {
          if (LOG_DEBUG) {
            console.log(`${ACE_LOG_PREFIX} HTTP loading ${scriptPath}`);
          }
          js = fs.readFileSync(scriptPath, { encoding: 'utf8' });
          jsCache[scriptPath] = js;
        } else if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} HTTP already loaded ${scriptPath}`);
        }
        const buff = Buffer.from(js);
        headers['Content-Length'] = buff.length.toString();
        headers['Content-Type'] = 'text/javascript';
        callback({
          data: bufferToStream(buff),
          headers,
          statusCode: 200,
        });
        return;
      }
    }

    const queryParam = u.searchParams.get(HTTP_QUERY_PARAM) || undefined;
    if (queryParam) {
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} HTTP intercept ${req.url}`);
      }

      if (LOG_DEBUG_URLS) {
        console.log('>>>>>>>>>> URL 1');
        console.log(req.url);
      }
      const ptn = u.pathname;
      if (LOG_DEBUG_URLS) {
        console.log('>>>>>>>>>> URL 2');
        console.log(ptn);
      }
      let pn = decodeURIComponent(ptn);
      if (LOG_DEBUG_URLS) {
        console.log('>>>>>>>>>> URL 3');
        console.log(pn);
      }

      pn = pn.replace(/^[/\\]/, '').replace(/\.\.[/\\]?/g, 'DoTDoT');
      const fileSystemPath = path.join(basedir, pn);
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} filepath to read: ${fileSystemPath}`);
      }
      if (!fs.existsSync(fileSystemPath)) {
        if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} FILE DOES NOT EXIST!! ${fileSystemPath}`);
        }

        sendErrorResponse(callback, headers, 404, `404?! ${fileSystemPath}`);
        return;
      }

      fs.readFile(fileSystemPath, { encoding: 'utf8' }, (err, html) => {
        if (err) {
          if (LOG_DEBUG) {
            console.log(`${ACE_LOG_PREFIX} HTML file load??! ${req.url}`);
          }
          callback({
            headers,
            statusCode: 404,
          });
          return;
        }

        if (html.match(/<\/head>/)) {
          html = html.replace(/<\/head>/, `${scriptsMarkup}</head>`);
        } else if (html.match(/<\/body>/)) {
          if (LOG_DEBUG) {
            console.log(`${ACE_LOG_PREFIX} HTML no </head>? (using </body>) ${req.url}`);
          }
          html = html.replace(/<\/body>/, `${scriptsMarkup}</body>`);
        } else {
          if (LOG_DEBUG) {
            console.log(`${ACE_LOG_PREFIX} HTML neither </head> nor </body>?! ${req.url}`);
          }
        }

        const buff = Buffer.from(html);
        headers['Content-Length'] = buff.length.toString();
        headers['Content-Type'] = 'application/xhtml+xml';
        if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} CALLBACK HEADERS ${req.url} ${JSON.stringify(headers)}`);
        }
        callback({
          data: bufferToStream(buff),
          headers,
          statusCode: 200,
        });
        if (LOG_DEBUG) {
          console.log(`${ACE_LOG_PREFIX} POST-CALLBACK ${req.url}`);
        }
      });
      return;
    }

    // Equivalent to the Express static middleware:

    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} Express static emulate: ${req.url}`);
    }

    if (LOG_DEBUG_URLS) {
      console.log('>>>>>>>>>>- URL 1');
      console.log(req.url);
    }
    const ptn = u.pathname;
    if (LOG_DEBUG_URLS) {
      console.log('>>>>>>>>>>- URL 2');
      console.log(ptn);
    }
    let pn = decodeURIComponent(ptn);
    if (LOG_DEBUG_URLS) {
      console.log('>>>>>>>>>>- URL 3');
      console.log(pn);
    }
    pn = pn.replace(/^[/\\]/, '').replace(/\.\.[/\\]?/g, 'DoTDoT');
    const fileSystemPath = path.join(basedir, pn);
    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} --filepath to read: ${fileSystemPath}`);
    }
    if (!fs.existsSync(fileSystemPath)) {
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} --FILE DOES NOT EXIST!! ${fileSystemPath}`);
      }

      sendErrorResponse(callback, headers, 404, `404?! ${fileSystemPath}`);
      return;
    }
    try {
      const mediaType = mime.lookup(fileSystemPath) || 'stream/octet';
      const stats = fs.statSync(fileSystemPath);
      headers['Content-Length'] = stats.size.toString();
      headers['Content-Type'] = mediaType;
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} --CALLBACK HEADERS ${req.url} ${JSON.stringify(headers)}`);
      }
      const steam = fs.createReadStream(fileSystemPath);
      callback({
        data: steam,
        headers,
        statusCode: 200,
      });
      if (LOG_DEBUG) {
        console.log(`${ACE_LOG_PREFIX} --POST-CALLBACK ${req.url}`);
      }
    } catch (fsErr) {
      if (LOG_DEBUG) console.log(`${ACE_LOG_PREFIX} --fsErr ${String(fsErr)}`);

      sendErrorResponse(callback, headers, 500, `fsErr: ${String(fsErr)}`);
    }
  };
}

/**
 * Registers the IPC listeners that create the pool of browser windows when the
 * Electron main process is asked to launch the runner.
 */
export function prepareLaunch(eventEmmitter: AceEventEmitter, CONCURRENT_INSTANCES: number): void {
  eventEmmitter.on(LAUNCH_REQUEST_CHANNEL, (eventOrPayload: unknown, payloadFromMain?: unknown) => {
    const { sender } = readIpcMessage(eventEmmitter, eventOrPayload, payloadFromMain);

    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} axeRunner AXE_RUNNER_LAUNCH ...`);
    }

    axeRunnerInit(eventEmmitter, CONCURRENT_INSTANCES);

    if (LOG_DEBUG) {
      console.log(`${ACE_LOG_PREFIX} axeRunner sending launched event ...`);
    }
    sender.send(LAUNCH_RESPONSE_CHANNEL, {
      ok: true,
    });
  });
}
