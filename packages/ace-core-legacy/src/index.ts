/**
 * Legacy entry point of the `ace-core` package.
 *
 * This package is deprecated in favor of `@daisy/ace-core`; it only re-exports
 * that package, so that existing consumers of `ace-core` keep working.
 */
export { default, default as ace } from '@daisy/ace-core';

export type {
  AceOptions,
  AceResult,
  AxeRunner,
  DocumentCheckResult,
  DocumentOutlines,
  ExtractedResource,
} from '@daisy/ace-core';
