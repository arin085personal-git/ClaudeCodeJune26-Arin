/**
 * Harvest the SAP Cloud ALM API catalogue from SAP Business Accelerator Hub.
 *
 * This step needs no credentials at all - the Hub's OData content package endpoint is
 * anonymous. It produces catalog/catalog.json, which the downloader then uses as its work
 * list, and which is useful on its own as an inventory of what Cloud ALM exposes.
 *
 *   npm run catalog
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import { areaOf, type Area } from './areas.ts';
import { CATALOG_PATH, apiOverviewUrl, fetchCalmArtifacts, type HubArtifact } from './hub.ts';

export interface CatalogEntry {
  id: string;
  title: string;
  description: string;
  version: string;
  /** REST or ODATAV4, as declared by the Hub. */
  protocol: string;
  /** ACTIVE or BETA, as declared by the Hub. */
  state: string;
  area: Area;
  hubUrl: string;
}

export interface Catalog {
  source: string;
  harvestedAt: string;
  count: number;
  apis: CatalogEntry[];
}

function toEntry(artifact: HubArtifact): CatalogEntry {
  return {
    id: artifact.Name,
    title: artifact.DisplayName ?? artifact.Name,
    description: artifact.Description ?? '',
    version: artifact.Version ?? '',
    protocol: artifact.SubType ?? 'UNKNOWN',
    state: artifact.State ?? 'UNKNOWN',
    area: areaOf(artifact.Name),
    hubUrl: apiOverviewUrl(artifact.Name),
  };
}

export async function buildCatalog(): Promise<Catalog> {
  const artifacts = await fetchCalmArtifacts();
  const apis = artifacts.map(toEntry);
  return {
    source: "https://api.sap.com/odata/1.0/catalog.svc/ContentPackages('SAPCloudALM')/Artifacts",
    harvestedAt: new Date().toISOString(),
    count: apis.length,
    apis,
  };
}

/** Read a previously harvested catalogue, or harvest a fresh one if none exists. */
export async function loadCatalog(): Promise<Catalog> {
  try {
    const raw = await fs.readFile(CATALOG_PATH, 'utf8');
    return JSON.parse(raw) as Catalog;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    console.log('No catalog/catalog.json yet - harvesting it first.');
    const catalog = await buildCatalog();
    await writeCatalog(catalog);
    return catalog;
  }
}

export async function writeCatalog(catalog: Catalog): Promise<void> {
  await fs.mkdir(path.dirname(CATALOG_PATH), { recursive: true });
  await fs.writeFile(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const catalog = await buildCatalog();
  await writeCatalog(catalog);

  const byArea = new Map<Area, CatalogEntry[]>();
  for (const api of catalog.apis) {
    const bucket = byArea.get(api.area) ?? [];
    bucket.push(api);
    byArea.set(api.area, bucket);
  }

  console.log(`SAP Cloud ALM APIs on SAP Business Accelerator Hub: ${catalog.count}\n`);
  for (const [area, apis] of [...byArea].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`${area} (${apis.length})`);
    for (const api of apis) {
      console.log(`  ${api.id.padEnd(22)} ${api.version.padEnd(8)} ${api.protocol.padEnd(8)} ${api.state.padEnd(7)} ${api.title}`);
    }
    console.log();
  }

  const unclassified = byArea.get('unclassified') ?? [];
  if (unclassified.length > 0) {
    console.warn(
      `Warning: ${unclassified.length} API(s) are not in AREA_MAP (src/areas.ts): ` +
        `${unclassified.map((api) => api.id).join(', ')}\n` +
        'SAP has likely added APIs to the package - add them to the map.',
    );
  }

  console.log(`Wrote ${path.relative(process.cwd(), CATALOG_PATH)}`);
  console.log('Next: `npm run login` (one time), then `npm run download`.');
}

if (import.meta.filename === process.argv[1]) {
  await main();
}
