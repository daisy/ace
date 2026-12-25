const common = require('./jest.config-common');

module.exports = {
  ...common,
  testMatch: ['<rootDir>/packages/*/src/**/*.test.ts'],
  testPathIgnorePatterns: common.testPathIgnorePatterns.concat([
    '<rootDir>/packages/[^/]+/src/.*\\.browser\\.test\\.ts$',
  ]),
  transform: {
    '^.+\\.ts$': '<rootDir>/jest-transform-strip-ts.cjs',
  },
  moduleNameMapper: {
    '^vitest$': '<rootDir>/jest-vitest-shim.mjs',
    '^(\\.\\.?/.*)\\.js$': '$1',
  },
};
