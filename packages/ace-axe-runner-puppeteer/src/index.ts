import fs from 'node:fs';

import type { Browser } from 'puppeteer';
import puppeteer from 'puppeteer';

import type { AxeRunner, DocumentCheckResult } from '@daisy/ace-core';
import { addScriptContents, addScripts } from '@daisy/puppeteer-utils';

/** Default time, in milliseconds, allowed for the browser to launch. */
const DEFAULT_MILLISECONDS_TIMEOUT_INITIAL = 5000;
/** Default time, in milliseconds, allowed for the Ace scripts to run in a page. */
const DEFAULT_MILLISECONDS_TIMEOUT_EXTENSION = 240000;

const MILLISECONDS_TIMEOUT_INITIAL =
  Number.parseInt(process.env.ACE_TIMEOUT_INITIAL ?? '', 10) ||
  DEFAULT_MILLISECONDS_TIMEOUT_INITIAL;
const MILLISECONDS_TIMEOUT_EXTENSION =
  Number.parseInt(process.env.ACE_TIMEOUT_EXTENSION ?? '', 10) ||
  DEFAULT_MILLISECONDS_TIMEOUT_EXTENSION;

const isDev = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

/** The browser, once it has been launched by {@link launch}. */
let browser: Browser | undefined;

/** Timeout, in milliseconds, set by the caller (overrides the env default). */
let cliTimeoutExtension: number | undefined;

/** The properties that the injected Ace scripts add to the page's `window`. */
interface AceWindow {
  daisy?: {
    ace?: {
      run?: (callback: (err: unknown, res: DocumentCheckResult) => void) => void;
      createReport?: unknown;
    };
  };
  /** The aXe library, injected as a script. */
  axe?: unknown;
  /** Polls the page until the Ace scripts are ready. */
  tryAceAxe?: () => void;
  /** The number of times {@link tryAceAxe} has run. */
  tryAceAxeN?: number;
}

function getBrowser(): Browser {
  if (!browser) throw new Error('The browser has not been launched.');
  return browser;
}

function setRunnerTimeout(milliseconds: number): void {
  cliTimeoutExtension = Number.parseInt(String(milliseconds), 10);
}

/** Timeout, in milliseconds, of a single content document check. */
function getExtensionTimeout(): number {
  return cliTimeoutExtension || MILLISECONDS_TIMEOUT_EXTENSION;
}

async function launch(): Promise<void> {
  const args = ['--no-sandbox', '--disable-setuid-sandbox'];
  // --disable-gpu ?

  // https://github.com/puppeteer/puppeteer/blob/2b8ee62475b6614fc95b963c399b0bbad32e9e70/packages/puppeteer-core/src/common/ConnectOptions.ts#L88-L93
  // https://github.com/puppeteer/puppeteer/blob/2b8ee62475b6614fc95b963c399b0bbad32e9e70/packages/puppeteer-core/src/node/BrowserLauncher.ts#L85
  browser = await puppeteer.launch({
    args,
    headless: true,
    timeout: MILLISECONDS_TIMEOUT_INITIAL, // 30000 default
    protocolTimeout: getExtensionTimeout(), // 180000 default
    ...(typeof process.env.CHROME_BIN === 'string'
      ? {
          executablePath: process.env.CHROME_BIN,
        }
      : // : typeof process.env.PUPPETEER_EXECUTABLE_PATH === 'string'
        //   ? {
        //       executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
        //     }
        {}),
  });
}

async function close(): Promise<void> {
  const currentBrowser = browser;
  browser = undefined;
  if (!currentBrowser) return;
  await currentBrowser.close();
}

async function run(
  url: string,
  scripts: readonly string[],
  scriptContents: readonly string[],
  _basedir: string | undefined,
): Promise<DocumentCheckResult> {
  const page = await getBrowser().newPage();

  if (isDev) {
    page.on('console', (message) => {
      if (!process.env.JEST_TESTS) {
        console.log(message.text());
      }
    });
  }

  await page.setRequestInterception(true);

  page.on('request', (request) => {
    const requestUrl = request.url();

    if (requestUrl && /^https?:\/\//.test(requestUrl)) {
      if (isDev) {
        console.log(`============> RequestInterception URL abort: ${requestUrl}`);
      }
      void request.abort();
      return;
    }

    if (
      request.resourceType() === 'document' &&
      requestUrl &&
      /^file:\//.test(requestUrl) &&
      /\.html?$/.test(requestUrl)
    ) {
      try {
        // https://github.com/nodejs/node/blob/7df0fc5c5c074ef9fe342b47eceb6437311aeab8/lib/internal/url.js#L1368-L1376
        const fileUrl = new URL(requestUrl);
        fs.readFile(fileUrl, 'utf8', (err, xhtml) => {
          if (err) {
            console.log(
              'REQUEST HTML FAIL: ',
              err,
              requestUrl,
              ' ==> ',
              JSON.stringify(request.headers(), null, 4),
              request.resourceType(),
            );
            void request.continue();
            return;
          }
          void request.respond({
            status: 200,
            contentType: 'application/xhtml+xml',
            // headers: {
            //   'content-type': 'application/xhtml+xml',
            // },
            body: xhtml,
          });
        });
        return;
      } catch (err) {
        console.log(
          'REQUEST HTML FAIL: ',
          err,
          requestUrl,
          ' ==> ',
          JSON.stringify(request.headers(), null, 4),
          request.resourceType(),
        );
      }
    }

    void request.continue();
  });

  // page.on('response', (resp) => {
  //   console.log('RESPONSE: ', resp.url(), ' ==> ', JSON.stringify(resp.headers(), null, 4), resp.status());
  // });

  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // `@daisy/puppeteer-utils` is typed against its own copy of `puppeteer-core`,
  // which is not necessarily the version bundled with `puppeteer`.
  type ScriptablePage = Parameters<typeof addScripts>[1];
  const scriptablePage = page as unknown as ScriptablePage;
  const failed1 = await addScriptContents(scriptContents, scriptablePage);
  if (failed1?.length) {
    try {
      await page.close();
    } catch {
      // The page is probably already closed.
    }
    throw new Error(`Cannot inject script contents: ${url}`);
  }
  const failed2 = await addScripts(scripts, scriptablePage);
  if (failed2?.length) {
    try {
      await page.close();
    } catch {
      // The page is probably already closed.
    }
    throw new Error(`Cannot inject script: ${url}`);
  }

  let results: DocumentCheckResult;
  try {
    results = await page.evaluate(
      () =>
        new Promise<DocumentCheckResult>((resolve, reject) => {
          // The `window` properties added by the injected Ace scripts.
          const aceWindow = window as unknown as AceWindow & typeof globalThis;

          const tryAceAxe = (): void => {
            const ace = aceWindow.daisy?.ace;
            if (!ace?.run || !ace.createReport || !aceWindow.axe) {
              aceWindow.tryAceAxeN = (aceWindow.tryAceAxeN ?? 0) + 1;
              if (aceWindow.tryAceAxeN < 15) {
                setTimeout(tryAceAxe, 400);
                return;
              }

              reject(new Error(`window.tryAceAxe ${aceWindow.tryAceAxeN}`));
              return;
            }

            ace.run((err, res) => {
              if (err) {
                reject(err);
                return;
              }
              resolve(res);
            });
          };
          aceWindow.tryAceAxeN = 0;
          aceWindow.tryAceAxe = tryAceAxe;
          tryAceAxe();
        }),
    );
  } catch (err) {
    // ProtocolError: Runtime.callFunctionOn timed out. Increase the 'protocolTimeout' setting in launch/connect calls for a higher timeout if needed.
    const error = String(err).includes('protocolTimeout')
      ? new Error(`Timeout :( ${getExtensionTimeout()}ms`)
      : err;
    try {
      await page.close();
    } catch {
      // The page is probably already closed.
    }
    throw error;
  }
  await page.close();
  return results;
}

const axeRunner: AxeRunner = {
  puppeteer: true,
  concurrency: 4,
  setTimeout: setRunnerTimeout,
  launch,
  close,
  run,
};

export default axeRunner;
