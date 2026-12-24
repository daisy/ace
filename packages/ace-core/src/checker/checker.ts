import type { Report } from '@daisy/ace-report';
import type { EPUB } from '@daisy/epub-utils';
import winston from 'winston';

import { localize } from '../l10n/localize.js';
import type { AxeRunner, DocumentCheckResult } from './axe-runner.js';
import * as htmlChecker from './checker-chromium.js';
import * as epubChecker from './checker-epub.js';

function consolidate(results: (DocumentCheckResult | null)[], report: Report): Report {
  winston.info('Consolidating results...');
  // Integrate checker results to the report
  results.forEach((res) => {
    if (!res) {
      return;
    }
    if (res.assertions) {
      report.addAssertions(res.assertions);
    }
    if (res.properties) {
      report.addProperties(res.properties);
    }
    if (res.data) {
      report.addData(res.data);
    }
  });
  // Get a flat array of all the headings in the documents
  const headings = results.flatMap((docResult) => docResult?.outlines?.headings ?? []);
  report.addHeadings(headings);
  // Aggregated array of the HTML outlines
  const htmlOutlines = results.flatMap((docResult) => docResult?.outlines?.html ?? []);
  report.addHTMLOutlines(htmlOutlines);
  return report;
}

export async function check(
  epub: EPUB,
  report: Report,
  lang: string | undefined,
  doNotReportMedia: boolean,
  axeRunner: AxeRunner,
  continueOnError: boolean,
): Promise<Report> {
  const epubCheck = await epubChecker.check(epub, report);
  const results = await htmlChecker.check(epub, lang, doNotReportMedia, axeRunner, continueOnError);

  const hasPageBreaks = results.some((item) => Boolean(item?.properties?.hasPageBreaks));
  if (
    epubCheck.has_accessibilityFeature_printPageNumbersPageBreakMarkers &&
    !hasPageBreaks
    // || !epubCheck.has_accessibilityFeature_printPageNumbersPageBreakMarkers && hasPageBreaks
  ) {
    epubCheck.assertion.withAssertions(
      epubChecker.newViolation({
        impact: 'moderate',
        title: `metadata-accessibilityFeature-printPageNumbers-nopagebreaks`,
        testDesc: localize('checkepub.metadatapagebreaks.testdesc', {}),
        resDesc: localize('checkepub.metadatapagebreaks.resdesc', {}),
        kbPath: 'docs/metadata/schema.org/index.html',
        kbTitle: localize('checkepub.metadatapagebreaks.kbtitle'),
        ruleDesc: localize('checkepub.metadatapagebreaks.ruledesc', {}),
      }),
    );
  }

  const builtAssertions = epubCheck.assertion.build();
  report.addAssertions(builtAssertions);

  winston.info(
    `- ${epub.packageDoc?.src}: ${
      builtAssertions.assertions && builtAssertions.assertions.length > 0
        ? builtAssertions.assertions.length
        : 'No'
    } issues found`,
  );

  return consolidate(results, report);
}
