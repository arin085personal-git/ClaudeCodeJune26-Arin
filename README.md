# SAP Cloud ALM OpenAPI specifications

Downloads the OpenAPI specifications for the **SAP Cloud ALM** APIs from
[SAP Business Accelerator Hub](https://api.sap.com/package/SAPCloudALM), sorted into
*for Implementation*, *for Operations* and shared, ready to feed into codegen or your own
tooling.

## The one thing to know first

**The specification files require a sign-in to api.sap.com. There is no way around it.**

Everything *about* the APIs is public — the catalogue below runs with no credentials at all.
The specification bytes are not: every route that serves them (`.../$value`, `/api/<id>/download`,
`/api/<id>/resource`, ORD) answers with an HTML page that redirects to SAP's identity provider.
`APIKey` and `Authorization` headers are ignored, `robots.txt` disallows all crawlers, and there
is no public mirror of the raw specs.

The good news: the account is **free and takes a couple of minutes**. You need a
[SAP Universal ID](https://accounts.sap.com) — *not* a Cloud ALM licence, tenant, subscription,
or API key. Any free SAP account can download these.

## Usage

```bash
npm install
npx playwright install chromium   # first time only

npm run catalog     # no credentials needed
npm run login       # one time, opens a browser window
npm run download    # all 26 specifications
npm run package     # bundle them into dist/*.zip
```

### `npm run catalog` — no credentials

Harvests the public Hub catalogue into `catalog/catalog.json`: every Cloud ALM API with its id,
title, description, version, protocol (REST / ODATAV4), lifecycle state (ACTIVE / BETA) and area.
Useful on its own as an inventory, and used by `download` as its work list.

### `npm run login` — one time

Opens a real browser window at api.sap.com. Sign in with your SAP Universal ID — SSO and MFA are
fine, it just waits for you. On success the session is saved to `auth.json` and the window closes.

`auth.json` is a live credential and is gitignored. Never commit it.

This needs a desktop session, so it cannot run on a headless server or in CI.

### Running without a browser: `SAP_HUB_COOKIE`

Some machines cannot run Chromium at all — headless servers, CI, locked-down containers. For
those, hand the downloader a session cookie instead and it skips the browser entirely:

```bash
export SAP_HUB_COOKIE='<the whole Cookie header from a signed-in api.sap.com request>'
npm run download
```

To get it: signed in at api.sap.com, open DevTools → **Network**, click any request to
`api.sap.com`, and copy the full value of the `Cookie:` request header.

That value is a live session — anyone holding it is signed in as you until it expires. Treat it
like a password, keep it out of commits and shell history, and sign out of api.sap.com when you
are done to invalidate it. `npm run login` avoids the issue entirely by keeping the session on
your own disk, so prefer that when a browser is available.

In cookie mode the reference-page fallback is unavailable, since that one genuinely needs a
browser. The artifact route (including ZIP unpacking) is all that runs.

### `npm run download`

```bash
npm run download                              # everything
npm run download -- --area=implementation     # just the "for Implementation" APIs
npm run download -- --only=CALM_PJM,CALM_TKM
npm run download -- --force                   # re-fetch even if unchanged
npm run download -- --no-raw                  # skip keeping SAP's original payloads
npm run download -- --help
```

Writes `specs/<area>/<ID>.json` plus a summary in `specs/index.json`. Re-running skips APIs whose
catalogue version has not moved, so it is cheap to run on a schedule. If the saved session has
expired, it says so and exits rather than writing the login page to disk as a spec.

Two strategies are tried per API. First the OData artifact media resource — SAP does not document
whether that serves the bare document or a ZIP bundle, so both are handled: a ZIP is unpacked and
the specification lifted out of it. If that yields nothing, the API reference page is opened and
the specification is picked out of the page's own network traffic — the page cannot render without
loading it, so this keeps working even if SAP changes the download URL.

## No Node, no install: the browser snippet

[`browser/extract-specs.js`](browser/extract-specs.js) does the whole job from your own browser.
Nothing is installed and no credential moves anywhere — it reuses the session already in the tab.

1. Sign in at <https://api.sap.com/> ("Log On", top right).
2. Stay on an api.sap.com page, open DevTools (F12) → **Console**.
3. Chrome only, first time: type `allow pasting` and press Enter.
4. Paste the whole file, press Enter.
5. `sap-cloud-alm-openapi.zip` lands in your Downloads folder.

It lists the APIs from the public catalogue, fetches each specification, and bundles them with a
`manifest.json` recording ids, versions, protocols and states. Whatever SAP returns is stored
untouched — `.zip` if SAP serves an archive, `.json` if it serves the bare document. Re-run any
time with `CALM.run()`.

If it reports `not signed in`, the session lapsed: click Log On and run `CALM.run()` again.

## Zip files

There are two different zips in play, so it is worth being precise about which you want.

**SAP's own archives.** Whatever SAP serves is kept byte-for-byte in `specs/raw/<ID>.zip`
(or `.json`, depending on what comes back) alongside the extracted document. This is on by
default; pass `--no-raw` to skip it. If your tool wants SAP's original bundle rather than the
unpacked JSON, this is the one.

**Bundles built here.** `npm run package` collects the extracted specifications into:

```
dist/sap-cloud-alm-implementation.zip
dist/sap-cloud-alm-operations.zip
dist/sap-cloud-alm-shared.zip
dist/sap-cloud-alm-all.zip
```

Each archive also carries `index.json` and `catalog.json`, so it is self-describing once it
leaves this repo. `npm run package -- --area=implementation` builds just that one. `dist/` is
gitignored since it is reproducible from `specs/`.

Both require a completed `npm run download`, which requires the sign-in. There is no zip to
build before that.

## Areas

SAP splits Cloud ALM into *for Implementation* and *for Operations*, but the Hub ships all the
APIs in one flat package with no machine-readable grouping. The split therefore lives in
[`src/areas.ts`](src/areas.ts) as an explicit map. Currently 15 implementation, 7 operations,
4 shared.

An API that is not in the map is reported as `unclassified` and called out in the console rather
than being guessed at — that is the signal SAP has added something and the map needs a line. The
downloader also cross-checks each spec's `calm-<service>` base path against the map and warns on a
mismatch, so a stale entry surfaces instead of quietly misfiling a spec.

## Development

```bash
npm run typecheck
npm test
```

The self-tests cover specification recognition, login-page detection and area classification —
the parts that work without credentials. The authenticated download cannot be exercised without
an SAP account.

## Note on the downloaded content

The specifications are SAP's copyrighted material, redistributed here only as a build input.
`specs/` is committed so codegen diffs are reviewable; drop it into `.gitignore` if you would
rather not vendor them.
