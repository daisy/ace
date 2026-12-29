/**
 * @jest-environment @daisy/jest-env-puppeteer
 */
'use strict';

const fs = require('fs');
const path = require('path');
const generateHtmlReport = require('./generate-html-report');

function violation(rule, impact, ruleset) {
  return {
    'earl:test': { 'dct:title': rule, 'earl:impact': impact, rulesetTags: [ruleset], help: {} },
    'earl:result': { 'dct:description': 'Example' },
  };
}

function report(metadata = []) {
  return generateHtmlReport({
    'earl:testSubject': {},
    assertions: [
      {
        'earl:testSubject': { url: 'package.opf' },
        assertions: [...metadata, violation('toc-order', 'moderate', 'EPUB')],
      },
      {
        'earl:testSubject': { url: 'chapter.xhtml' },
        assertions: [violation('image-alt', 'critical', 'wcag2a')],
      },
    ],
  });
}

test('the metadata link and rule group are absent without metadata violations', async () => {
  const html = await report();
  expect(html).not.toContain('id="metadata-violations"');
  expect(html).not.toContain('value="metadata-*"');
});

test('the metadata link clears other filters and selects all metadata rules', async () => {
  let html = await report([
    violation('metadata-accessmode', 'serious', 'EPUB'),
    violation('metadata-accessibilityfeature', 'moderate', 'EPUB'),
  ]);
  // Load the report's bundled scripts and styles without a web server.
  const assets = path.join(__dirname, 'report-template-assets');
  for (const file of fs.readdirSync(assets)) {
    const type = file.endsWith('.js') ? 'text/javascript' : 'text/css';
    const data = fs.readFileSync(path.join(assets, file), 'base64');
    html = html.replaceAll(`report-html-files/${file}`, `data:${type};base64,${data}`);
  }
  const page = await global.browser.newPage();
  const rules = () => page.$$eval('#violations-table tbody td:nth-child(3)',
    cells => cells.map(cell => cell.firstChild.textContent).sort());
  try {
    await page.setContent(html);
    await page.waitForSelector('#violations-table_wrapper');
    await page.select('select[name="file"]', 'chapter.xhtml');
    expect(await rules()).toEqual(['image-alt']);

    await page.click('#nav-metadata');
    await page.focus('#metadata-violations');
    await page.keyboard.press('Enter');
    expect(await page.$eval('#violations', el => el.classList.contains('active'))).toBe(true);
    expect(await page.evaluate(() => [document.activeElement.name, document.activeElement.value]))
      .toEqual(['rule', 'metadata-*']);
    expect(await rules()).toEqual(['metadata-accessibilityfeature', 'metadata-accessmode']);

    await page.select('select[name="rule"]', 'metadata-accessmode');
    expect(await rules()).toEqual(['metadata-accessmode']);
    await page.click('#filters a');
    expect(await rules()).toHaveLength(4);
  } finally {
    await page.close();
  }
});
