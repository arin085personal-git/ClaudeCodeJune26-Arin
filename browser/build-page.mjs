/**
 * Generate browser/mobile.html - a phone-sized page that carries the bookmarklet and the
 * steps for installing it. Built from catalog/catalog.json and browser/bookmarklet.txt so the
 * API list and the code can never drift apart.
 *
 *   npm run page
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

const bookmarklet = (await fs.readFile(path.join(here, 'bookmarklet.txt'), 'utf8')).trim();
const catalog = JSON.parse(await fs.readFile(path.join(root, 'catalog', 'catalog.json'), 'utf8'));

// encodeURIComponent leaves no <, >, & or " behind, so the bookmarklet is safe inline. Assert
// it rather than trust it - a future encoding change must not silently break the page.
if (/[<>&"]/.test(bookmarklet)) throw new Error('bookmarklet contains HTML-unsafe characters');

const escape = (value) =>
  String(value).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

const specUrl = (id) =>
  `https://api.sap.com/odata/1.0/catalog.svc/Artifacts(Name='${id}',Type='API')/$value`;

const AREA_LABEL = {
  implementation: 'For Implementation',
  operations: 'For Operations',
  shared: 'Shared',
  unclassified: 'Unclassified',
};

const groups = ['implementation', 'operations', 'shared', 'unclassified']
  .map((area) => [area, catalog.apis.filter((api) => api.area === area)])
  .filter(([, apis]) => apis.length > 0);

const linkList = groups
  .map(
    ([area, apis]) => `
        <div class="group">
          <p class="group-head"><span>${escape(AREA_LABEL[area])}</span><span>${apis.length}</span></p>
          <ul class="links">
${apis
  .map(
    (api) => `            <li><a href="${escape(specUrl(api.id))}">
              <span class="id">${escape(api.id)}</span>
              <span class="title">${escape(api.title.replace(/^SAP Cloud ALM /, ''))}</span>
              <span class="ver">${escape(api.version)}</span>
            </a></li>`,
  )
  .join('\n')}
          </ul>
        </div>`,
  )
  .join('\n');

const html = `<title>Cloud ALM specs on your phone</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root {
    --paper: #f6f7f8;
    --surface: #ffffff;
    --sunken: #eef1f2;
    --ink: #141a1d;
    --muted: #5a676d;
    --line: #dbe2e4;
    --accent: #0b6e75;
    --accent-ink: #ffffff;
    --accent-soft: #e2f0f1;
    --clay: #8f4520;
    --clay-soft: #f8ebe4;

    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --paper: #0f1417;
      --surface: #161d21;
      --sunken: #10171a;
      --ink: #e8edef;
      --muted: #93a1a8;
      --line: #263136;
      --accent: #3fb6bf;
      --accent-ink: #06181a;
      --accent-soft: #122c2f;
      --clay: #e0906a;
      --clay-soft: #2a1a12;
    }
  }
  :root[data-theme="dark"] {
    --paper: #0f1417;
    --surface: #161d21;
    --sunken: #10171a;
    --ink: #e8edef;
    --muted: #93a1a8;
    --line: #263136;
    --accent: #3fb6bf;
    --accent-ink: #06181a;
    --accent-soft: #122c2f;
    --clay: #e0906a;
    --clay-soft: #2a1a12;
  }

  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font-family: var(--sans);
    font-size: 16px;
    line-height: 1.55;
    -webkit-text-size-adjust: 100%;
  }
  .wrap {
    max-width: 34rem;
    margin: 0 auto;
    padding: 2rem 1.15rem 4rem;
    display: flex;
    flex-direction: column;
    gap: 2rem;
  }

  header { display: flex; flex-direction: column; gap: .6rem; }
  .eyebrow {
    font-family: var(--mono);
    font-size: .7rem;
    letter-spacing: .14em;
    text-transform: uppercase;
    color: var(--accent);
    margin: 0;
  }
  h1 {
    font-family: var(--mono);
    font-size: 1.55rem;
    line-height: 1.2;
    font-weight: 600;
    letter-spacing: -.02em;
    text-wrap: balance;
    margin: 0;
  }
  .lede { margin: 0; color: var(--muted); }

  ol.steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1.35rem;
    counter-reset: step;
  }
  ol.steps > li {
    counter-increment: step;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 1.1rem 1.1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: .7rem;
  }
  ol.steps > li::before {
    content: counter(step);
    font-family: var(--mono);
    font-size: .72rem;
    font-weight: 600;
    color: var(--accent);
    background: var(--accent-soft);
    border-radius: 5px;
    width: 1.6rem;
    height: 1.6rem;
    display: grid;
    place-items: center;
  }
  ol.steps h2 {
    font-family: var(--mono);
    font-size: 1rem;
    font-weight: 600;
    margin: 0;
    letter-spacing: -.01em;
  }
  ol.steps p { margin: 0; color: var(--muted); font-size: .93rem; }
  ol.steps p strong { color: var(--ink); font-weight: 600; }

  .btn {
    display: block;
    text-align: center;
    font-family: var(--mono);
    font-size: .95rem;
    font-weight: 600;
    text-decoration: none;
    padding: .85rem 1rem;
    border-radius: 8px;
    border: 1px solid transparent;
    background: var(--accent);
    color: var(--accent-ink);
    width: 100%;
    cursor: pointer;
  }
  .btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }

  textarea.code {
    width: 100%;
    height: 5.5rem;
    resize: vertical;
    font-family: var(--mono);
    font-size: .7rem;
    line-height: 1.4;
    color: var(--muted);
    background: var(--sunken);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: .6rem;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .copied { color: var(--accent); font-family: var(--mono); font-size: .8rem; min-height: 1.2em; }

  .platforms { display: flex; flex-direction: column; gap: .7rem; }
  .platform {
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: .8rem .9rem;
    background: var(--sunken);
  }
  .platform h3 {
    font-family: var(--mono);
    font-size: .75rem;
    letter-spacing: .1em;
    text-transform: uppercase;
    color: var(--accent);
    margin: 0 0 .45rem;
  }
  .platform ol { margin: 0; padding-left: 1.1rem; color: var(--muted); font-size: .9rem; }
  .platform li + li { margin-top: .3rem; }
  kbd {
    font-family: var(--mono);
    font-size: .82em;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: .05em .35em;
    color: var(--ink);
  }

  .note {
    border-left: 3px solid var(--clay);
    background: var(--clay-soft);
    border-radius: 0 8px 8px 0;
    padding: .8rem .9rem;
    font-size: .9rem;
  }
  .note p { margin: 0; color: var(--ink); }
  .note strong { font-family: var(--mono); font-size: .78rem; letter-spacing: .06em; text-transform: uppercase; color: var(--clay); display: block; margin-bottom: .3rem; }

  details {
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    padding: .9rem 1.1rem;
  }
  summary {
    font-family: var(--mono);
    font-size: .9rem;
    font-weight: 600;
    cursor: pointer;
    list-style-position: inside;
  }
  summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  details > .inner { margin-top: .9rem; display: flex; flex-direction: column; gap: 1.1rem; }
  details p.hint { margin: 0; color: var(--muted); font-size: .9rem; }

  .group-head {
    display: flex;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: .7rem;
    letter-spacing: .1em;
    text-transform: uppercase;
    color: var(--muted);
    border-bottom: 1px solid var(--line);
    padding-bottom: .35rem;
    margin: 0 0 .4rem;
  }
  ul.links { list-style: none; margin: 0; padding: 0; }
  ul.links a {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0 .6rem;
    padding: .5rem 0;
    text-decoration: none;
    color: var(--ink);
    border-bottom: 1px solid var(--line);
  }
  ul.links li:last-child a { border-bottom: 0; }
  ul.links .id { font-family: var(--mono); font-size: .82rem; color: var(--accent); }
  ul.links .ver {
    font-family: var(--mono);
    font-size: .75rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    grid-row: 1 / span 2;
    grid-column: 2;
    align-self: center;
  }
  ul.links .title { font-size: .84rem; color: var(--muted); grid-column: 1; }
  ul.links a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  footer { color: var(--muted); font-size: .82rem; border-top: 1px solid var(--line); padding-top: 1rem; }
  footer p { margin: 0 0 .4rem; }
  code { font-family: var(--mono); font-size: .85em; }
</style>

<div class="wrap">
  <header>
    <p class="eyebrow">SAP Business Accelerator Hub</p>
    <h1>Cloud ALM specs, straight to your phone</h1>
    <p class="lede">
      All ${catalog.count} SAP Cloud ALM OpenAPI specifications in one zip, downloaded by your own
      phone browser. No computer, no app, nothing installed.
    </p>
  </header>

  <ol class="steps">
    <li>
      <h2>Sign in to SAP</h2>
      <p>Tap below and sign in with your SAP Universal ID. It is free to create if you don't have
        one, and no Cloud ALM licence is needed.</p>
      <a class="btn" href="https://api.sap.com/" target="_blank" rel="noopener">Open api.sap.com</a>
    </li>

    <li>
      <h2>Copy the bookmarklet</h2>
      <p>This is the whole program. It runs in your browser and downloads the specs.</p>
      <button class="btn" id="copy" type="button">Copy to clipboard</button>
      <p class="copied" id="copied" role="status" aria-live="polite"></p>
      <textarea class="code" id="code" readonly spellcheck="false" aria-label="Bookmarklet code">${bookmarklet}</textarea>
      <p>If the button doesn't work, long-press inside the box, <strong>Select All</strong>, then
        <strong>Copy</strong>.</p>
    </li>

    <li>
      <h2>Save it as a bookmark</h2>
      <p>A bookmark whose address is code, rather than a web page. Both browsers hide this in a
        slightly different place.</p>
      <div class="platforms">
        <div class="platform">
          <h3>iPhone — Safari</h3>
          <ol>
            <li>On any page, tap <kbd>Share</kbd> → <kbd>Add Bookmark</kbd> → <kbd>Save</kbd>.</li>
            <li>Tap the <kbd>Bookmarks</kbd> icon → <kbd>Edit</kbd>.</li>
            <li>Tap that bookmark, clear the address, and paste the code.</li>
            <li>Name it <strong>Get CALM specs</strong> and tap <kbd>Done</kbd>.</li>
          </ol>
        </div>
        <div class="platform">
          <h3>Android — Chrome</h3>
          <ol>
            <li>On any page, tap <kbd>⋮</kbd> → the <kbd>☆</kbd> star icon.</li>
            <li>Tap <kbd>⋮</kbd> → <kbd>Bookmarks</kbd>, then the pencil to edit it.</li>
            <li>Replace the URL with the pasted code.</li>
            <li>Name it <strong>Get CALM specs</strong>.</li>
          </ol>
        </div>
      </div>
    </li>

    <li>
      <h2>Run it on api.sap.com</h2>
      <p>Go back to <strong>api.sap.com</strong>, signed in. On iPhone open
        <kbd>Bookmarks</kbd> and tap it. On Android type <strong>Get CALM specs</strong> in the
        address bar and pick the bookmark.</p>
      <p>It works through the ${catalog.count} APIs one at a time, then saves
        <code>sap-cloud-alm-openapi.zip</code> to Files or Downloads. An alert tells you how many
        it got.</p>
    </li>
  </ol>

  <div class="note">
    <p><strong>Why the sign-in is unavoidable</strong></p>
    <p>SAP serves these specs only to signed-in users — every download route redirects to login,
      and there is no public mirror. The bookmarklet doesn't get around that; it just reuses the
      session already in your browser. Your password goes to SAP's own login page and nowhere
      else.</p>
  </div>

  <details>
    <summary>If the bookmarklet won't run — tap the ${catalog.count} links</summary>
    <div class="inner">
      <p class="hint">Signed in, tap each link to save that specification, then in Files select
        them all and choose <strong>Compress</strong> to get a single zip. Slower, but it needs no
        bookmark at all.</p>
${linkList}
    </div>
  </details>

  <footer>
    <p>Catalogue harvested from SAP Business Accelerator Hub on
      ${escape(catalog.harvestedAt.slice(0, 10))} — ${catalog.count} APIs.</p>
    <p>Specifications are SAP's copyrighted material, retrieved with your own account.</p>
  </footer>
</div>

<script>
  const code = document.getElementById('code');
  const status = document.getElementById('copied');
  document.getElementById('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      status.textContent = 'Copied. Now save it as a bookmark.';
    } catch {
      // Clipboard access is often refused inside an embedded frame. Select it so the
      // long-press Copy menu is one tap away instead of leaving the user stuck.
      code.focus();
      code.select();
      code.setSelectionRange(0, code.value.length);
      status.textContent = 'Selected — now tap Copy.';
    }
  });
</script>
`;

const target = path.join(here, 'mobile.html');
await fs.writeFile(target, html, 'utf8');
console.log(`Wrote ${path.relative(process.cwd(), target)} (${html.length} chars, ${catalog.count} APIs)`);
