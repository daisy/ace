import type { Page } from 'puppeteer-core';

export async function addScripts(paths: readonly string[], page: Page): Promise<void> {
  for (const path of paths) {
    const scriptElemHandle = await page.addScriptTag({ path });
    await page.evaluate((scriptElem) => {
      scriptElem.setAttribute('data-ace', '');
    }, scriptElemHandle);
  }
}

export async function addScriptContents(contents: readonly string[], page: Page): Promise<void> {
  for (const content of contents) {
    const scriptElemHandle = await page.addScriptTag({ content });
    await page.evaluate((scriptElem) => {
      scriptElem.setAttribute('data-ace', '');
    }, scriptElemHandle);
  }
}
