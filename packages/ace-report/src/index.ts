import * as builders from './report-builders.js';
import Report from './report.js';

export { builders, Report };
export { localizer } from './l10n/localize.js';

export type {
  AssertedBy,
  AssertionInput,
  AssertionJson,
  ContentData,
  ReportProperties,
  EarlPointer,
  HelpInfo,
  ImageData,
  Metadata,
  MetadataValue,
  Outlines,
  Outcome,
  ReportData,
  ReportJson,
  ResultJson,
  TestJson,
  TestSubject,
} from './report-builders.js';
export type { Heading, ReportEpub, ReportNavDoc } from './report.js';
export type {
  Impact,
  ImpactCounts,
  Violation,
  ViolationFilters,
  ViolationStats,
} from './generate-html-report.js';
