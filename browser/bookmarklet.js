/**
 * Phone-friendly variant of extract-specs.js, written to survive being squeezed into a
 * `javascript:` bookmark URL. Mobile browsers have no DevTools console, and a bookmarklet is
 * the only way to run code on a page there.
 *
 * Do not paste this file as-is. Run `npm run bookmarklet` to produce browser/bookmarklet.txt,
 * which is the single line that goes in the bookmark's URL field.
 *
 * Kept deliberately terse - every character survives into the URL. The readable, commented
 * implementation of the same job lives in extract-specs.js.
 */
(() => {
  const PACKAGE = 'SAPCloudALM';

  const T = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    T[i] = c >>> 0;
  }
  const crc = (b) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i += 1) c = T[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  /** Stored-entry zip. Unset header fields are legitimately zero, so they are left alone. */
  const zip = (E) => {
    const en = new TextEncoder();
    const L = [];
    const C = [];
    let o = 0;
    for (const e of E) {
      const n = en.encode(e.n);
      const c = crc(e.b);
      const s = e.b.length;
      const l = new Uint8Array(30 + n.length + s);
      const lv = new DataView(l.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(12, 33, true); // date: 1 Jan 1980, a valid DOS stamp (time stays 0)
      lv.setUint32(14, c, true);
      lv.setUint32(18, s, true);
      lv.setUint32(22, s, true);
      lv.setUint16(26, n.length, true);
      l.set(n, 30);
      l.set(e.b, 30 + n.length);
      L.push(l);
      const d = new Uint8Array(46 + n.length);
      const dv = new DataView(d.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(14, 33, true); // date, matching the local header
      dv.setUint32(16, c, true);
      dv.setUint32(20, s, true);
      dv.setUint32(24, s, true);
      dv.setUint16(28, n.length, true);
      dv.setUint32(42, o, true);
      d.set(n, 46);
      C.push(d);
      o += l.length;
    }
    const cs = C.reduce((a, x) => a + x.length, 0);
    const z = new Uint8Array(22);
    const zv = new DataView(z.buffer);
    zv.setUint32(0, 0x06054b50, true);
    zv.setUint16(8, E.length, true);
    zv.setUint16(10, E.length, true);
    zv.setUint32(12, cs, true);
    zv.setUint32(16, o, true);
    const parts = [...L, ...C, z];
    const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
    let p = 0;
    for (const x of parts) {
      out.set(x, p);
      p += x.length;
    }
    return out;
  };

  const run = async () => {
    try {
      if (location.hostname !== 'api.sap.com') {
        alert('Open api.sap.com and sign in first, then tap this bookmark again.');
        return;
      }
      const r = await fetch(
        `/odata/1.0/catalog.svc/ContentPackages('${PACKAGE}')/Artifacts?$format=json`,
        { credentials: 'include', headers: { accept: 'application/json' } },
      );
      const apis = (await r.json()).d.results.filter((a) => a.Type === 'API');
      const E = [];
      let bad = 0;
      for (const a of apis) {
        const q = await fetch(
          `/odata/1.0/catalog.svc/Artifacts(Name='${a.Name}',Type='API')/$value`,
          { credentials: 'include' },
        );
        if (!q.ok) {
          bad += 1;
          continue;
        }
        const b = new Uint8Array(await q.arrayBuffer());
        const isz = b[0] === 80 && b[1] === 75;
        if (!isz && new TextDecoder().decode(b.subarray(0, 600)).includes('fragmentAfterLogin')) {
          alert('Not signed in. Tap Log On at api.sap.com, then tap the bookmark again.');
          return;
        }
        E.push({ n: a.Name + (isz ? '.zip' : '.json'), b });
      }
      if (!E.length) {
        alert('Nothing downloaded.');
        return;
      }
      const u = URL.createObjectURL(new Blob([zip(E)], { type: 'application/zip' }));
      const el = document.createElement('a');
      el.href = u;
      el.download = 'sap-cloud-alm-openapi.zip';
      document.body.appendChild(el);
      el.click();
      el.remove();
      alert(`Done: ${E.length} specs${bad ? `, ${bad} failed` : ''}. Check Downloads / Files.`);
    } catch (e) {
      alert(`Error: ${e.message}`);
    }
  };

  globalThis.CALMBM = { zip, crc, run };
  if (typeof document !== 'undefined') void run();
})();
