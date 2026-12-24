import envPaths from 'env-paths';
import ConfigStore from './config-store.js';
import constants from './constants.js';

const paths = envPaths(constants.dirname, { suffix: '' });

const config = new ConfigStore({
  cwd: paths.config,
});

export { config, constants, paths };
export type { MergeMode } from './config-store.js';
