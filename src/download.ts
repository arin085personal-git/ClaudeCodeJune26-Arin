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

import JSZip from 'jszip';
import { type BrowserContext, type Page } from 'playwright';

import { loadCatalog, type CatalogEntry } from './catalog.ts';
import { expectedServiceOf, isArea, serviceFromServerUrl, type Area } from './areas.ts';
import { launchBrowser, runCommand } from './browser.ts';
import {
  AUTH_STATE_PATH,
  RAW_DIR,
  SPECS_DIR,
  SPEC_INDEX_PATH,
  SessionExpiredError,
  UsageError,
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
  /** Path of SAP's untouched payload, when one was captured. Relative to specs/. */
  rawFile: string | null;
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
  /** Keep SAP's untouched payload alongside the extracted JSON. On by default. */
  keepRaw: boolean;
  area?: Area;
  only?: Set<string>;
}

/** Delay between APIs. 26 sequential fetches - no reason to hammer the Hub. */
const REQUEST_DELAY_MS = 400;
/** How long to let a reference page load before giving up on intercepting its spec. */
const INTERCEPT_TIMEOUT_MS = 45_000;

const USAGE = `Usage: npm run download [-- <options>]

  --area=<area>     Only this area: implementation, operations, shared, unclassified
  --only=<ids>      Only these comma-separated API ids, e.g. CALM_PJM,CALM_TKM
  --force           Re-fetch even when the catalogue version is unchanged
  --no-raw          Do not keep SAP's untouched payload in specs/raw/
  --help            Show this message

Requires a session from \`npm run login\`.`;

function parseArgs(argv: string[]): Options | null {
  const options: Options = { force: false, keepRaw: true };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      return null;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--no-raw') {
      options.keepRaw = false;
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

/** ZIP local-file-header magic, "PK\x03\x04". */
function isZip(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Pull the first OpenAPI document out of a ZIP archive, whatever it happens to be named. */
export async function specFromZip(archive: Buffer): Promise<OpenApiDocument | null> {
  const zip = await JSZip.loadAsync(archive);
  const candidates = Object.values(zip.files)
    .filter((entry) => !entry.dir && /\.(json|txt)$/i.test(entry.name))
    // Prefer shallower paths - the spec normally sits at the archive root.
    .sort((a, b) => a.name.split('/').length - b.name.split('/').length);

  for (const entry of candidates) {
    const document = asOpenApiDocument(await entry.async('string'));
    if (document) return document;
  }
  return null;
}

interface FetchedPayload {
  document: OpenApiDocument | null;
  /** Exactly what SAP served, untouched. */
  raw: Buffer;
  /** File extension implied by the payload's actual bytes. */
  rawExtension: 'zip' | 'json' | 'bin';
}

/**
 * How authenticated bytes are pulled from the Hub.
 *
 * Two transports exist because two very different situations need serving. A saved browser
 * profile can also fall back to scraping the reference page, but a bare session cookie needs
 * no browser at all - which matters on machines and CI runners where Chromium cannot run.
 */
type FetchBytes = (url: string) => Promise<{ ok: boolean; bytes: Buffer }>;

/** Transport backed by a `Cookie` header. No browser involved. */
export function cookieTransport(cookie: string): FetchBytes {
  return async (url) => {
    const response = await fetch(url, {
      headers: { accept: 'application/json', cookie },
      redirect: 'follow',
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { ok: response.ok, bytes };
  };
}

/** Transport backed by a Playwright context holding a saved storage state. */
function browserTransport(context: BrowserContext): FetchBytes {
  return async (url) => {
    const response = await context.request.get(url, {
      headers: { accept: 'application/json' },
      timeout: 60_000,
    });
    return { ok: response.ok(), bytes: await response.body() };
  };
}

/**
 * Fast path: the artifact's media resource on the OData catalogue.
 *
 * SAP does not document the payload shape here. It may be the bare document or a ZIP bundle,
 * so both are handled and the untouched bytes are kept either way. Anything unrecognisable is
 * reported as a miss and handed to the interception fallback.
 */
async function fetchViaArtifactValue(
  fetchBytes: FetchBytes,
  apiId: string,
): Promise<FetchedPayload | null> {
  const url = artifactValueUrl(apiId);
  const response = await fetchBytes(url);
  if (!response.ok) return null;

  const raw = response.bytes;

  if (isZip(raw)) {
    return { document: await specFromZip(raw), raw, rawExtension: 'zip' };
  }

  const text = raw.toString('utf8');
  if (isLoginShim(text)) throw new SessionExpiredError(url);

  const document = asOpenApiDocument(text);
  return { document, raw, rawExtension: document ? 'json' : 'bin' };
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

  // A raw Cookie header wins when present: it needs no browser, so it works on machines and
  // CI runners where Chromium cannot run. Otherwise fall back to the saved browser profile.
  const cookie = process.env['SAP_HUB_COOKIE']?.trim();

  if (!cookie) {
    try {
      await fs.access(AUTH_STATE_PATH);
    } catch {
      console.error(
        `No session available.\n\n` +
          `Either run \`npm run login\` to save one to ${AUTH_STATE_PATH},\n` +
          'or set SAP_HUB_COOKIE to the Cookie header from a signed-in api.sap.com request.\n\n' +
          'The specification files are behind an api.sap.com sign-in either way.',
      );
      process.exitCode = 1;
      return;
    }
  }

  const catalog = await loadCatalog();
  const targets = selectApis(catalog.apis, options);

  if (targets.length === 0) {
    console.error('No APIs matched the given filters.');
    process.exitCode = 1;
    return;
  }

  const index = await readIndex();

  // Only spin up a browser when there is no cookie - the reference-page fallback needs one.
  const browser = cookie ? null : await launchBrowser();
  const context = browser ? await browser.newContext({ storageState: AUTH_STATE_PATH }) : null;
  const page = context ? await context.newPage() : null;
  const fetchBytes = cookie ? cookieTransport(cookie) : browserTransport(context!);

  if (cookie) console.log('Using SAP_HUB_COOKIE (no browser).\n');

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

      const payload = await fetchViaArtifactValue(fetchBytes, api.id);
      let rawFile: string | null = null;

      if (payload && options.keepRaw) {
        const rawTarget = path.join(RAW_DIR, `${api.id}.${payload.rawExtension}`);
        await fs.mkdir(RAW_DIR, { recursive: true });
        await fs.writeFile(rawTarget, payload.raw);
        rawFile = path.relative(SPECS_DIR, rawTarget);
      }

      const document =
        payload?.document ?? (page ? await fetchViaReferencePage(page, api.id) : null);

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
        rawFile,
        sha256: createHash('sha256').update(serialised).digest('hex'),
        downloadedAt: new Date().toISOString(),
      });

      const operations = Object.keys(document.paths ?? {}).length;
      const rawNote = rawFile?.endsWith('.zip') ? ' (+zip)' : '';
      console.log(
        `  + ${api.id.padEnd(22)} ${api.version.padEnd(8)} ${String(operations).padStart(3)} paths${rawNote} -> ${path.relative(process.cwd(), target)}`,
      );
      downloaded += 1;
      await sleep(REQUEST_DELAY_MS);
    }
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      console.error(`\n${error.message}`);
      await writeIndex(index);
      process.exitCode = 1;
      return;
    }
    throw error;
  } finally {
    if (browser?.isConnected()) await browser.close();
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
  await runCommand(main);
}
