module.exports = {
  rootDir: '../',
  testMatch: ['<rootDir>/packages/ace-core/src/scripts/ace-extraction.browser.test.ts'],
  transform: {
    '^.+\\.ts$': '<rootDir>/tests/jest-transform-strip-ts.cjs',
  },
};
