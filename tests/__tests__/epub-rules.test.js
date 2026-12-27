'use strict';

const fs = require('fs');
const path = require('path');
const tmp = require('tmp');

const runAce = require('../runAceJS');
const { findAssertionsForDoc } = require("../utils");

tmp.setGracefulCleanup();

let outdir;
let tmpdir;
let reportPath;

beforeEach(() => {
  outdir = tmp.dirSync({ prefix: 'ace_out_', unsafeCleanup: true });
  tmpdir = tmp.dirSync({ prefix: 'ace_tmp_', unsafeCleanup: true });
  reportPath = path.join(outdir.name, 'report.json');
});

afterEach(() => {
  outdir.removeCallback();
  tmpdir.removeCallback();
});


function ace(epub, options = {}) {
  return runAce(path.join(__dirname, epub), Object.assign({
    outdir: outdir.name,
    tmp: tmpdir.name,
    verbose: true,
    silent: true,
  }, options))
    .then(() => {
      expect(fs.existsSync(reportPath)).toBeTruthy();
      return JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    })
    .catch(err => console.log(err));
}

// yarn build && yarn test -t "nothing to report"
test('nothing to report', async () => {
  const report = await ace('../data/base-epub-30');
  expect(report['earl:result']['earl:outcome']).toEqual('pass');
});

describe('page list and TOC reading order', () => {

  test.each([
    ['in order', ['art.svg', 'art.svg#one', 'art.svg#two', 'content_001.xhtml'], true, 'utf8', null],
    ['UTF-16', ['art.svg#one', 'art.svg#two'], true, 'utf16le', null],
    ['reversed documents', ['content_001.xhtml', 'art.svg'], true, 'utf8', 'art.svg)'],
    ['reversed IDs', ['art.svg#two', 'art.svg#one'], true, 'utf8', 'art.svg#one)'],
    ['missing ID', ['art.svg#absent'], true, 'utf8', 'art.svg#absent [id!?]'],
    ['outside spine', ['art.svg'], false, 'utf8', 'art.svg [id!?]'],
  ])('TOC with stand-alone SVG: %s', async (_, hrefs, inSpine, encoding, error) => {
    const book = path.join(tmpdir.name, 'book');
    fs.cpSync(path.join(__dirname, '../data/base-epub-30'), book, { recursive: true });
    const file = (name) => path.join(book, 'EPUB', name);
    const opf = fs.readFileSync(file('package.opf'), 'utf8')
      .replace('</manifest>', '<item id="art" href="art.svg" media-type="image/svg+xml"/></manifest>')
      .replace('<spine>', inSpine ? '<spine><itemref idref="art"/>' : '<spine>');
    fs.writeFileSync(file('package.opf'), opf);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Art</title><g id="one"/><g id="two"/></svg>';
    fs.writeFileSync(file('art.svg'), encoding === 'utf16le' ? '\uFEFF' + svg : svg, encoding);
    const nav = fs.readFileSync(file('nav.xhtml'), 'utf8').replace(/<ol>[\s\S]*?<\/ol>/,
      '<ol>' + hrefs.map((href) => '<li><a href="' + href + '">' + href + '</a></li>').join('') + '</ol>');
    fs.writeFileSync(file('nav.xhtml'), nav);

    const report = await ace(path.relative(__dirname, book));
    const order = (findAssertionsForDoc(report, '/EPUB/nav.xhtml') || [])
      .filter((a) => a['earl:test']['dct:title'] === 'epub-toc-order');
    expect(order).toHaveLength(error ? 1 : 0);
    if (error) expect(order[0]['earl:test']['dct:description']).toContain(error);
    expect(!!report.properties.hasSVGContentDocuments).toBe(inSpine);
    expect(findAssertionsForDoc(report, 'art.svg')).toBeUndefined();
  });

  test('minor missing page break for a page list item', async () => {
  const report = await ace('../data/epubrules-pagelist-missing-pagebreak-target');
  // console.log(JSON.stringify(report, null, 4));
  expect(report['earl:result']['earl:outcome']).toEqual('fail');
  const assertions = findAssertionsForDoc(report, '/EPUB/nav.xhtml');
  // console.log(JSON.stringify(assertions, null, 4));
  expect(assertions).toEqual(expect.arrayContaining([

    expect.objectContaining({
  'earl:test': expect.objectContaining({
  'dct:title': 'epub-pagelist-broken',
  "earl:impact": "minor",
  "dct:description": expect.stringMatching(/.+content_001\.xhtml#p1.+/),
  }),
  }),

  ]));
  });

  test('TOC correctly ordered PASS but missing page list item for a page break', async () => {
    const report = await ace('../data/epubrules-pagelist-missing-pagebreak');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, '/EPUB/nav.xhtml');
    // console.log(JSON.stringify(assertions, null, 4));
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-missing-pagebreak',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_001\.xhtml#p2.+/),
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-missing-pagebreak',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_002\.xhtml#p3.+/),
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-missing-pagebreak',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_002\.xhtml#p5.+/),
        }),
      }),
    ]));
  });
  test('page list and TOC correctly ordered PASS, but SMIL missing pagebreak epub:type', async () => {
    const report = await ace('../data/epubrules-pagelist-smil-pagebreak');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions1 = findAssertionsForDoc(report, 'content_001.smil');
    // console.log(JSON.stringify(assertions1, null, 4));
    expect(assertions1).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-mediaoverlays',
        }),
      }),
    ]));
    const assertions2 = findAssertionsForDoc(report, 'content_002.smil');
    // console.log(JSON.stringify(assertions2, null, 4));
    expect(assertions2).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-mediaoverlays',
        }),
      }),
    ]));
  });
  test('page list and TOC correctly ordered PASS', async () => {
    const report = await ace('../data/epubrules-pagelist-toc-order-pass');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
  });
  test('page list and TOC correctly ordered PASS FXL', async () => {
    const report = await ace('../data/epubrules-pagelist-toc-order-pass-FXL');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
  });
  test('page list and TOC (ordered) FAIL, with missing pagebreak references', async () => {
    const report = await ace('../data/epubrules-pagelist-toc-order-fail');
    // console.log(JSON.stringify(report, null, 4));
    const assertions = findAssertionsForDoc(report, '/EPUB/nav.xhtml');
    // console.log(JSON.stringify(assertions, null, 4));
    expect(assertions).toEqual(expect.arrayContaining([
      // expect.objectContaining({
      //   'earl:test': expect.objectContaining({
      //     'dct:title': 'epub-pagelist-broken',
      //     "earl:impact": "minor",
      //     "dct:description": expect.stringMatching(/.+content_002\.xhtml#p7 \[epub:type="pagebreak"!\?\].+/),
      //   }),
      // }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-broken',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_002\.xhtml#p8 \[id!\?\].+/),
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-pagelist-missing-pagebreak',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_002\.xhtml#p6.+/),
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-toc-order',
          "earl:impact": "serious",
          "dct:description": expect.stringMatching(/.+content_001\.xhtml.+/),
        }),
      }),
    ]));
    const assertions2 = findAssertionsForDoc(report, 'nav.xhtml');
    // console.log(JSON.stringify(assertions2, null, 4));
    expect(assertions2).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-type-has-matching-role',
        }),
      }),
    ]));
    const assertions3 = findAssertionsForDoc(report, 'content_002.xhtml');
    // console.log(JSON.stringify(assertions3, null, 4));
    expect(assertions3).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:result': expect.objectContaining({
          "earl:pointer": expect.objectContaining({
            'css': expect.arrayContaining(["#p6"]),
          }),
        }),
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-type-has-matching-role',
          "earl:impact": "moderate",
        }),
      }),
    ]));
    expect(assertions3).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:result': expect.objectContaining({
          "earl:pointer": expect.objectContaining({
            'css': expect.not.arrayContaining(["#p7"]),
          }),
        }),
      }),
    ]));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
  });
});

describe('page list and breaks', () => {
  test('page list correctly sourced', async () => {
    const report = await ace('../data/epubrules-pagelist');
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
  });
  test('page list correctly sourced using new metadata', async () => {
    const report = await ace('../data/epubrules-pagelist-newsource');
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
  });
});

describe('page list and breaks FXL', () => {
  test('page list correctly sourced FXL', async () => {
    const report = await ace('../data/epubrules-pagelist-FXL');
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
  });
});

describe('package lang', () => {
  test('xml:lang is present in OPF', async () => {
    const report = await ace('../data/epubrules-package-lang');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'epub-lang',
        }),
      }),
    ]));
  });
});

describe('accessibility metadata', () => {

  test('accessibilityAPI and accessibilityControl metadata are ignored when present', async () => {
    const report = await ace('../data/epubrules-metadata-accessibilityAPI_Control-present');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
    expect(report['a11y-metadata']['missing']).toEqual([
      "a11y:certifierReport"
    ]);
    expect(report['a11y-metadata']['present']).toEqual([
      "schema:accessMode",
      "schema:accessibilityFeature",
      "schema:accessibilityHazard",
      "schema:accessibilitySummary",
      "schema:accessModeSufficient",
      "schema:accessibilityAPI",
      "schema:accessibilityControl",
      "a11y:certifiedBy",
      "a11y:certifierCredential",
      "dcterms:conformsTo"
    ]);
    expect(report['earl:testSubject']['metadata']).toEqual({
      "dc:title": "Minimal EPUB 3.0",
      "dc:language": "en",
      "a11y:certifiedBy": "Benetech",
      "dc:identifier": "NOID",
      "dcterms:modified": "2017-01-01T00:00:01Z",
      "schema:accessMode": "textual",
      "schema:accessibilityFeature": ["structuralNavigation", "ARIA"],
      "schema:accessibilityHazard": "noFlashingHazard",
      "schema:accessibilitySummary": "everything OK!",
      "schema:accessModeSufficient": "visual,textual",
      "schema:accessibilityControl": "fullKeyboardControl",
      "schema:accessibilityAPI": "AndroidAcessibility",
      // "dc:source": "print-source",
      "dcterms:conformsTo": ["EPUB-A11Y-11_WCAG-21-AA","EPUB-A11Y-11_WCAG-20-A"]
    });
    expect(report['earl:testSubject']['links']).toEqual({
      "a11y:certifierCredential": "http://GCA",
      "dcterms:conformsTo": "xxhttp://www.idpf.org/epub/a11y/accessibility-20170105.html#wcag-aa",
    });
  });
  test('accessibilityAPI and accessibilityControl metadata are ignored when missing', async () => {
    const report = await ace('../data/epubrules-metadata-accessibilityAPI_Control-missing');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
    expect(report['a11y-metadata']['missing']).toEqual([]);
    expect(report['a11y-metadata']['present']).toEqual([
      "schema:accessMode",
      "schema:accessibilityFeature",
      "schema:accessibilityHazard",
      "schema:accessibilitySummary",
      "schema:accessModeSufficient",
      "a11y:certifiedBy",
      "a11y:certifierCredential",
      "a11y:certifierReport",
      "dcterms:conformsTo"
    ]);
    expect(report['earl:testSubject']['metadata']).toEqual({
      "dc:title": "Minimal EPUB 3.0",
      "dc:language": "en",
      "dc:identifier": "NOID",
      "dcterms:modified": "2017-01-01T00:00:01Z",
      "schema:accessMode": "textual",
      "schema:accessibilityFeature": "ARIA",
      "schema:accessibilityHazard": "noFlashingHazard",
      "schema:accessibilitySummary": "everything OK!",
      "schema:accessModeSufficient": "visual,textual",
      "a11y:certifiedBy": "CERTBY",
      "a11y:certifierCredential": "CERTCRED",
      "dcterms:conformsTo": [
          "EPUB-A11Y-11_WCAG-21-A",
          "EPUB-A11Y-11_WCAG-20-AA"
      ],
      "dc:source": "print-source"
    });
    expect(report['earl:testSubject']['links']).toEqual({
      "a11y:certifierReport": "http://www.example.com/report.html",
      "dcterms:conformsTo": [
          "http://www.idpf.org/epub/a11y/accessibility-20170105.html#wcag-aa",
          "http://other.com/dummy"
      ]
    });
  });

  // duplicate, see below
  // test('missing metadata is reported', async () => {
  //   const report = await ace('../data/epubrules-metadata');
  //   expect(report['earl:result']['earl:outcome']).toEqual('fail');
  //   const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
  //   expect(assertions).toEqual(expect.arrayContaining([
  //     expect.objectContaining({
  //       'earl:test': expect.objectContaining({
  //         'dct:title': 'metadata-accessibilitysummary',
  //       }),
  //     }),
  //   ]));
  // });
  // test('incorrect metadata value is reported', async () => {
  //   const report = await ace('../data/epubrules-metadata');
  //   expect(report['earl:result']['earl:outcome']).toEqual('fail');
  //   const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
  //   expect(assertions).toEqual(expect.arrayContaining([
  //     expect.objectContaining({
  //       'earl:test': expect.objectContaining({
  //         'dct:title': 'metadata-accessmode-invalid',
  //       }),
  //     }),
  //   ]));
  // });
  test('accessmode and accessibilitysummary metadata are incorrect', async () => {
    const report = await ace('../data/epubrules-metadata');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    // console.log(JSON.stringify(assertions, null, 4))
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          "earl:impact": "minor",
          'dct:title': 'metadata-accessmode-invalid',
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          "earl:impact": "serious",
          'dct:title': 'metadata-accessibilityfeature',
        }),
      }),
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          "earl:impact": "moderate",
          'dct:title': 'metadata-conformsto-invalid',
        }),
      }),
      expect.objectContaining({
        'earl:result': expect.objectContaining({
          'dct:description': "Publications should declare the 'schema:accessibilitySummary' metadata",
        }),
        'earl:test': expect.objectContaining({
          "earl:impact": "moderate",
          'dct:title': 'metadata-accessibilitysummary',
        }),
      }),
    ]));
  });
  test('accessModeSufficient metadata is missing', async () => {
    const report = await ace('../data/epubrules-metadata-accessModeSufficient-missing');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessmodesufficient',
        }),
      }),
    ]));
  });
  test('accessModeSufficient metadata is valid', async () => {
    const report = await ace('../data/epubrules-metadata-accessModeSufficient-valid');
    expect(report['earl:result']['earl:outcome']).toEqual('pass');
    // const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    // expect(assertions).not.toEqual(expect.arrayContaining([
    //   expect.objectContaining({
    //     'earl:test': expect.objectContaining({
    //       'dct:title': 'metadata-accessmodesufficient-invalid',
    //     }),
    //   }),
    // ]));
  });
  test('accessModeSufficient metadata invalid separator', async () => {
    const report = await ace('../data/epubrules-metadata-accessModeSufficient-invalid-separator');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessmodesufficient-invalid',
        }),
      }),
    ]));
  });
  test('accessModeSufficient metadata invalid item', async () => {
    const report = await ace('../data/epubrules-metadata-accessModeSufficient-invalid-item');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessmodesufficient-invalid',
        }),
      }),
    ]));
  });
  test('accessibilityHazard none unknown negatives', async () => {
    const report = await ace('../data/epubrules-metadata-accessibilityHazard-none-unknown-negatives');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityhazard-invalid',
        }),
      }),
    ]));
  });
  test('accessibilityFeature none unknown', async () => {
    const report = await ace('../data/epubrules-metadata-accessibilityFeature-none-unknown');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityfeature-invalid',
        }),
      }),
    ]));
  });
  test('accessibilityFeature case-sensitivity', async () => {
    const report = await ace('../data/epubrules-metadata-accessibilityFeature-case-sensitive');
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityfeature-invalid',
        }),
      }),
    ]));
  });

  test('`pageNavigation` is declared as a feature but the Nav Doc has no page list', async () => {
    const report = await ace('../data/epubrules-metadata-pageNavigation-nopagelist');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityFeature-printPageNumbers-nopagelist',
        }),
      }),
    ]));
  });

  test('`printPageNumbers` is declared as a feature but the publication content has no page breaks', async () => {
    const report = await ace('../data/epubrules-metadata-printPageNumbers-nopagelist');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityFeature-printPageNumbers-nopagebreaks',
        }),
      }),
    ]));
  });
  test('`pageBreakMarkers` is declared as a feature but the publication content has no page breaks', async () => {
    const report = await ace('../data/epubrules-metadata-pageBreakMarkers-nopagelist');
    // console.log(JSON.stringify(report, null, 4));
    expect(report['earl:result']['earl:outcome']).toEqual('fail');
    const assertions = findAssertionsForDoc(report, 'EPUB/package.opf');
    expect(assertions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'earl:test': expect.objectContaining({
          'dct:title': 'metadata-accessibilityFeature-printPageNumbers-nopagebreaks',
        }),
      }),
    ]));
  });
});
