/**
 * Shared helpers for talking to SAP Business Accelerator Hub (api.sap.com).
 *
 * Two very different access levels are involved:
 *
 *   - The OData catalogue below is anonymous. `ContentPackages('SAPCloudALM')/Artifacts`
 *     lists every Cloud ALM API with no credentials at all.
 *   - The specification bytes are not. Every route that serves them answers with a small
 *     HTML page that redirects to XSUAA via JavaScript, so a plain HTTP client just sees
 *     a 200 with HTML rather than a 401. `isLoginShim` is what recognises that.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const HUB_ORIGIN = 'https://api.sap.com';
export const CATALOG_BASE = `${HUB_ORIGIN}/odata/1.0/catalog.svc`;

/** The Business Accelerator Hub content package holding every SAP Cloud ALM API. */
export const CALM_PACKAGE = 'SAPCloudALM';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const AUTH_STATE_PATH = path.join(REPO_ROOT, 'auth.json');
export const CATALOG_PATH = path.join(REPO_ROOT, 'catalog', 'catalog.json');
export const SPECS_DIR = path.join(REPO_ROOT, 'specs');
export const SPEC_INDEX_PATH = path.join(SPECS_DIR, 'index.json');
/** Untouched payloads exactly as SAP served them - ZIP archives included. */
export const RAW_DIR = path.join(REPO_ROOT, 'specs', 'raw');
/** Zip bundles produced by `npm run package`. */
export const DIST_DIR = path.join(REPO_ROOT, 'dist');

/**
 * Marker emitted by the Hub's JavaScript login redirect. Present in the HTML that every
 * gated route returns, so it doubles as "this response is a login wall, not content".
 */
const LOGIN_SHIM_MARKER = 'fragmentAfterLogin';

export function isLoginShim(body: string): boolean {
  return body.includes(LOGIN_SHIM_MARKER) || body.includes('loginservice?redirectTo');
}

/** A mistake in how a command was invoked, or a missing prerequisite. Reported without a stack. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export class SessionExpiredError extends Error {
  constructor(what: string) {
    super(
      `api.sap.com returned its login page for ${what}.\n` +
        'The session is missing or expired - run `npm run login` again, or refresh SAP_HUB_COOKIE.',
    );
    this.name = 'SessionExpiredError';
  }
}

/** URL of the raw specification media for an API artifact. Requires a logged-in session. */
export function artifactValueUrl(apiId: string): string {
  return `${CATALOG_BASE}/Artifacts(Name='${apiId}',Type='API')/$value`;
}

/** Human-facing API reference page. Also requires a session; used by the fallback download. */
export function apiReferenceUrl(apiId: string): string {
  return `${HUB_ORIGIN}/api/${apiId}/resource`;
}

export function apiOverviewUrl(apiId: string): string {
  return `${HUB_ORIGIN}/api/${apiId}/overview`;
}

/** Artifact rows as returned by the anonymous catalogue. Only the fields we rely on. */
export interface HubArtifact {
  Name: string;
  Type: string;
  SubType: string | null;
  DisplayName: string | null;
  Description: string | null;
  Version: string | null;
  State: string | null;
}

interface ODataCollection<T> {
  d?: { results?: T[] };
}

/**
 * GET a Hub OData collection as JSON.
 *
 * Note: this service accepts `$filter` but silently ignores it - asking for a filtered
 * subset returns the entire collection. Callers must filter client-side.
 */
export async function fetchODataCollection<T>(url: string): Promise<T[]> {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`GET ${url} failed: HTTP ${response.status} ${response.statusText}`);
  }
  if (isLoginShim(body)) {
    throw new SessionExpiredError(url);
  }

  let parsed: ODataCollection<T>;
  try {
    parsed = JSON.parse(body) as ODataCollection<T>;
  } catch {
    throw new Error(`GET ${url} did not return JSON (first 200 chars): ${body.slice(0, 200)}`);
  }

  const results = parsed.d?.results;
  if (!Array.isArray(results)) {
    throw new Error(`GET ${url} returned no OData result collection`);
  }
  return results;
}

/** Fetch every artifact in the Cloud ALM content package (anonymous). */
export async function fetchCalmArtifacts(): Promise<HubArtifact[]> {
  const url = `${CATALOG_BASE}/ContentPackages('${CALM_PACKAGE}')/Artifacts?$format=json`;
  const artifacts = await fetchODataCollection<HubArtifact>(url);
  return artifacts
    .filter((artifact) => artifact.Type === 'API')
    .sort((a, b) => a.Name.localeCompare(b.Name));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
