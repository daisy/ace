const path = require('path');
const common = require('./jest.config-common');

// The Electron runner bundles its own Jest 29 runtime, which is not compatible
// with the root Jest 30 test runner, so use the matching test runner version.
const electronRunnerDir = path.dirname(require.resolve('@kayahr/jest-electron-runner/main'));

module.exports = {
  ...common,
  // runner: '@jest-runner/electron/main',
  runner: '@kayahr/jest-electron-runner/main',
  testRunner: require.resolve('jest-circus/runner', { paths: [electronRunnerDir] }),
  // testEnvironment: "@kayahr/jest-electron-runner/environment",
  // testEnvironmentOptions: {
  //     electron: {
  //         options: [
  //             "no-sandbox",
  //             // "ignore-certificate-errors",
  //             // "force-device-scale-factor=1"
  //         ],
  //         disableHardwareAcceleration: false
  //     }
  // },
  testPathIgnorePatterns: common.testPathIgnorePatterns.concat(['<rootDir>/tests/__tests__/cli']),
};
