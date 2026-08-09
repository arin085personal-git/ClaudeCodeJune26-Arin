/**
 * Bundle the downloaded specifications into zip archives.
 *
 *   npm run package                       # one archive per area, plus a combined one
 *   npm run package -- --area=implementation
 *
 * Produces dist/sap-cloud-alm-<area>.zip and dist/sap-cloud-alm-all.zip. Each archive carries
 * the specifications, specs/index.json and catalog/catalog.json so the bundle is
 * self-describing once it leaves this repo.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';

import { isArea, type Area } from './areas.ts';
import { runCommand } from './browser.ts';
import { CATALOG_PATH, DIST_DIR, SPECS_DIR, SPEC_INDEX_PATH, UsageError } from './hub.ts';

const USAGE = `Usage: npm run package [-- <options>]

  --area=<area>   Bundle only this area: implementation, operations, shared, unclassified
  --help          Show this message

Run \`npm run download\` first - this only packages what is already on disk.`;

interface Options {
  area?: Area;
}

function parseArgs(argv: string[]): Options | null {
  const options: Options = {};
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      return null;
    } else if (arg.startsWith('--area=')) {
      const value = arg.slice('--area='.length);
      if (!isArea(value)) {
        throw new UsageError(
          `Unknown --area=${value}. Use implementation, operations, shared or unclassified.`,
        );
      }
      options.area = value;
    } else {
      throw new UsageError(`Unknown argument: ${arg}\n\n${USAGE}`);
    }
  }
  return options;
}

async function readIfPresent(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

/** Specification files sitting in specs/<area>/, ignoring specs/raw/. */
async function specsInArea(area: Area): Promise<string[]> {
  const dir = path.join(SPECS_DIR, area);
  try {
    const names = await fs.readdir(dir);
    return names.filter((name) => name.endsWith('.json')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return [];
  }
}

async function buildArchive(areas: Area[], outputName: string): Promise<number> {
  const zip = new JSZip();
  let fileCount = 0;

  for (const area of areas) {
    for (const name of await specsInArea(area)) {
      zip.file(`${area}/${name}`, await fs.readFile(path.join(SPECS_DIR, area, name)));
      fileCount += 1;
    }
  }

  if (fileCount === 0) return 0;

  const index = await readIfPresent(SPEC_INDEX_PATH);
  if (index) zip.file('index.json', index);
  const catalog = await readIfPresent(CATALOG_PATH);
  if (catalog) zip.file('catalog.json', catalog);

  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  await fs.mkdir(DIST_DIR, { recursive: true });
  const target = path.join(DIST_DIR, outputName);
  await fs.writeFile(target, bytes);

  console.log(
    `  ${outputName.padEnd(36)} ${String(fileCount).padStart(3)} specs  ${(bytes.length / 1024).toFixed(1)} KiB`,
  );
  return fileCount;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options === null) return;

  const areas: Area[] = options.area
    ? [options.area]
    : ['implementation', 'operations', 'shared', 'unclassified'];

  console.log('Building zip bundles.\n');

  let total = 0;
  for (const area of areas) {
    total += await buildArchive([area], `sap-cloud-alm-${area}.zip`);
  }

  if (areas.length > 1) {
    await buildArchive(areas, 'sap-cloud-alm-all.zip');
  }

  if (total === 0) {
    console.error(
      '\nNo specifications found under specs/.\n' +
        'Run `npm run login` then `npm run download` first - the specification files are behind\n' +
        'an api.sap.com sign-in, so there is nothing to package until that has happened.',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`\nWrote bundles to ${path.relative(process.cwd(), DIST_DIR)}/`);
}

if (import.meta.filename === process.argv[1]) {
  await runCommand(main);
}
