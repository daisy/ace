import * as utils from '@daisy/puppeteer-utils';
import type { Browser, Page } from 'puppeteer-core';

// Uncomment together with `injectJestMock` below to enable in-page Jest mocks.
// import * as paths from 'node:path';

declare global {
  // Provided by the test harness (see https://github.com/smooth-code/jest-puppeteer).
  var browser: Browser;
  var page: Page;
}

export async function closePage(): Promise<void> {
  await global.page.close();
}

// https://jestjs.io/docs/en/puppeteer
// https://github.com/smooth-code/jest-puppeteer
// async function injectJestMock() {
//   await utils.addScripts(
//     [paths.resolve(require.resolve('jest-mock'), '../../build/index.js')], global.page);
//   await global.page.evaluate(() => {
//     window.mock = new window.jestMock.ModuleMocker(window);
//   });
// }

export async function injectScripts(scripts: readonly string[]): Promise<void> {
  await utils.addScripts(scripts, global.page);
}

export async function insertBody(markup: string): Promise<void> {
  await global.page.evaluate((innerBody) => {
    document.body.innerHTML = innerBody;
  }, markup);
}

export async function loadXHTMLPage(): Promise<void> {
  global.page = await global.browser.newPage();
  await global.page.goto(
    `data:application/xhtml+xml,<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
  <head>
    <title></title>
  </head>
  <body>
  </body>
</html>`,
    { waitUntil: 'domcontentloaded' },
  );
}

export function redirectConsole(): void {
  global.page.on('console', (msg) => {
    if (!process.env.JEST_TESTS) {
      console.log(msg.text());
    }
    // process.stdout.write(msg.text());
  });
}
