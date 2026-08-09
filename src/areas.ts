/**
 * Which part of SAP Cloud ALM each API belongs to.
 *
 * SAP splits Cloud ALM into "for Implementation" and "for Operations", but the Business
 * Accelerator Hub ships all of them in one flat content package with no machine-readable
 * grouping. So the split is maintained here explicitly rather than guessed: an API that is
 * not listed is reported as `unclassified` and shows up in the console output, which is the
 * signal that SAP has added something and this map needs a line.
 *
 * `expectedService` is the `calm-<service>` segment of the API's server base path. The
 * downloader compares it against the base path in the specification it actually fetched and
 * warns on a mismatch, so a stale entry here surfaces instead of silently misfiling a spec.
 */

export type Area = 'implementation' | 'operations' | 'shared' | 'unclassified';

export const AREAS: readonly Area[] = ['implementation', 'operations', 'shared', 'unclassified'];

interface AreaEntry {
  area: Exclude<Area, 'unclassified'>;
  /** Human label, purely for console output. */
  label: string;
  /** Expected `calm-<service>` path segment, when known. */
  expectedService?: string;
}

export const AREA_MAP: Readonly<Record<string, AreaEntry>> = {
  // ---- SAP Cloud ALM for Implementation ----
  CALM_PJM: { area: 'implementation', label: 'Projects', expectedService: 'calm-projects' },
  CALM_TKM: { area: 'implementation', label: 'Tasks', expectedService: 'calm-tasks' },
  CALM_PH: { area: 'implementation', label: 'Process Hierarchy' },
  CALM_PM: { area: 'implementation', label: 'Process Scopes' },
  CALM_PMGE: { area: 'implementation', label: 'Custom Processes' },
  CALM_SD: { area: 'implementation', label: 'Documents' },
  CALM_CDM_ODATA: { area: 'implementation', label: 'Features' },
  CALM_TM: { area: 'implementation', label: 'Test Cases' },
  CALM_TM_PLAN: { area: 'implementation', label: 'Test Plans' },
  CALM_TEST_AUTOMATION: { area: 'implementation', label: 'Test Automation' },
  CALM_XLIB_APP: { area: 'implementation', label: 'Cross-Library Applications' },
  CALM_XLIB_CON: { area: 'implementation', label: 'Cross-Library Configurations' },
  CALM_XLIB_DEV: { area: 'implementation', label: 'Cross-Library Developments' },
  CALM_XLIB_INT: { area: 'implementation', label: 'Cross-Library Interfaces' },
  CALM_IAM: { area: 'implementation', label: 'Issues' },

  // ---- SAP Cloud ALM for Operations ----
  CALM_METRICS: { area: 'operations', label: 'Raw Metrics' },
  CALM_LOGS: { area: 'operations', label: 'Raw Logs' },
  CALM_TRACES: { area: 'operations', label: 'Raw Traces' },
  CALM_EVENT_SITUATIONS: { area: 'operations', label: 'Event Situations' },
  CALM_BSM: { area: 'operations', label: 'Status Events' },
  CALM_ITSM: { area: 'operations', label: 'ITSM' },
  CALM_RESOURCE_CHANGES: { area: 'operations', label: 'Resource Changes' },

  // ---- Used by both ----
  CALM_ANALYTICS: { area: 'shared', label: 'Analytics' },
  CALM_ANALYTICS_ODATA: { area: 'shared', label: 'Analytics (OData)' },
  CALM_LMS: { area: 'shared', label: 'Landscape' },
  CALM_SR: { area: 'shared', label: 'Service Request' },
};

export function areaOf(apiId: string): Area {
  return AREA_MAP[apiId]?.area ?? 'unclassified';
}

export function expectedServiceOf(apiId: string): string | undefined {
  return AREA_MAP[apiId]?.expectedService;
}

export function isArea(value: string): value is Area {
  return (AREAS as readonly string[]).includes(value);
}

/**
 * Pull the `calm-<service>` segment out of an OpenAPI server URL, e.g.
 * `https://{tenant}.{region}.alm.cloud.sap/api/calm-projects/v1` -> `calm-projects`.
 */
export function serviceFromServerUrl(serverUrl: string): string | undefined {
  return /\/(calm-[a-z0-9-]+)(?:\/|$)/i.exec(serverUrl)?.[1]?.toLowerCase();
}
