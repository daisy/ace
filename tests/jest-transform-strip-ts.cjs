// Minimal Jest transformer for ESM TypeScript test files: relies on Node's
// built-in type stripping rather than adding a TypeScript transpiler dependency.
const { stripTypeScriptTypes } = require('node:module');

module.exports = {
  process(sourceText, sourcePath) {
    return {
      code: stripTypeScriptTypes(sourceText, { mode: 'strip', sourceUrl: sourcePath }),
    };
  },
};
