/**
 * Download the SAP Cloud ALM OpenAPI specifications from SAP Business Accelerator Hub.
 *
 *   npm run download                          # everything in catalog/catalog.json
 *   npm run download -- --area=implementation # just the "for Implementation" APIs
 *   npm run download -- --only=CALM_PJM,CALM_TKM
 *   npm run download -- --force               # re-fetch even if unchanged
 *
 * Needs a session from `npm run login`. Specs land in specs/<area>/<ID>.json with a summary
 * in specs/index.json.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { chromium, type BrowserContext, type Page } from 'playwright';

import { loadCatalog, type CatalogEntry } from './catalog.ts';
import { expectedServiceOf, isArea, serviceFromServerUrl, type Area } from './areas.ts';
import {
  AUTH_STATE_PATH,
  SPECS_DIR,
  SPEC_INDEX_PATH,
  SessionExpiredError,
  apiReferenceUrl,
  artifactValueUrl,
  isLoginShim,
  sleep,
} from './hub.ts';

/** Minimal shape we require of anything we are willing to call an OpenAPI document. */
interface OpenApiDocument {
  openapi?: string;
  swagger?: string;
  servers?: { url?: string }[];
  paths?: Record<string, unknown>;
  [key: string]: unknown;
}

interface IndexEntry {
  id: string;
  title: string;
  version: string;
  protocol: string;
  state: string;
  area: Area;
  basePath: string | null;
  file: string;
  sha256: string;
  downloadedAt: string;
}

interface SpecIndex {
  generatedAt: string;
  count: number;
  specs: IndexEntry[];
}

interface Options {
  force: boolean;
  area?: Area;
  only?: Set<string>;
}

/** Delay between APIs. 26 sequential fetches - no reason to hammer the Hub. */
const REQUEST_DELAY_MS = 400;
/** How long to let a reference page load before giving up on intercepting its spec. */
const INTERCEPT_TIMEOUT_MS = 45_000;

/** A mistake in how the command was invoked - reported without a stack trace. */
class UsageError extends Error {}

const USAGE = `Usage: npm run download [-- <options>]

  --area=<area>     Only this area: implementation, operations, shared, unclassified
  --only=<ids>      Only these comma-separated API ids, e.g. CALM_PJM,CALM_TKM
  --force           Re-fetch even when the catalogue version is unchanged
  --help            Show this message

Requires a session from \`npm run login\`.`;

function parseArgs(argv: string[]): Options | null {
  const options: Options = { force: false };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      return null;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg.startsWith('--area=')) {
      const value = arg.slice('--area='.length);
      if (!isArea(value)) {
        throw new UsageError(
          `Unknown --area=${value}. Use implementation, operations, shared or unclassified.`,
        );
      }
      options.area = value;
    } else if (arg.startsWith('--only=')) {
      options.only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((id) => id.trim().toUpperCase())
          .filter(Boolean),
      );
      if (options.only.size === 0) {
        throw new UsageError('--only needs at least one API id, e.g. --only=CALM_PJM');
      }
    } else {
      throw new UsageError(`Unknown argument: ${arg}\n\n${USAGE}`);
    }
  }
  return options;
}

export function asOpenApiDocument(body: string): OpenApiDocument | null {
  const trimmed = body.trimStart();
  if (!trimmed.startsWith('{')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;

  const document = parsed as OpenApiDocument;
  const isOpenApi = typeof document.openapi === 'string' || typeof document.swagger === 'string';
  const hasPaths = typeof document.paths === 'object' && document.paths !== null;
  return isOpenApi && hasPaths ? document : null;
}

/**
 * Fast path: the artifact's media resource on the OData catalogue.
 *
 * SAP does not document what this returns and it may well be a ZIP rather than the bare
 * document, so anything that is not recognisably an OpenAPI JSON body is treated as a miss
 * and handed to the interception fallback. That avoids taking on an unzip dependency for a
 * payload shape we cannot verify.
 */
async function fetchViaArtifactValue(
  context: BrowserContext,
  apiId: string,
): Promise<OpenApiDocument | null> {
  const url = artifactValueUrl(apiId);
  const response = await context.request.get(url, {
    headers: { accept: 'application/json' },
    timeout: 60_000,
  });
  if (!response.ok()) return null;

  const body = await response.text();
  if (isLoginShim(body)) throw new SessionExpiredError(url);
  return asOpenApiDocument(body);
}

/**
 * Fallback: open the API reference page and keep whatever JSON response turns out to be the
 * specification. The page cannot render without loading it, so this keeps working even if SAP
 * changes the download URL.
 */
async function fetchViaReferencePage(page: Page, apiId: string): Promise<OpenApiDocument | null> {
  const url = apiReferenceUrl(apiId);

  let resolveSpec: (document: OpenApiDocument) => void = () => {};
  const found = new Promise<OpenApiDocument>((resolve) => {
    resolveSpec = resolve;
  });
  let sawLoginShim = false;

  const onResponse = (response: import('playwright').Response): void => {
    void (async () => {
      const contentType = response.headers()['content-type'] ?? '';
      if (!contentType.includes('json') && !response.url().includes('$value')) return;
      try {
        const body = await response.text();
        if (isLoginShim(body)) {
          sawLoginShim = true;
          return;
        }
        const document = asOpenApiDocument(body);
        if (document) resolveSpec(document);
      } catch {
        // Body already discarded by the browser, or a redirect with no body. Not our spec.
      }
    })();
  };

  page.on('response', onResponse);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: INTERCEPT_TIMEOUT_MS });
    const document = await Promise.race([
      found,
      sleep(INTERCEPT_TIMEOUT_MS).then(() => null),
    ]);
    if (!document && sawLoginShim) throw new SessionExpiredError(url);
    return document;
  } finally {
    page.off('response', onResponse);
  }
}

export function basePathOf(document: OpenApiDocument): string | null {
  const server = document.servers?.find((candidate) => typeof candidate.url === 'string');
  if (server?.url) return server.url;
  // Swagger 2.0 documents carry basePath instead of servers.
  const legacy = document['basePath'];
  return typeof legacy === 'string' ? legacy : null;
}

function checkArea(api: CatalogEntry, basePath: string | null): void {
  const expected = expectedServiceOf(api.id);
  if (!expected || !basePath) return;

  const actual = serviceFromServerUrl(basePath);
  if (actual && actual !== expected) {
    console.warn(
      `  ! ${api.id}: expected service ${expected} but the spec declares ${actual}. ` +
        'Check the entry in src/areas.ts.',
    );
  }
}

async function readIndex(): Promise<Map<string, IndexEntry>> {
  try {
    const raw = await fs.readFile(SPEC_INDEX_PATH, 'utf8');
    const index = JSON.parse(raw) as SpecIndex;
    return new Map(index.specs.map((entry) => [entry.id, entry]));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return new Map();
  }
}

async function writeIndex(entries: Map<string, IndexEntry>): Promise<void> {
  const specs = [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
  const index: SpecIndex = {
    generatedAt: new Date().toISOString(),
    count: specs.length,
    specs,
  };
  await fs.mkdir(SPECS_DIR, { recursive: true });
  await fs.writeFile(SPEC_INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}

function selectApis(apis: CatalogEntry[], options: Options): CatalogEntry[] {
  return apis.filter((api) => {
    if (options.area && api.area !== options.area) return false;
    if (options.only && !options.only.has(api.id.toUpperCase())) return false;
    return true;
  });
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options === null) return;

  try {
    await fs.access(AUTH_STATE_PATH);
  } catch {
    console.error(
      `No saved session at ${AUTH_STATE_PATH}.\n` +
        'Run `npm run login` first - the specification files are behind an api.sap.com sign-in.',
    );
    process.exitCode = 1;
    return;
  }

  const catalog = await loadCatalog();
  const targets = selectApis(catalog.apis, options);

  if (targets.length === 0) {
    console.error('No APIs matched the given filters.');
    process.exitCode = 1;
    return;
  }

  const index = await readIndex();
  const browser = await chromium.launch();
  const context = await browser.newContext({ storageState: AUTH_STATE_PATH });
  const page = await context.newPage();

  let downloaded = 0;
  let skipped = 0;
  const failed: string[] = [];

  console.log(`Downloading ${targets.length} SAP Cloud ALM specification(s).\n`);

  try {
    for (const api of targets) {
      const previous = index.get(api.id);
      const target = path.join(SPECS_DIR, api.area, `${api.id}.json`);

      if (!options.force && previous?.version === api.version) {
        const stillThere = await fs
          .access(path.join(SPECS_DIR, previous.file))
          .then(() => true)
          .catch(() => false);
        if (stillThere) {
          console.log(`  = ${api.id.padEnd(22)} ${api.version.padEnd(8)} skipped (unchanged)`);
          skipped += 1;
          continue;
        }
      }

      let document = await fetchViaArtifactValue(context, api.id);
      if (!document) {
        document = await fetchViaReferencePage(page, api.id);
      }

      if (!document) {
        console.error(`  x ${api.id.padEnd(22)} ${api.version.padEnd(8)} no OpenAPI document found`);
        failed.push(api.id);
        await sleep(REQUEST_DELAY_MS);
        continue;
      }

      const basePath = basePathOf(document);
      checkArea(api, basePath);

      const serialised = `${JSON.stringify(document, null, 2)}\n`;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, serialised, 'utf8');

      index.set(api.id, {
        id: api.id,
        title: api.title,
        version: api.version,
        protocol: api.protocol,
        state: api.state,
        area: api.area,
        basePath,
        file: path.relative(SPECS_DIR, target),
        sha256: createHash('sha256').update(serialised).digest('hex'),
        downloadedAt: new Date().toISOString(),
      });

      const operations = Object.keys(document.paths ?? {}).length;
      console.log(
        `  + ${api.id.padEnd(22)} ${api.version.padEnd(8)} ${String(operations).padStart(3)} paths -> ${path.relative(process.cwd(), target)}`,
      );
      downloaded += 1;
      await sleep(REQUEST_DELAY_MS);
    }
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      console.error(`\n${error.message}`);
      await writeIndex(index);
      await browser.close();
      process.exitCode = 1;
      return;
    }
    throw error;
  } finally {
    if (browser.isConnected()) await browser.close();
  }

  await writeIndex(index);

  console.log(`\nDownloaded ${downloaded}, skipped ${skipped}, failed ${failed.length}.`);
  console.log(`Index: ${path.relative(process.cwd(), SPEC_INDEX_PATH)}`);
  if (failed.length > 0) {
    console.error(`Failed: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
}

if (import.meta.filename === process.argv[1]) {
  try {
    await main();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exitCode = 1;
    } else {
      throw error;
    }
  }
}
