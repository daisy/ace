import type { Page } from 'puppeteer-core';

export async function addScripts(paths: readonly string[], page: Page): Promise<string[]> {
  const failed: string[] = [];
  for (const path of paths) {
    try {
      const scriptElemHandle = await page.addScriptTag({ path });
      await page.evaluate((scriptElem) => {
        scriptElem.setAttribute('data-ace', '');
      }, scriptElemHandle);
    } catch (err) {
      console.log(err);
      failed.push(path);
      continue;
    }
  }
  return failed;
}

export async function addScriptContents(
  contents: readonly string[],
  page: Page,
): Promise<string[]> {
  const failed: string[] = [];
  for (const content of contents) {
    try {
      const scriptElemHandle = await page.addScriptTag({ content });
      await page.evaluate((scriptElem) => {
        scriptElem.setAttribute('data-ace', '');
      }, scriptElemHandle);
    } catch (err) {
      console.log(err);
      failed.push(content);
      continue;
    }
  }
  return failed;
}
