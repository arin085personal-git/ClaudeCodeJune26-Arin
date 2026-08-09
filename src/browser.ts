/** Chromium launch shared by `login` and `download`. */

import { chromium, type Browser, type LaunchOptions } from 'playwright';

import { UsageError } from './hub.ts';

/**
 * Launch Chromium, turning the "Playwright is installed but its browsers are not" case into a
 * one-line fix rather than a stack trace. It is the first thing anyone hits on a fresh clone.
 */
export async function launchBrowser(options: LaunchOptions = {}): Promise<Browser> {
  try {
    return await chromium.launch(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Executable doesn't exist")) {
      throw new UsageError(
        'Playwright has no browser installed yet.\n' +
          'Run `npx playwright install chromium` and try again.',
      );
    }
    throw error;
  }
}

/** Run an entry point, reporting UsageError cleanly and letting real bugs surface. */
export async function runCommand(main: () => Promise<void>): Promise<void> {
  try {
    await main();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}
