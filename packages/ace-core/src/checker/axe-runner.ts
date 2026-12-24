import type { AssertionInput, Heading, ReportData } from '@daisy/ace-report';
import type { AxeResults } from '@daisy/ace-report-axe';

/**
 * A resource (e.g. an image) extracted from a content document by Ace.
 *
 * `checker-chromium` resolves `src` to an absolute `path` and, for embedded
 * resources, to a relative `location` in the EPUB.
 */
export interface ExtractedResource {
  /** Path of the resource relative to its content document (or nested resources). */
  src?: string | ExtractedResource[] | undefined;
  /** Absolute path of the resource, resolved from `src`. */
  path?: string | undefined;
  /** EPUB CFI of the resource, replaced by `location` once resolved. */
  cfi?: string | undefined;
  /** Location of the resource in the EPUB (cfi encoded as `#epubcfi(...)`). */
  location?: string | undefined;
  [key: string]: unknown;
}

/** The outlines of a content document, as extracted by Ace. */
export interface DocumentOutlines {
  headings?: Heading[] | undefined;
  html?: string | undefined;
}

/**
 * The result of checking a single content document.
 *
 * This is the JSON returned by the scripts that run in the checked page
 * (`src/scripts/ace-axe.js` and `src/scripts/ace-extraction.js`).
 */
export interface DocumentCheckResult {
  /** Raw aXe results, replaced by `assertions` once they have been converted. */
  axe?: AxeResults | undefined;
  assertions?: AssertionInput | undefined;
  data?: ReportData | undefined;
  properties?: Record<string, unknown> | undefined;
  outlines?: DocumentOutlines | undefined;
}

/**
 * The runner that checks a single content document in an isolated browser
 * context (e.g. based on Puppeteer or Electron), injected by the caller.
 */
export interface AxeRunner {
  electron?: boolean;
  puppeteer?: boolean;

  /** The maximum number of content documents to check concurrently. */
  readonly concurrency: number;
  /** Sets the timeout, in milliseconds, of a single content document check. */
  setTimeout(timeout: number): void;
  /** Starts the browser (once, before any content document is checked). */
  launch(): Promise<void>;
  /** Stops the browser (once, after all content documents have been checked). */
  close(): Promise<void>;
  /**
   * Loads `url` in a browser context, injects the `scripts` (by path) and
   * `scriptContents` (by content), then runs the Ace scripts.
   *
   * @param url - The `file://` URL of the content document.
   * @param scripts - Paths of the scripts to inject, in order.
   * @param scriptContents - Contents of additional scripts to inject, in order.
   * @param basedir - The root directory of the unpacked EPUB.
   */
  run(
    url: string,
    scripts: readonly string[],
    scriptContents: readonly string[],
    basedir: string | undefined,
  ): Promise<DocumentCheckResult>;
}
