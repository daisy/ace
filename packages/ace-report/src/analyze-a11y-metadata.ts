import winston from 'winston';

// duplicate of /ace-core/a11y-metadata.ts :(
// (circular dependency reference)
const A11Y_METADATA_PROPERTIES = [
  'schema:accessMode',
  'schema:accessibilityFeature',
  'schema:accessibilityHazard',
  'schema:accessibilitySummary',
  'schema:accessModeSufficient',

  'schema:accessibilityAPI',
  'schema:accessibilityControl',

  'a11y:certifiedBy',
  'a11y:certifierCredential',
  'a11y:certifierReport',
  'dcterms:conformsTo',
] as const;

/** A single accessibility metadata/link value, or several of them. */
export type A11yMetadataValue = string | string[];

/** Accessibility metadata or links, keyed by property name. */
export type A11yMetadataMap = Record<string, A11yMetadataValue>;

/** The accessibility metadata properties grouped by state. */
export interface A11yMetadataAnalysis {
  missing: string[];
  empty: string[];
  present: string[];
}

function hasValue(value: A11yMetadataValue | undefined): boolean {
  return (
    (typeof value === 'string' && value.trim().length > 0) ||
    (Array.isArray(value) && value.length > 0)
  );
}

function classify(
  property: string,
  value: A11yMetadataValue | undefined,
  results: A11yMetadataAnalysis,
): void {
  if (hasValue(value)) {
    results.present.push(property);
  } else {
    results.empty.push(property);
  }
}

// each report is content doc level
export function analyze(
  metadata?: A11yMetadataMap | null,
  links?: A11yMetadataMap | null,
): A11yMetadataAnalysis {
  winston.info('Analyzing accessibility metadata');
  const results: A11yMetadataAnalysis = { missing: [], empty: [], present: [] };
  for (const property of A11Y_METADATA_PROPERTIES) {
    if (metadata != null && property in metadata) {
      classify(property, metadata[property], results);
    } else if (links != null && property in links) {
      classify(property, links[property], results);
    }
    // discouraged: true
    else if (property !== 'schema:accessibilityAPI' && property !== 'schema:accessibilityControl') {
      results.missing.push(property);
    }
  }
  return results;
}
