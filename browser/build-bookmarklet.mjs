/**
 * Turn browser/bookmarklet.js into the single `javascript:` line that goes in a bookmark's
 * URL field.
 *
 *   npm run bookmarklet
 *
 * The transform is deliberately mechanical - comments and leading indentation go, nothing is
 * rewritten - so what ships is the code that the test suite checked.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(here, 'bookmarklet.js');
const outputPath = path.join(here, 'bookmarklet.txt');

const source = await fs.readFile(sourcePath, 'utf8');

const stripped = source
  // Block comments, including the file header.
  .replace(/\/\*[\s\S]*?\*\//g, '')
  // Line comments, but never a `//` inside a string or a URL.
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/\s+\/\/ .*$/gm, '')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .join('\n');

// The bookmarklet must not auto-run twice, and `void run()` is already inside the IIFE.
const bookmarklet = `javascript:${encodeURIComponent(stripped)}`;

await fs.writeFile(outputPath, `${bookmarklet}\n`, 'utf8');

console.log(`Wrote ${path.relative(process.cwd(), outputPath)}`);
console.log(`  source     ${source.length} chars`);
console.log(`  stripped   ${stripped.length} chars`);
console.log(`  bookmarklet ${bookmarklet.length} chars (URL-encoded)`);
if (bookmarklet.length > 60_000) {
  console.warn('  warning: some browsers cap bookmark URLs around 64k');
}
