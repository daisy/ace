import os from 'node:os';
import path from 'node:path';

import { initLogger } from '@daisy/ace-logger';
import type { InitLoggerOptions } from '@daisy/ace-logger';
import pkg from '@daisy/ace-meta/package.json' with { type: 'json' };
import { Report } from '@daisy/ace-report';
import type { ReportJson } from '@daisy/ace-report';
import { EPUB } from '@daisy/epub-utils';
import fs from 'fs-extra';
import tmp from 'tmp';
import winston from 'winston';

import type { AxeRunner } from '../checker/axe-runner.js';
import * as checker from '../checker/checker.js';
import { setCurrentLanguage } from '../l10n/localize.js';

/** The options of `ace()`. */
export interface AceOptions {
  /** The directory against which `epubPath`, `tmpdir` and `outdir` are resolved. */
  cwd: string;
  /** The language of the report, when translation is enabled. */
  lang?: string | undefined;
  /** The directory to write the report to; the report is written to stdout when omitted. */
  outdir?: string | undefined;
  /** The directory to unzip the EPUB to; a temporary directory when omitted. */
  tmpdir?: string | undefined;
  /** An identifier that is echoed back with the report, to track concurrent jobs. */
  jobid?: string | undefined;
  /** Whether to initialize the log file (in addition to the console output). */
  initLogger?: boolean | undefined;
  /** Log verbosely, rather than at the configured log level. */
  verbose?: boolean | undefined;
  /** Do not log to the console. */
  silent?: boolean | undefined;
  /** Base name of the log file. */
  fileName?: string | undefined;
  /** The timeout, in milliseconds, of checking a single content document. */
  timeout?: number | undefined;
  /** Skip the expensive extractions (e.g. the media resources) of content documents. */
  doNotReportMedia?: boolean | undefined;
  continueOnError?: boolean | undefined;
}

/** The result of `ace()`: the job identifier, and the report. */
export type AceResult = [jobId: string, report: ReportJson];

export default function ace(
  epubPath: string,
  options: AceOptions,
  axeRunner: AxeRunner,
): Promise<AceResult> {
  if (options.timeout) axeRunner.setTimeout(options.timeout);

  const doNotReportMedia =
    !!options.doNotReportMedia || !!process.env.ACE_DO_NOT_REPORT_MEDIA_RESOURCES;
  // if (!!options.doNotReportMedia) axeRunner.setDoNotReportMedia();
  //if (options.doNotReportMedia && process && process.env) process.env.ACE_DO_NOT_REPORT_MEDIA_RESOURCES = "1";

  // When set (via --continueOnError, options.continueOnError, or
  // ACE_CONTINUE_ON_ERROR=1), a single content document that hangs or
  // crashes the axe runner is logged as a warning and skipped, and the
  // rest of the audit continues. Without the flag the current behavior
  // is preserved: pMap's default fail-fast aborts the whole run.
  const continueOnError =
    !!options.continueOnError || (process && process.env && !!process.env.ACE_CONTINUE_ON_ERROR);

  return new Promise((resolve, reject) => {
    function l10nDoneCallback(): void {
      if (options.initLogger) {
        const loggerOptions: InitLoggerOptions = {};
        if (options.verbose) loggerOptions.verbose = options.verbose;
        if (options.silent) loggerOptions.silent = options.silent;
        if (options.fileName) loggerOptions.fileName = options.fileName;
        initLogger(loggerOptions);
      }

      // the jobid option just gets returned in the resolve/reject
      // so the calling function can track which job finished
      const jobId = options.jobid ?? '';
      winston.verbose(`Ace ${pkg.version}, Node ${process.version}, ${os.type()} ${os.release()}`);
      winston.verbose('Options:', options);

      // Check that the EPUB exists
      const epubPathResolved = path.resolve(options.cwd, epubPath);
      if (!fs.existsSync(epubPathResolved)) {
        winston.error(`Couldn’t find EPUB file '${epubPath}'`);
        return reject(jobId);
      }

      // Process options
      if (typeof options.tmpdir === 'string') {
        options.tmpdir = path.resolve(options.cwd, options.tmpdir);
        if (!fs.existsSync(options.tmpdir)) {
          fs.ensureDirSync(options.tmpdir);
        }
      } else if (!options.tmpdir) {
        options.tmpdir = tmp.dirSync({ unsafeCleanup: true }).name;
      }
      if (typeof options.outdir === 'string') {
        options.outdir = path.resolve(options.cwd, options.outdir);
        if (!fs.existsSync(options.outdir)) {
          fs.ensureDirSync(options.outdir);
        }
      } else {
        delete options.outdir;
      }

      winston.info('Processing ' + epubPath);

      // Unzip the EPUB
      const epub = new EPUB(epubPathResolved);
      epub
        .extract()
        .then(() => epub.parse())
        // initialize the report
        .then(
          // `outdir` is undefined when the report is only written to stdout; in that
          // case `Report` never uses (nor saves) the output directory.
          () => new Report(epub, options.outdir as string, options.lang).init(),
        )
        // Check each Content Doc
        .then((report) =>
          checker.check(epub, report, options.lang, doNotReportMedia, axeRunner, continueOnError),
        )
        // Process the Results
        .then(async (report) => {
          const outdir = options.outdir;
          if (!outdir) {
            void report.cleanData();
            process.stdout.write(`${JSON.stringify(report.json, null, '  ')}\n`);
            return report;
          }
          await report.copyData(outdir);
          await report.cleanData();
          await report.saveJson(outdir);
          report.saveHtml(outdir);
          return report;
        })
        .then((report) => {
          winston.info('Done.');
          resolve([jobId, report.json]);
        })
        .catch((err: unknown) => {
          winston.error(
            `Ace processing error: ${err instanceof Error ? err.message : String(err)}`,
          );
          if (err instanceof Error && err.stack) winston.debug(err.stack);
          reject(err);
        });
    }
    if (options.lang) {
      setCurrentLanguage(options.lang, l10nDoneCallback);
    } else {
      l10nDoneCallback();
    }
  });
}
