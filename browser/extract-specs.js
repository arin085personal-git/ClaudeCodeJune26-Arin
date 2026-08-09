/**
 * Extract every SAP Cloud ALM OpenAPI specification straight from your own browser.
 *
 * HOW TO USE
 *   1. Sign in at https://api.sap.com/ (free SAP Universal ID).
 *   2. Stay on an api.sap.com page and open DevTools (F12) -> Console.
 *   3. Chrome only: type  allow pasting  and press Enter the first time.
 *   4. Paste this whole file, press Enter.
 *   5. One zip lands in your Downloads folder.
 *
 * Nothing leaves your machine. The requests use the session cookie already in the tab, so no
 * password, token or cookie is ever copied anywhere. Re-run later with  CALM.run()
 *
 * Must be pasted on an api.sap.com page - the requests are same-origin by design.
 */
(() => {
  const PACKAGE = 'SAPCloudALM';
  const OUTPUT_NAME = 'sap-cloud-alm-openapi.zip';

  // ---------------------------------------------------------------- zip writer
  // Stored (uncompressed) entries only. SAP's payloads are already compressed, and a
  // store-only archive is small enough to get provably right by hand.

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /** MS-DOS timestamp pair used by the zip format. */
  function dosStamp(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
  }

  /** entries: [{ name: string, bytes: Uint8Array }] -> Uint8Array of a valid zip archive. */
  function buildZip(entries, now = new Date()) {
    const { time, day } = dosStamp(now);
    const encoder = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const entry of entries) {
      const name = encoder.encode(entry.name);
      const crc = crc32(entry.bytes);
      const size = entry.bytes.length;

      const local = new Uint8Array(30 + name.length + size);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true); // local file header signature
      localView.setUint16(4, 20, true); // version needed
      localView.setUint16(6, 0, true); // flags
      localView.setUint16(8, 0, true); // method 0 = stored
      localView.setUint16(10, time, true);
      localView.setUint16(12, day, true);
      localView.setUint32(14, crc, true);
      localView.setUint32(18, size, true); // compressed size
      localView.setUint32(22, size, true); // uncompressed size
      localView.setUint16(26, name.length, true);
      localView.setUint16(28, 0, true); // extra field length
      local.set(name, 30);
      local.set(entry.bytes, 30 + name.length);
      locals.push(local);

      const central = new Uint8Array(46 + name.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, 0x02014b50, true); // central directory signature
      centralView.setUint16(4, 20, true); // version made by
      centralView.setUint16(6, 20, true); // version needed
      centralView.setUint16(8, 0, true); // flags
      centralView.setUint16(10, 0, true); // method
      centralView.setUint16(12, time, true);
      centralView.setUint16(14, day, true);
      centralView.setUint32(16, crc, true);
      centralView.setUint32(20, size, true);
      centralView.setUint32(24, size, true);
      centralView.setUint16(28, name.length, true);
      centralView.setUint16(30, 0, true); // extra
      centralView.setUint16(32, 0, true); // comment
      centralView.setUint16(34, 0, true); // disk number start
      centralView.setUint16(36, 0, true); // internal attributes
      centralView.setUint32(38, 0, true); // external attributes
      centralView.setUint32(42, offset, true); // offset of local header
      central.set(name, 46);
      centrals.push(central);

      offset += local.length;
    }

    const centralSize = centrals.reduce((total, part) => total + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true); // end of central directory signature
    endView.setUint16(4, 0, true); // this disk
    endView.setUint16(6, 0, true); // disk with central directory
    endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    endView.setUint16(20, 0, true); // comment length

    const parts = [...locals, ...centrals, end];
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const archive = new Uint8Array(total);
    let cursor = 0;
    for (const part of parts) {
      archive.set(part, cursor);
      cursor += part.length;
    }
    return archive;
  }

  // ---------------------------------------------------------------- hub access

  function isLoginShim(bytes) {
    const head = new TextDecoder().decode(bytes.subarray(0, 600));
    return head.includes('fragmentAfterLogin') || head.includes('loginservice?redirectTo');
  }

  /** The content package listing is public; this works signed in or out. */
  async function listApis() {
    const url = `/odata/1.0/catalog.svc/ContentPackages('${PACKAGE}')/Artifacts?$format=json`;
    const response = await fetch(url, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Could not list APIs: HTTP ${response.status}`);
    const payload = await response.json();
    return payload.d.results
      .filter((artifact) => artifact.Type === 'API')
      .sort((a, b) => a.Name.localeCompare(b.Name));
  }

  async function fetchSpec(apiId) {
    const url = `/odata/1.0/catalog.svc/Artifacts(Name='${apiId}',Type='API')/$value`;
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) return { ok: false, reason: 'empty response' };

    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!zipped && isLoginShim(bytes)) return { ok: false, reason: 'not signed in' };

    return { ok: true, bytes, extension: zipped ? 'zip' : 'json' };
  }

  // ---------------------------------------------------------------- entry point

  async function run() {
    if (location.hostname !== 'api.sap.com') {
      console.error('Run this on an api.sap.com page - the requests are same-origin.');
      return;
    }

    console.log('Listing SAP Cloud ALM APIs...');
    const apis = await listApis();
    console.log(`Found ${apis.length}. Fetching specifications...`);

    const entries = [];
    const failures = [];

    for (const api of apis) {
      const result = await fetchSpec(api.Name);
      if (result.ok) {
        entries.push({ name: `${api.Name}.${result.extension}`, bytes: result.bytes });
        console.log(`  ok    ${api.Name}  (${result.extension}, ${result.bytes.length} bytes)`);
      } else {
        failures.push(`${api.Name}: ${result.reason}`);
        console.warn(`  fail  ${api.Name}  ${result.reason}`);
      }
    }

    if (failures.some((line) => line.includes('not signed in'))) {
      console.error('\nYou are not signed in. Click "Log On" at the top right, then run CALM.run()');
      return;
    }
    if (entries.length === 0) {
      console.error('\nNothing downloaded.');
      return;
    }

    // A manifest so the archive says where it came from and when.
    entries.push({
      name: 'manifest.json',
      bytes: new TextEncoder().encode(
        `${JSON.stringify(
          {
            source: 'SAP Business Accelerator Hub',
            package: PACKAGE,
            extractedAt: new Date().toISOString(),
            count: entries.length,
            apis: apis.map((api) => ({
              id: api.Name,
              title: api.DisplayName,
              version: api.Version,
              protocol: api.SubType,
              state: api.State,
            })),
          },
          null,
          2,
        )}\n`,
      ),
    });

    const archive = buildZip(entries);
    const blob = new Blob([archive], { type: 'application/zip' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = OUTPUT_NAME;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);

    console.log(
      `\nDone. ${entries.length - 1} specification(s) -> ${OUTPUT_NAME} ` +
        `(${(archive.length / 1024).toFixed(1)} KiB)`,
    );
    if (failures.length > 0) console.warn(`Failed: ${failures.join(', ')}`);
  }

  globalThis.CALM = { run, buildZip, crc32, listApis, fetchSpec };

  // Auto-run in a browser; stay inert when loaded by the test harness.
  if (typeof document !== 'undefined') void run();
})();
