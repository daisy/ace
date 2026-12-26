'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EpubParser } = require('./epub-parse');

if (process.env.JEST_TESTS) {
  require('@daisy/ace-logger').initLogger({ silent: true, fileName: 'epub-parse-test.log' });
}

// Synthetic, unzipped EPUB 3 packages written to a temp directory.

const dirs = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function write(root, relpath, text) {
  const file = path.join(root, relpath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function xhtml(title, ids) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head>`
    + `<body>${ids.map(id => `<p id="${id}">x</p>`).join('')}</body></html>`;
}

const NAV = '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
  + '<head><title>Contents</title></head><body><nav epub:type="toc"><ol>'
  + '<li><a href="c1.xhtml">One</a></li></ol></nav></body></html>';

function makeEpub(manifest, spine, files, metadata = '') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-epub-parse-'));
  dirs.push(root);
  write(root, 'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
    + '<rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  write(root, 'OEBPS/package.opf',
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">'
    + '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + '<dc:identifier id="uid">urn:uuid:00000000-0000-0000-0000-000000000000</dc:identifier>'
    + '<dc:title>Synthetic</dc:title><dc:language>en</dc:language>'
    + metadata + '</metadata>'
    + `<manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`);
  Object.keys(files).forEach((relpath) => write(root, `OEBPS/${relpath}`, files[relpath]));
  return root;
}

describe('EPUB 3 pagination source', () => {
  const sources = '<dc:source id="print">Print edition</dc:source>'
    + '<dc:source id="audio">Audio edition</dc:source>';

  async function parseSources(metadata) {
    const root = makeEpub(
      ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV, 'c1.xhtml': xhtml('One', []) },
      sources + metadata);

    const parser = new EpubParser();
    await parser.parse(root);
    return parser.metadata['dc:source'];
  }

  test('selects the refined source even when another source follows', async () => {
    const source = await parseSources('<meta property="source-of" refines="#print">pagination</meta>');
    expect(source).toBe('Print edition');
  });

  test('allows indentation around the pagination value', async () => {
    const source = await parseSources('<meta property="source-of" refines="#print">\n  pagination\n</meta>');
    expect(source).toBe('Print edition');
  });

  test('does not substitute an unrelated source for a missing target', async () => {
    const source = await parseSources('<meta property="source-of" refines="#missing">pagination</meta>');
    expect(source).toBeUndefined();
  });

  test('keeps the EPUB Accessibility 1.0 fallback without a refinement', async () => {
    const source = await parseSources('<meta property="dcterms:conformsTo">http://www.idpf.org/epub/a11y/accessibility-20170105.html#wcag-aa</meta>');
    expect(source).toBe('Audio edition');
  });
});

describe('EpubParser spine and manifest lookup', () => {
  test('resolves spine items through the manifest, in spine order', async () => {
    const root = makeEpub(
      [
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" media-overlay="mo1"/>',
        '<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="c3" href="c%203.xhtml" media-type="application/xhtml+xml"/>',
        // Duplicate id (invalid, but possible): the first item wins.
        '<item id="c2" href="duplicate.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="pic" href="pic.svg" media-type="image/svg+xml"/>',
        '<item id="mo1" href="c1.smil" media-type="application/smil+xml"/>',
        '<item id="img" href="img.png" media-type="image/png"/>',
      ],
      [
        '<itemref idref="nav"/>', '<itemref idref="c3"/>', '<itemref idref="c1"/>',
        '<itemref idref="c2"/>', '<itemref idref="pic"/>', '<itemref idref="missing"/>',
      ],
      {
        'nav.xhtml': NAV,
        'c1.xhtml': xhtml('One', ['a1', 'a2']),
        'c2.xhtml': xhtml('Two', ['b1']),
        'c 3.xhtml': xhtml('Three', []),
        'duplicate.xhtml': xhtml('Duplicate', []),
        'c1.smil': '<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body>'
          + '<par><text src="c1.xhtml#a1"/></par><par><text src="c1.xhtml#a2"/></par></body></smil>',
      });

    const parser = new EpubParser();
    await parser.parse(root);

    expect(parser.contentDocs.map(doc => [doc.relpath, doc.title])).toEqual([
      ['nav.xhtml', 'Contents'],
      ['c 3.xhtml', 'Three'],
      ['c1.xhtml', 'One'],
      ['c2.xhtml', 'Two'],
    ]);
    expect(parser.contentDocs[2].targetIDs.map(t => t.id)).toEqual(['a1', 'a2']);
    expect(parser.contentDocs[2].mediaOverlay.smilRelPath).toBe('c1.smil');
    expect(parser.contentDocs[2].mediaOverlay.smilRefs.map(ref => ref.src))
      .toEqual(['c1.xhtml#a1', 'c1.xhtml#a2']);
    expect(parser.contentDocs[3].mediaOverlay).toBeUndefined();
    expect(parser.navDoc.relpath).toBe('nav.xhtml');
    expect(parser.hasSVGContentDocuments).toBe(true);
  });

  test('parses a package with a large manifest in linear time', async () => {
    // Before #441 was fixed this package took about a minute to parse,
    // because each spine item ran its own XPath query over the manifest.
    const SPINE = 200;
    const IMAGES = 800;
    const manifest = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'];
    const spine = ['<itemref idref="nav"/>'];
    const files = { 'nav.xhtml': NAV };
    for (let i = 1; i <= SPINE; i++) {
      manifest.push(`<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="c${i}"/>`);
      files[`c${i}.xhtml`] = xhtml(`Chapter ${i}`, [`p${i}`]);
    }
    for (let i = 1; i <= IMAGES; i++) {
      manifest.push(`<item id="img${i}" href="img${i}.png" media-type="image/png"/>`);
    }
    const root = makeEpub(manifest, spine, files);

    const parser = new EpubParser();
    const started = Date.now();
    await parser.parse(root);
    const elapsed = Date.now() - started;

    expect(parser.contentDocs).toHaveLength(SPINE + 1);
    expect(parser.contentDocs[SPINE].relpath).toBe(`c${SPINE}.xhtml`);
    expect(elapsed).toBeLessThan(10000);
  });
});

describe('EpubParser path containment', () => {
  const cleanupFiles = [];
  afterAll(() => cleanupFiles.forEach((file) => fs.rmSync(file, { force: true })));

  function writeOutside(root, relpath, text) {
    const name = `${path.basename(root)}-${relpath}`;
    const file = path.join(root, '..', name);
    fs.writeFileSync(file, text);
    cleanupFiles.push(file);
    return `../../${name}`;
  }

  const NAV_ITEM = '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>';

  test('accepts spine items that are outside the OPF directory but inside the EPUB', async () => {
    const root = makeEpub(
      [NAV_ITEM, '<item id="shared" href="../shared.xhtml" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="shared"/>'],
      { 'nav.xhtml': NAV });
    write(root, 'shared.xhtml', xhtml('Shared', ['s1']));

    const parser = new EpubParser();
    await parser.parse(root);

    expect(parser.contentDocs.map(doc => [doc.relpath, doc.title])).toEqual([
      ['nav.xhtml', 'Contents'],
      ['../shared.xhtml', 'Shared'],
    ]);
    expect(parser.contentDocs[1].filepath).toBe(path.join(root, 'shared.xhtml'));
  });

  test('rejects spine item paths that escape the EPUB root', async () => {
    const root = makeEpub(
      [NAV_ITEM, '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV });
    const outside = writeOutside(root, 'escape.xhtml', xhtml('Escape', ['x1']));
    fs.writeFileSync(path.join(root, 'OEBPS/package.opf'),
      fs.readFileSync(path.join(root, 'OEBPS/package.opf'), 'utf8')
        .replace('href="c1.xhtml"', `href="${outside}"`));

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid spine item path/);
  });

  test('rejects percent-encoded spine item traversal', async () => {
    const root = makeEpub(
      [NAV_ITEM, '<item id="c1" href="%2e%2e%2f%2e%2e%2fescape.xhtml" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV });

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid spine item path/);
  });

  test('rejects absolute spine item paths', async () => {
    const root = makeEpub(
      [NAV_ITEM, '<item id="c1" href="/etc/passwd" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV });

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid spine item path/);
  });

  test('rejects spine item paths that are directories', async () => {
    const root = makeEpub(
      [NAV_ITEM, '<item id="c1" href="dir" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV });
    fs.mkdirSync(path.join(root, 'OEBPS/dir'), { recursive: true });

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid spine item path/);
  });

  test('rejects symlinks that point outside the EPUB root', async () => {
    if (process.platform === 'win32') return;
    const root = makeEpub(
      [NAV_ITEM, '<item id="c1" href="link.xhtml" media-type="application/xhtml+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV });
    const outside = writeOutside(root, 'symlink-target.xhtml', xhtml('Outside', ['o1']));
    fs.symlinkSync(path.resolve(root, 'OEBPS', outside), path.join(root, 'OEBPS/link.xhtml'));

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid spine item path/);
  });

  test('rejects navigation document paths that escape the EPUB root', async () => {
    const root = makeEpub(
      ['<item id="nav" href="../../escape.xhtml" media-type="application/xhtml+xml" properties="nav"/>'],
      [],
      {});

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid navigation document path/);
  });

  test('rejects media overlay paths that escape the EPUB root', async () => {
    const root = makeEpub(
      [NAV_ITEM,
        '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" media-overlay="mo1"/>',
        '<item id="mo1" href="../../escape.smil" media-type="application/smil+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      { 'nav.xhtml': NAV, 'c1.xhtml': xhtml('One', ['a1']) });

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid media overlay path/);
  });

  test('rejects package document paths that escape the EPUB root', async () => {
    const root = makeEpub([NAV_ITEM], ['<itemref idref="nav"/>'], { 'nav.xhtml': NAV });
    write(root, 'META-INF/container.xml',
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
      + '<rootfiles><rootfile full-path="../../escape.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');

    const parser = new EpubParser();
    await expect(parser.parse(root)).rejects.toThrow(/Invalid package document path/);
  });

  test('ignores SMIL references that escape the EPUB root', async () => {
    const root = makeEpub(
      [NAV_ITEM,
        '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" media-overlay="mo1"/>',
        '<item id="mo1" href="c1.smil" media-type="application/smil+xml"/>'],
      ['<itemref idref="nav"/>', '<itemref idref="c1"/>'],
      {
        'nav.xhtml': NAV,
        'c1.xhtml': xhtml('One', ['a1', 'a2']),
        'c1.smil': '<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body>'
          + '<par><text src="c1.xhtml#a1"/></par>'
          + '<par><text src="../../../../etc/passwd#x"/></par></body></smil>',
      });

    const parser = new EpubParser();
    await parser.parse(root);

    expect(parser.contentDocs[1].mediaOverlay.smilRefs.map(ref => ref.src)).toEqual(['c1.xhtml#a1']);
  });
});
