/**
 * @jest-environment @daisy/jest-env-puppeteer
 */
'use strict';

const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const generateHtmlReport = require('./generate-html-report');
const { localizer } = require('./l10n/localize');

test.each(['fr', 'de'])('filtering and resetting keep %s impact labels', async (lang) => {
  const impacts = ['critical', 'minor', 'moderate', 'serious'];
  const labels = require(`./l10n/locales/${lang}.json`);
  const assertions = [...impacts, null].map(impact => ({
    'earl:test': { 'earl:impact': impact, 'dct:title': impact ?? 'no-impact-rule', rulesetTags: ['wcag2a'], help: {} },
    'earl:result': { 'dct:description': 'Example' },
  }));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ace-report-filter-'));
  const page = await global.browser.newPage();
  const badges = () => page.$$eval('#violations-table tbody td:first-child span',
    spans => spans.map(span => [span.className, span.textContent]).sort());
  try {
    await new Promise(done => localizer.setCurrentLanguage(lang, done));
    const html = await generateHtmlReport({
      'earl:testSubject': {},
      assertions: [{ 'earl:testSubject': { url: 'chapter.xhtml' }, assertions }],
    });
    const file = path.join(dir, 'report.html');
    await fs.writeFile(file, html);
    await fs.cp(path.join(__dirname, 'report-template-assets'), path.join(dir, 'report-html-files'), { recursive: true });
    await page.goto(pathToFileURL(file).href);
    await page.waitForSelector('#violations-table_wrapper');
    const all = impacts.map(impact => [impact, labels[impact]]);
    expect(await badges()).toEqual([...all, ['null', '']].sort());
    await page.select('#filters select[name="impact"]', 'serious');
    expect(await badges()).toEqual([['serious', labels.serious]]);
    await page.click('#filters a');
    // When no localized label exists, retain the original raw impact on redraw.
    expect(await badges()).toEqual([...all, ['null', 'null']].sort());
  } finally {
    await page.close();
    await fs.rm(dir, { recursive: true, force: true });
    await new Promise(done => localizer.setCurrentLanguage(localizer.getDefaultLanguage(), done));
  }
});
