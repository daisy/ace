import path from 'node:path';

import { config } from '@daisy/ace-config';
import pkg from '@daisy/ace-meta/package.json' with { type: 'json' };

import type { A11yMetadataAnalysis } from './analyze-a11y-metadata.js';
import defaults from './defaults.json' with { type: 'json' };
import { localizer } from './l10n/localize.js';

const reportConfig = config.get('report', defaults.report);

/** A single metadata/link value, or several of them when a name is repeated. */
export type MetadataValue = string | string[];
/** Metadata and link maps are keyed by name (e.g. "dc:title", "dcterms:conformsTo"). */
export type Metadata = Record<string, MetadataValue>;

/** The overall outcome of a report or assertion. */
export type Outcome = 'pass' | 'fail';

/** A location in the EPUB, as a CFI and/or CSS selector. */
export interface EarlPointer {
  cfi?: string | string[] | undefined;
  css?: string | string[] | undefined;
}

/** The result of an assertion. */
export interface ResultJson {
  'earl:outcome': Outcome;
  'dct:description'?: string | undefined;
  html?: string | undefined;
  'earl:pointer'?: EarlPointer | undefined;
}

/** References describing a test and how to fix the corresponding issue. */
export interface HelpInfo {
  url: string;
  'dct:title': string;
  'dct:description': string;
}

/** The test an assertion refers to. */
export interface TestJson {
  'earl:impact'?: string | undefined;
  'dct:title'?: string | undefined;
  'dct:description'?: string | undefined;
  help?: HelpInfo | undefined;
  rulesetTags?: string[] | undefined;
}

/** The subject of a report or assertion (i.e. the tested EPUB document). */
export interface TestSubject {
  url: string;
  urlRelativeToContainerRoot?: string;
  'dct:title'?: string | undefined;
  'dct:identifier'?: string | undefined;
  metadata?: Metadata | null | undefined;
  links?: Metadata | null | undefined;
  epubVersion?: string | undefined;
}

/** An EARL assertion, as produced by Ace and the underlying HTML checker. */
export interface AssertionJson {
  '@type'?: string | undefined;
  'earl:assertedBy'?: string | undefined;
  'earl:mode'?: string | undefined;
  'earl:result'?: ResultJson | undefined;
  'earl:test'?: TestJson | undefined;
  'earl:testSubject'?: TestSubject | undefined;
  assertions?: AssertionJson[] | undefined;
  [key: string]: unknown;
}

/** An image in the EPUB, as collected by Ace for the HTML report. */
export interface ImageData {
  src: string;
  path?: string | undefined;
  alt?: string | undefined;
  describedby?: string | undefined;
  figcaption?: string | undefined;
  role?: string | undefined;
  [key: string]: unknown;
}

/** An iframe in the EPUB, as collected by Ace for the HTML report. */
export interface ContentData {
  path?: string | undefined;
  [key: string]: unknown;
}

/** The data section of a report, populated with per-document inspection data. */
export interface ReportData {
  images?: ImageData[] | undefined;
  iframes?: ContentData[] | undefined;
  [key: string]: unknown;
}

/** The outlines section of a report. */
export interface Outlines {
  toc?: string | undefined;
  headings?: string | undefined;
  html?: string | undefined;
}

/** The software that generated the report. */
export interface AssertedBy {
  '@type': 'earl:software';
  'doap:name': string;
  'doap:description': string;
  'doap:homepage': string;
  'doap:created': string;
  'doap:release': { 'doap:revision': string };
  'doap:shortdesc'?: string | undefined;
}

/** The JSON representation of an Ace report. */
export interface ReportJson {
  '@type': 'earl:report';
  '@context': string;
  'dct:title': string;
  'dct:description': string;
  'dct:date': string;
  'earl:assertedBy': AssertedBy;
  outlines: Outlines;
  data: ReportData;
  properties: Record<string, boolean>;
  'a11y-metadata'?: A11yMetadataAnalysis | undefined;
  assertions?: AssertionJson[] | undefined;
  'earl:result'?: ResultJson | undefined;
  'earl:testSubject'?: TestSubject | undefined;
}

interface AssertionList {
  assertions?: AssertionJson[] | undefined;
  'earl:result'?: ResultJson | undefined;
}

export type AssertionInput = AssertionJson | AssertionJson[];
export type ReportProperties = Record<string, unknown>;

function calculateResult(assertions: AssertionJson[]): ResultJson {
  let outcome: Outcome = 'pass';
  for (const assertion of assertions) {
    const result = assertion['earl:result'];
    if ('earl:result' in assertion && result?.['earl:outcome'] === 'fail') {
      outcome = 'fail';
    }
  }
  return new ResultBuilder(outcome).build();
}

// add an assertion and recalc the top-level result
function withAssertions<T extends AssertionList>(obj: T, assertions: AssertionInput): T {
  const existing = obj.assertions ?? [];
  const added = Array.isArray(assertions) ? assertions : [assertions];
  // TODO: merge assertions with same subject (e.g. NavDoc HTML which can be Axe or Ace -generated)
  const merged = existing.concat(added);
  obj.assertions = merged;
  obj['earl:result'] = calculateResult(merged);
  return obj;
}

function withTestSubject(
  obj: { 'earl:testSubject'?: TestSubject | undefined },
  url: string,
  title: string = '',
  version: unknown = '',
  identifier: string = '',
  metadata: Metadata | null = null,
  links: Metadata | null = null,
): void {
  const testSubject: TestSubject = { url };
  if (title.length > 0) testSubject['dct:title'] = title;
  if (identifier.length > 0) testSubject['dct:identifier'] = identifier;
  if (metadata) testSubject.metadata = metadata;
  if (links) testSubject.links = links;
  if (version && typeof version === 'string' && version.length > 0) {
    testSubject.epubVersion = version;
  }
  obj['earl:testSubject'] = testSubject;
}

export class AssertionBuilder {
  private readonly _json: AssertionJson;

  constructor() {
    this._json = { '@type': 'earl:assertion' };
    const result = new ResultBuilder('pass').build();
    this.withResult(result); // default result until we know more
  }

  build(): AssertionJson {
    return this._json;
  }

  withAssertedBy(assertor: string): this {
    this._json['earl:assertedBy'] = assertor;
    return this;
  }

  withAssertions(assertions: AssertionInput): this {
    withAssertions(this._json, assertions);
    return this;
  }

  withMode(mode: string): this {
    this._json['earl:mode'] = mode;
    return this;
  }

  withResult(result: ResultJson): this {
    this._json['earl:result'] = result;
    return this;
  }

  withSubAssertions(): this {
    this._json.assertions = this._json.assertions ?? [];
    return this;
  }

  withTest(test: TestJson): this {
    this._json['earl:test'] = test;
    return this;
  }

  withTestSubject(url: string, title?: string, archivePath?: string): this {
    withTestSubject(this._json, url, title);
    if (
      archivePath &&
      !path.isAbsolute(archivePath) &&
      archivePath !== '..' &&
      !archivePath.startsWith('../') &&
      !archivePath.startsWith('..\\')
    ) {
      // The parser supplies a decoded filesystem path from the container root.
      // Encode each segment so literal # and % characters stay in the filename.
      this._json['earl:testSubject']!.urlRelativeToContainerRoot = archivePath
        .replace(/\\/g, '/')
        .split('/')
        .map(encodeURIComponent)
        .join('/');
    }
    return this;
  }
}

export class ReportBuilder {
  outdir: string | undefined = undefined;
  private readonly _json: ReportJson;

  constructor(
    title: unknown = localizer.localize('report-title'),
    description: unknown = localizer.localize('report-desc'),
  ) {
    this._json = {
      '@type': 'earl:report',
      '@context': 'http://daisy.github.io/ace/ace-report-1.0.jsonld',
      'dct:title': !title ? '' : String(title as string),
      'dct:description': !description ? '' : String(description as string),
      'dct:date': new Date().toLocaleString(),
      'earl:assertedBy': {
        '@type': 'earl:software',
        'doap:name': 'DAISY Ace',
        // "doap:shortdesc": "Ace App (GUI) vx.x.x",
        'doap:description': localizer.localize('ace-description'),
        'doap:homepage': 'http://daisy.github.io/ace',
        'doap:created': '2017-07-01', // TODO is this date correct?
        'doap:release': { 'doap:revision': pkg.version },
      },
      outlines: {},
      data: {},
      properties: {},
    };
    const guiLauncher = process.env.ACE_APP_GUI_LAUNCHER;
    if (guiLauncher) {
      this._json['earl:assertedBy']['doap:shortdesc'] = guiLauncher;
    }
  }

  build(): ReportJson {
    return this._json;
  }

  // run the function on the given item under _json.data
  cleanData<T>(key: string, fn: (items: T[]) => T[]): void {
    if (Object.hasOwn(this._json.data, key)) {
      this._json.data[key] = fn(this._json.data[key] as T[]);
    }
  }

  setOutdir(outdir?: string): this {
    this.outdir = outdir;
    return this;
  }

  withA11yMeta(metadata?: A11yMetadataAnalysis | null): this {
    if (!metadata) return this;
    this._json['a11y-metadata'] = metadata;
    return this;
  }

  withAssertions(assertions?: AssertionInput | null): this {
    if (!assertions) return this;
    withAssertions(this._json, assertions);
    return this;
  }

  withData(data?: ReportData | null): this {
    if (!data) return this;
    for (const key of Object.getOwnPropertyNames(data)) {
      const value = data[key];
      const existing = this._json.data[key];
      if (Array.isArray(existing)) {
        this._json.data[key] = existing.concat(value);
      } else {
        this._json.data[key] = value;
      }
    }
    return this;
  }

  withEPUBOutline(outline?: string | null): this {
    if (!outline) return this;
    this._json.outlines.toc = outline;
    return this;
  }

  withHeadingsOutline(outline?: string | null): this {
    if (!outline) return this;
    this._json.outlines.headings = outline;
    return this;
  }

  withHTMLOutline(outline?: string | null): this {
    if (!outline) return this;
    this._json.outlines.html = outline;
    return this;
  }

  withProperties(properties?: ReportProperties | null): this {
    if (!properties) return this;
    for (const key of Object.getOwnPropertyNames(properties)) {
      const value = Boolean(properties[key]);
      this._json.properties[key] = Object.hasOwn(this._json.properties, key)
        ? this._json.properties[key] || value
        : value;
    }
    return this;
  }

  withTestSubject(
    url: string,
    title?: string,
    version?: unknown,
    identifier?: string,
    metadata?: Metadata | null,
    links?: Metadata | null,
  ): this {
    let url_ = url;
    if (this.outdir && reportConfig['use-relative-paths']) {
      url_ = path.relative(this.outdir, url);
    }
    withTestSubject(this._json, url_, title, version, identifier, metadata, links);
    return this;
  }
}

export class ResultBuilder {
  private readonly _json: ResultJson;

  constructor(outcome: Outcome) {
    this._json = { 'earl:outcome': outcome };
  }

  build(): ResultJson {
    return this._json;
  }

  withDescription(description: string): this {
    this._json['dct:description'] = description;
    return this;
  }

  withHTML(html: string): this {
    this._json.html = html;
    return this;
  }

  withPointer(css: string | string[], cfi: string | string[]): this {
    this._json['earl:pointer'] = { cfi, css };
    return this;
  }
}

export class TestBuilder {
  private readonly _json: TestJson;

  constructor() {
    this._json = {};
  }

  build(): TestJson {
    return this._json;
  }

  withImpact(impact: string): this {
    this._json['earl:impact'] = impact;
    return this;
  }

  withTitle(title: string): this {
    this._json['dct:title'] = title;
    return this;
  }

  withDescription(description: string): this {
    this._json['dct:description'] = description;
    return this;
  }

  withHelp(url: string, title: string, description: string): this {
    this._json.help = {
      url,
      'dct:title': title,
      'dct:description': description,
    };
    return this;
  }

  withRulesetTags(tags: string[]): this {
    this._json.rulesetTags = tags;
    return this;
  }
}
