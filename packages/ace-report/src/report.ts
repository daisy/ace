import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import fs from 'fs-extra';
import winston from 'winston';
import escape from 'escape-html';

import { analyze } from './analyze-a11y-metadata.js';
import generateHtmlReport from './generate-html-report.js';
import { localizer } from './l10n/localize.js';
import {
  type AssertionInput,
  type ContentData,
  type ImageData,
  type Metadata,
  ReportBuilder,
  type ReportData,
  type ReportJson,
  type ReportProperties,
} from './report-builders.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/** The subset of an EPUB (as produced by `@daisy/epub-utils`) a report needs. */
export interface ReportEpub {
  path: string;
  version?: string | undefined;
  metadata?: Metadata | null | undefined;
  links?: Metadata | null | undefined;
}

/** A heading in a content document, as collected by Ace. */
export interface Heading {
  level: number;
  html: string;
  images: string[];
  labelledBy: string;
  ariaLabel: string;
}

/** The table of contents of an EPUB navigation document. */
export interface ReportNavDoc {
  tocHTML?: string | null | undefined;
}
const MAX_HEADING_TEXT = 150;

function collapseAndTruncate(str: string) {
  let text = (str || '').replace(/\s+/g, ' ').trim();
  if (text.length > MAX_HEADING_TEXT) {
    text = text.substring(0, MAX_HEADING_TEXT).trim() + '…';
  }
  return text;
}

// Text shown for one heading in the headings outline:
// the visible text, then notes for the alt text of any images and for the label
// that names the heading (aria-labelledby, else aria-label), truncated and HTML-escaped.
function headingOutlineText(hx: Heading) {
  const text = collapseAndTruncate(hx.html);
  let html = escape(text);
  if (!html.length && !(hx.images && hx.images.length)) {
    html = `<span class="toc-empty">${escape(localizer.localize('headingempty'))}</span>`;
  }
  if (hx.images && hx.images.length) {
    const alts = hx.images.map((alt) =>
      alt && alt.trim()
        ? `"${escape(alt.trim())}"`
        : escape(localizer.localize('headingimagenoalt')),
    );
    html += `${html.length ? ' ' : ''}<span class="toc-image">(${escape(localizer.localize('headingimage'))}: ${alts.join(', ')})</span>`;
  }
  // aria-labelledby wins over aria-label, as in the accessible name;
  // no note when the label is the same as the visible text
  const label = hx.labelledBy
    ? { attr: 'aria-labelledby', text: collapseAndTruncate(hx.labelledBy) }
    : hx.ariaLabel
      ? { attr: 'aria-label', text: collapseAndTruncate(hx.ariaLabel) }
      : null;
  if (label && label.text && label.text !== text) {
    html += ` <span class="toc-label">(${label.attr}: "${escape(label.text)}")</span>`;
  }
  return html;
}

function headingsToOutline(headings: Heading[]): string {
  const result: string[] = [];
  let level = 1;

  result.push('<ul>');
  for (const hx of headings) {
    if (hx.level < level) {
      result.push('</li>');
      for (let i = hx.level; i < level; i += 1) {
        result.push('</ul></li>');
      }
    } else if (hx.level > level) {
      for (let i = level + 1; i < hx.level; i += 1) {
        result.push(
          `<ul><li><span class="toc-missing">${localizer.localize('missingheading', { i, interpolation: { escapeValue: false } })}</span>`,
        );
      }
      result.push('<ul>');
    }
    result.push(`<li><span class="toc-h${hx.level}">`, headingOutlineText(hx), '</span>');
    level = hx.level;
  }
  for (let i = level; i > 0; i -= 1) {
    result.push('</li></ul>');
  }
  return result.join('');
}

function aggregateHTMLOutlines(outlines: string[]): string {
  return `<ol><li>${outlines.join('</li><li>')}</li></ol>`;
}

function removePath<T extends { path?: string | undefined }>(items: T[]): T[] {
  return items.map((item) => {
    delete item.path;
    return item;
  });
}

export default class Report {
  private readonly epub: ReportEpub;
  private readonly outdir: string | undefined;
  private readonly lang: string | undefined;
  private _builder!: ReportBuilder;

  // exposed for unit tests
  static headingOutlineText(hx: Heading) {
    return headingOutlineText(hx);
  }

  constructor(epub: ReportEpub, outdir?: string, lang?: string) {
    this.epub = epub;
    this.outdir = outdir;
    this.lang = lang;
  }

  init(): Promise<this> {
    return new Promise<this>((resolve) => {
      const l10nDoneCallback = (): void => {
        this._builder = new ReportBuilder()
          .setOutdir(this.outdir)
          .withTestSubject(
            this.epub.path,
            '',
            this.epub.version,
            '',
            this.epub.metadata,
            this.epub.links,
          )
          .withA11yMeta(analyze(this.epub.metadata, this.epub.links));

        resolve(this); // Report instance
      };
      if (this.lang) {
        localizer.setCurrentLanguage(this.lang, l10nDoneCallback);
      } else {
        l10nDoneCallback();
      }
    });
  }

  get json(): ReportJson {
    return this._builder.build();
  }

  addAssertions(assertions: AssertionInput): this {
    this._builder.withAssertions(assertions);
    return this;
  }

  addData(data: ReportData): void {
    this._builder.withData(data);
  }

  addHeadings(headings: Heading[]): this {
    this._builder.withHeadingsOutline(headingsToOutline(headings));
    return this;
  }

  addHTMLOutlines(outlines: string[]): this {
    this._builder.withHTMLOutline(aggregateHTMLOutlines(outlines));
    return this;
  }

  addEPUBNav(navDoc: ReportNavDoc): this {
    this._builder.withEPUBOutline(navDoc.tocHTML);
    return this;
  }

  addProperties(properties: ReportProperties): this {
    this._builder.withProperties(properties);
    return this;
  }

  // remove the path properties as they aren't needed
  // this has to happen after data is copied, if we're copying it
  cleanData(): Promise<void> {
    winston.debug('Cleaning data');
    this._builder.cleanData<ImageData>('images', removePath);
    this._builder.cleanData<ContentData>('iframes', removePath);

    return Promise.resolve();
  }

  async copyData(outdir: string): Promise<void> {
    winston.info('Copying data');
    if (!this.json.data) return;
    if (!(await fs.pathExists(outdir))) {
      fs.ensureDirSync(outdir);
    }
    const images = this.json.data.images;
    if (images == null) return;
    await Promise.all(
      images.map(async (img) => {
        const fromPath = img.path as string;
        const toPath = path.join(outdir, 'data', img.src);
        const exists = await fs.pathExists(fromPath);
        if (!exists) {
          winston.warn(`Couldn’t copy resource '${img.src}'. File does not exist.`);
          return;
        }
        try {
          await fs.copy(fromPath, toPath, { overwrite: false });
        } catch (err) {
          winston.warn(`Couldn't copy resource '${img.src}'. Error: ${String(err)}`);
        }
      }),
    );
  }

  async saveJson(outdir: string): Promise<void> {
    winston.info('Saving JSON report');
    if (!(await fs.pathExists(outdir))) {
      fs.ensureDirSync(outdir);
    }
    const aceReport = JSON.stringify(this.json, null, '  ');
    await writeFile(path.join(outdir, 'report.json'), aceReport, 'utf8');
  }

  saveHtml(outdir: string): void {
    winston.info('Saving HTML report');

    void generateHtmlReport(this.json)
      .then((result) => {
        writeFileSync(path.join(outdir, 'report.html'), result, 'utf8');
        const assetDirIn = path.join(currentDir, 'report-template-assets');
        const assetDirOut = path.join(outdir, 'report-html-files');
        if (!existsSync(assetDirOut)) {
          fs.ensureDirSync(assetDirOut);
        }
        readdirSync(assetDirIn)
          .map((file) => path.resolve(assetDirIn, file))
          .filter((file) => lstatSync(file).isFile())
          .forEach((f) => {
            const dest = path.join(assetDirOut, path.basename(f));
            writeFileSync(dest, readFileSync(f, { encoding: 'utf8' }), { encoding: 'utf8' });
            // createReadStream(f).pipe(
            //   createWriteStream(dest)
            // );
          });
      })
      .catch((err: unknown) => winston.error(err));
  }
}
