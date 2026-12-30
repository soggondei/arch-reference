// Serve matching PDF.js modules, fonts and CMaps locally, including offline Korean character maps.
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const target = fileURLToPath(new URL('../public/pdfjs/', import.meta.url));
mkdirSync(target, { recursive: true });
for (const name of ['LICENSE', 'cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(source, name), join(target, name), { recursive: true });
}
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  cpSync(join(source, 'legacy', 'build', name), join(target, name));
}
