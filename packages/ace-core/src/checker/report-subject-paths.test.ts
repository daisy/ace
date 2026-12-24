import fs from 'node:fs';
import path from 'node:path';

import { initLogger } from '@daisy/ace-logger';
import { builders, Report, type AssertionJson, type ReportJson } from '@daisy/ace-report';
import { axe2ace, type AxeResults } from '@daisy/ace-report-axe';
import { EPUB } from '@daisy/epub-utils';
import tmp, { type DirResult } from 'tmp';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { check } from './checker-epub.js';

if (process.env.JEST_TESTS) {
  initLogger({
    silent: true,
    fileName: 'epub-report-subject-test.log',
  });
}

// Synthetic, unpacked EPUB: the two chapters deliberately have the same basename.
function makeBook(directory: string): void {
  const files: Record<string, string> = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
      <rootfiles><rootfile full-path="OPS/Book/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`,
    'OPS/Book/package.opf': `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:identifier id="id">synthetic-report-paths</dc:identifier><dc:title>Report paths</dc:title><dc:language>en</dc:language>
        <link rel="alternate" href="https://example.org/catalog#record"/>
      </metadata>
      <manifest>
        <item id="nav" href="../nav%20folder/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="one" href="text/Chapter%20one.xhtml" media-type="application/xhtml+xml"/>
        <item id="two" href="../other/Chapter%20one.xhtml" media-type="application/xhtml+xml"/>
        <item id="pages" href="text/pages.xhtml" media-type="application/xhtml+xml" media-overlay="sync"/>
        <item id="hash" href="text/part%231.xhtml" media-type="application/xhtml+xml"/>
        <item id="percent" href="text/part%25231%20space.xhtml" media-type="application/xhtml+xml"/>
        <item id="sync" href="../overlays/sync.smil" media-type="application/smil+xml"/>
      </manifest><spine><itemref idref="one"/><itemref idref="two"/><itemref idref="pages"/><itemref idref="hash"/><itemref idref="percent"/></spine>
    </package>`,
    'OPS/nav folder/nav.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
      <head><title>Navigation</title></head><body>
        <nav epub:type="toc"><ol>
          <li><a href="../Book/text/Chapter%20one.xhtml#section-1">One</a></li>
          <li><a href="../other/Chapter%20one.xhtml#section-2">Two</a></li>
        </ol></nav>
      </body></html>`,
    'OPS/Book/text/Chapter one.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>First chapter</title></head><body><h1 id="section-1">One</h1><span id="page1" role="doc-pagebreak">1</span></body>
    </html>`,
    'OPS/other/Chapter one.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Second chapter</title></head><body><h1 id="section-2">Two</h1></body>
    </html>`,
    'OPS/Book/text/pages.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Pages</title></head><body><span id="page1" role="doc-pagebreak">1</span></body>
    </html>`,
    'OPS/Book/text/part#1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Hash filename</title></head><body><h1 id="section-hash">Hash</h1></body>
    </html>`,
    'OPS/Book/text/part%231 space.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Percent filename</title></head><body><h1 id="section-percent">Percent</h1></body>
    </html>`,
    'OPS/overlays/sync.smil': `<smil xmlns="http://www.w3.org/ns/SMIL"><body><seq><par>
      <text src="../Book/text/pages.xhtml#page1"/>
    </par></seq></body></smil>`,
  };
  Object.keys(files).forEach((name) => {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, files[name]);
  });
}

function axeViolation(): AxeResults {
  return {
    violations: [
      {
        id: 'document-title',
        impact: 'serious',
        description: 'Synthetic title check',
        help: 'Add a title',
        tags: ['wcag2a'],
        nodes: [
          {
            failureSummary: 'Fix all of the following:\nSynthetic issue',
            html: '<h1>One</h1>',
            target: ['#section-1'],
            targetCFI: ['/4/2[section-1]'],
            any: [],
            all: [],
          },
        ],
      },
    ],
  };
}

function findAssertionsForDoc(report: ReportJson, url: string): AssertionJson[] {
  const found: AssertionJson[] = [];
  const visit = (assertion: AssertionJson): void => {
    if (assertion['earl:testSubject']?.url === url) {
      found.push(...(assertion.assertions ?? [assertion]));
      return;
    }
    for (const child of assertion.assertions ?? []) {
      visit(child);
    }
  };
  for (const assertion of report.assertions ?? []) {
    visit(assertion);
  }
  return found;
}

describe('EPUB-internal report subjects', () => {
  let directory: DirResult;
  let epub: EPUB;

  beforeAll(async () => {
    directory = tmp.dirSync({ prefix: 'ace_report_paths_', unsafeCleanup: true });
    makeBook(directory.name);
    epub = new EPUB(directory.name);
    await epub.extract();
    await epub.parse();
  });

  afterAll(() => directory.removeCallback());

  test('adds archive URLs alongside the exact legacy EPUB and aXe subjects', async () => {
    const report = await new Report(epub).init();
    const checked = await check(epub, report);
    report.addAssertions(checked.assertion.build());
    for (const doc of epub.contentDocs) {
      report.addAssertions(await axe2ace(doc, axeViolation()));
    }

    const emitted = JSON.parse(JSON.stringify(report.json)) as ReportJson;
    const assertions = emitted.assertions ?? [];
    const basedir = epub.basedir as string;
    const legacyNavUrl = '/' + path.join('OPS', 'nav folder', 'nav.xhtml');
    const axeNavUrl = '../nav folder/nav.xhtml';
    const archiveNavUrl = 'OPS/nav%20folder/nav.xhtml';
    const expectedSubjects = [
      [legacyNavUrl, archiveNavUrl],
      ['../overlays/sync.smil', 'OPS/overlays/sync.smil'],
      [path.join('OPS', 'Book', 'package.opf'), 'OPS/Book/package.opf', 'Report paths'],
      ['text/Chapter one.xhtml', 'OPS/Book/text/Chapter%20one.xhtml', 'First chapter'],
      ['../other/Chapter one.xhtml', 'OPS/other/Chapter%20one.xhtml', 'Second chapter'],
      ['text/pages.xhtml', 'OPS/Book/text/pages.xhtml', 'Pages'],
      ['text/part#1.xhtml', 'OPS/Book/text/part%231.xhtml', 'Hash filename'],
      ['text/part%231 space.xhtml', 'OPS/Book/text/part%25231%20space.xhtml', 'Percent filename'],
      [axeNavUrl, archiveNavUrl, 'Navigation'],
    ].map(([url, urlRelativeToContainerRoot, title]) => ({
      url,
      urlRelativeToContainerRoot,
      ...(title ? { 'dct:title': title } : {}),
    }));
    const subjects = assertions.map((assertion) => assertion['earl:testSubject']);
    expect(subjects).toStrictEqual(expectedSubjects);
    const urls = subjects.map((subject) => subject?.urlRelativeToContainerRoot ?? '');
    for (const url of urls) {
      expect(url).not.toMatch(/^(\/|[a-z]+:)|\\/i);
      const resolved = new URL(url, 'https://archive.invalid/');
      expect(resolved.origin).toBe('https://archive.invalid');
      expect(resolved.hash).toBe(''); // A literal # in a filename is not a URI fragment.
      const entry = path.join(basedir, decodeURIComponent(resolved.pathname.slice(1)));
      expect(fs.statSync(entry).isFile()).toBe(true);
    }
    // OPF-relative addressing remains available for navigation checks and diagnostics.
    expect(epub.contentDocs[0].relpath).toBe('text/Chapter one.xhtml');
    expect(epub.navDoc.tocHrefs).toEqual([
      '../Book/text/Chapter one.xhtml#section-1',
      '../other/Chapter one.xhtml#section-2',
    ]);
    const publication = emitted['earl:testSubject'];
    expect(publication?.url).toBe(epub.path);
    expect(publication?.links?.alternate).toBe('https://example.org/catalog#record');
    expect(publication).not.toHaveProperty('urlRelativeToContainerRoot');

    const navAssertions = findAssertionsForDoc(emitted, legacyNavUrl);
    expect(navAssertions.map((assertion) => assertion['earl:test']?.['dct:title'])).toEqual([
      'epub-pagelist-missing-pagebreak',
      'epub-pagelist-missing-pagebreak',
    ]);
    const axeNavAssertions = findAssertionsForDoc(emitted, axeNavUrl);
    expect(axeNavAssertions.map((assertion) => assertion['earl:test']?.['dct:title'])).toEqual([
      'document-title',
    ]);
    const withFragment = new URL(urls[6] + '#section-hash', 'https://archive.invalid/');
    expect(withFragment.hash).toBe('#section-hash');
    expect(decodeURIComponent(withFragment.pathname)).toBe('/OPS/Book/text/part#1.xhtml');
  });

  test.each([
    ['hash', 3],
    ['literal percent escape and space', 4],
  ])('resolves a filename containing %s to the actual EPUB entry', async (name, index) => {
    const doc = epub.contentDocs[index];
    const assertion = await axe2ace(doc, axeViolation());
    const subject = assertion['earl:testSubject'];
    expect(subject?.url).toBe(doc.relpath);
    const resolved = new URL(subject?.urlRelativeToContainerRoot ?? '', 'https://archive.invalid/');
    expect(resolved.hash).toBe('');
    const file = path.join(epub.basedir as string, decodeURIComponent(resolved.pathname.slice(1)));
    expect(file).toBe(doc.filepath);
    expect(fs.statSync(file).isFile()).toBe(true);
  });

  test('keeps external and fallback subjects and aXe pointers unchanged', async () => {
    const url = 'https://example.org/chapter%20one.xhtml#section-1';
    expect(
      new builders.AssertionBuilder().withTestSubject(url).build()['earl:testSubject'],
    ).toStrictEqual({ url });
    for (const reference of [url, 'text/chapter%20one.xhtml#section-1']) {
      const legacyItem = { relpath: reference, src: reference, title: '' };
      const legacy = await axe2ace(legacyItem, axeViolation());
      expect(legacy['earl:testSubject']).toStrictEqual({ url: reference });
    }
    const assertion = await axe2ace(epub.contentDocs[0], axeViolation());
    expect(assertion.assertions?.[0]['earl:result']?.['earl:pointer']).toEqual({
      css: ['#section-1'],
      cfi: ['/4/2[section-1]'],
    });
  });
});
