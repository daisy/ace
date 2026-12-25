const common = require('./jest.config-common');

module.exports = {
  ...common,
  testMatch: ['<rootDir>/packages/*/src/**/*.test.ts'],
  testPathIgnorePatterns: common.testPathIgnorePatterns.concat([
    '<rootDir>/packages/[^/]+/src/.*\\.browser\\.test\\.ts$',
  ]),
  transform: {
    '^.+\\.ts$': '<rootDir>/tests/jest-transform-strip-ts.cjs',
  },
  moduleNameMapper: {
    '^vitest$': '<rootDir>/tests/jest-vitest-shim.mjs',
    '^(\\.\\.?/.*)\\.js$': '$1',
  },
};
