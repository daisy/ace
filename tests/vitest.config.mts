import path from 'node:path';
import { defineConfig } from 'vitest/config';
import electronPool from './vitest-pool-electron.mts';

export default defineConfig({
  test: {
    globals: true,
    resolveSnapshotPath: (testPath, snapshotExtension) =>
      path.join(
        path.dirname(testPath),
        '__vitest_snapshots__',
        path.basename(testPath) + snapshotExtension,
      ),
    projects: [
      {
        test: {
          name: 'unit',
          globals: true,
          include: ['packages/*/src/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/out/**', '**/gen-js/**', '**/*.browser.test.ts'],
        },
      },
      {
        resolve: {
          alias: {
            '@jest/globals': 'vitest',
          },
        },
        test: {
          name: 'browser',
          globals: true,
          include: ['packages/*/src/**/*.browser.test.ts'],
          exclude: ['**/node_modules/**', '**/out/**', '**/gen-js/**'],
          environment: './tests/vitest-environment-puppeteer.ts',
          pool: 'forks',
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'puppeteer',
          globals: true,
          include: ['tests/__tests__/**/*.js'],
          exclude: [
            '**/node_modules/**',
            '**/out/**',
            '**/gen-js/**',
            'tests/__tests__/cli.test.js',
            'tests/__tests__/cli/**',
          ],
          pool: 'forks',
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'puppeteer-cli',
          globals: true,
          include: ['tests/__tests__/cli.test.js'],
          exclude: ['**/node_modules/**', '**/out/**', '**/gen-js/**'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'electron',
          globals: true,
          include: ['tests/__tests__/**/*.js'],
          exclude: [
            '**/node_modules/**',
            '**/out/**',
            '**/gen-js/**',
            'tests/__tests__/cli.test.js',
            'tests/__tests__/cli/**',
          ],
          pool: electronPool,
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'electron-cli',
          globals: true,
          include: ['tests/__tests__/cli.test.js'],
          exclude: ['**/node_modules/**', '**/out/**', '**/gen-js/**'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
