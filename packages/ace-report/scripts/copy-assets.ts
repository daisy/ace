// Copies the non-TypeScript assets (Handlebars template and static assets) to
// the build output, so that the compiled files can be resolved relative to
// `import.meta.url` exactly like the TypeScript sources.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const packageRoot = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(packageRoot, 'src');
const outDir = path.join(packageRoot, 'out', 'src');

if (!existsSync(outDir)) {
  mkdirSync(outDir, { recursive: true });
}

cpSync(
  path.join(srcDir, 'report-template.handlebars'),
  path.join(outDir, 'report-template.handlebars'),
);
cpSync(path.join(srcDir, 'report-template-assets'), path.join(outDir, 'report-template-assets'), {
  recursive: true,
});
