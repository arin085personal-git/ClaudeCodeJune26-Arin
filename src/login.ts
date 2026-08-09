/**
 * One-time interactive sign-in to SAP Business Accelerator Hub.
 *
 *   npm run login
 *
 * Opens a real browser window, waits for you to complete SAP Universal ID sign-in (including
 * whatever SSO or MFA your account uses), then saves the resulting session to auth.json so
 * `npm run download` can run unattended. auth.json is gitignored - it is a live credential.
 *
 * Requires a desktop session: this launches a visible browser, so it cannot run on a headless
 * server or in CI.
 */

import { type BrowserContext } from 'playwright';

import { launchBrowser, runCommand } from './browser.ts';
import { AUTH_STATE_PATH, HUB_ORIGIN, isLoginShim, sleep } from './hub.ts';

/**
 * A Hub route that is served only to signed-in users. Small, and cheap to poll.
 * While signed out it answers 200 with the JavaScript login-redirect page.
 */
const GATED_PROBE_URL = `${HUB_ORIGIN}/odata/1.0/catalog.svc/APIs?$format=json&$top=1`;

const POLL_INTERVAL_MS = 3_000;
const LOGIN_TIMEOUT_MS = 15 * 60 * 1_000;

/** True once the context's cookies are good enough to read gated content. */
export async function hasHubSession(context: BrowserContext): Promise<boolean> {
  try {
    const response = await context.request.get(GATED_PROBE_URL, {
      headers: { accept: 'application/json' },
      timeout: 30_000,
    });
    if (!response.ok()) return false;
    return !isLoginShim(await response.text());
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const browser = await launchBrowser({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log('Opening SAP Business Accelerator Hub.');
  console.log('Sign in with your SAP Universal ID (free to create at https://accounts.sap.com).');
  console.log('This window will close by itself once the session is established.\n');

  await page.goto(`${HUB_ORIGIN}/`, { waitUntil: 'domcontentloaded' });

  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  let signedIn = false;

  while (Date.now() < deadline) {
    if (await hasHubSession(context)) {
      signedIn = true;
      break;
    }
    if (page.isClosed()) {
      console.error('Browser window was closed before sign-in completed.');
      break;
    }
    await sleep(POLL_INTERVAL_MS);
  }

  if (!signedIn) {
    await browser.close();
    console.error('\nTimed out waiting for sign-in. Nothing was saved. Run `npm run login` again.');
    process.exitCode = 1;
    return;
  }

  await context.storageState({ path: AUTH_STATE_PATH });
  await browser.close();

  console.log(`\nSigned in. Session saved to ${AUTH_STATE_PATH} (gitignored).`);
  console.log('Next: `npm run download`');
}

if (import.meta.filename === process.argv[1]) {
  await runCommand(main);
}
