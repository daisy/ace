// Copies the browser scripts of the `src/scripts` directory to the build output
// (without transpiling them: they are injected verbatim into the checked pages,
// and are resolved relative to `import.meta.url` of the compiled files).
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

const packageRoot = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(packageRoot, 'src', 'scripts');
const outDir = path.join(packageRoot, 'out', 'src', 'scripts');

if (!existsSync(outDir)) {
  mkdirSync(outDir, { recursive: true });
}

for (const entry of readdirSync(srcDir)) {
  if (!entry.endsWith('.js') || entry.endsWith('.test.js')) {
    continue;
  }
  copyFileSync(path.join(srcDir, entry), path.join(outDir, entry));
}
