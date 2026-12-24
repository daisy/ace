module.exports = {
  testMatch: ['<rootDir>/packages/ace-core/src/scripts/ace-extraction.browser.test.ts'],
  transform: {
    '^.+\\.ts$': '<rootDir>/jest-transform-strip-ts.cjs',
  },
};
