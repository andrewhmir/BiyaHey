import type { LegDto } from '@biyahey/shared';

/**
 * Rider-facing community route submission builder.
 *
 * The app has no accounts and stores nothing server-side: a draft becomes a
 * prefilled GitHub issue (or a downloadable YAML file) that a maintainer takes
 * through `docs/COMMUNITY-ROUTES.md`. This module is pure so it can be unit
 * tested under the repo's node-only vitest setup; the screen owns the form, the
 * copy and the clipboard/download plumbing.
 */

/** What the rider is sending: a brand-new route, or a fix to an existing one. */
export type CommunityKind = 'route-add' | 'route-correction';
/** The two vehicle modes a community submission may describe. */
export type CommunityMode = 'jeepney' | 'uv-express' | 'bus';

/** Machine-readable draft error; the screen maps codes to localized copy. */
export type DraftErrorCode = 'required' | 'format' | 'range' | 'licence' | 'unchanged';

/** One validation failure: which form field, and which error code to localise. */
export interface CommunityDraftError {
  field: string;
  code: DraftErrorCode;
}

/**
 * One rider's draft. Blank text and `null` numbers mean "not provided"; for a
 * correction they mean "leave this field unchanged". The builder normalizes
 * whitespace, uppercases the route code and drops blank list entries.
 */
export interface CommunityDraft {
  kind: CommunityKind;
  mode: CommunityMode;
  /** New route code for an add, target code for a correction. */
  code: string;
  name: string;
  endpoints: [string, string];
  viaRoads: string[];
  stopLandmarks: string[];
  headwayPeakMin: number | null;
  headwayOffpeakMin: number | null;
  typicalLengthKm: number | null;
  operator: string | null;
  contributor: string;
  evidenceUrl: string;
  notes: string;
  licenceAccepted: boolean;
}

/** The repository whose issue tracker receives submissions by default. */
export const DEFAULT_COMMUNITY_REPO_URL = 'https://github.com/andrewhmir/BiyaHey';
/** Public workflow, linked from the contribute screen and the issue body. */
export const COMMUNITY_DOCS_PATH = 'docs/COMMUNITY-ROUTES.md';

const CODE_PATTERN = /^[A-Z0-9]{2,8}$/;
const HTTPS_PATTERN = /^https:\/\/\S+$/;

/** The configured fork's repository URL, or the upstream project. */
export function communityRepoUrl(): string {
  const configured = import.meta.env.VITE_COMMUNITY_REPO_URL as string | undefined;
  const trimmed = configured?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : DEFAULT_COMMUNITY_REPO_URL;
}

function blank(value: string): boolean {
  return value.trim().length === 0;
}

function cleanList(values: readonly string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function normaliseCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Which optional fields a correction actually changes, in schema key spelling.
 *
 * Exported for the platform API builder: the in-app submission and the YAML row
 * must decide "changed vs unchanged" with the same rule.
 */
export function changedCorrectionFields(draft: CommunityDraft): string[] {
  const fields: string[] = [];
  if (!blank(draft.name)) fields.push('name');
  if (draft.endpoints.some((endpoint) => !blank(endpoint))) fields.push('endpoints');
  if (cleanList(draft.viaRoads).length > 0) fields.push('via_roads');
  if (cleanList(draft.stopLandmarks).length > 0) fields.push('stop_landmarks');
  if (draft.headwayPeakMin !== null) fields.push('headway_peak_min');
  if (draft.headwayOffpeakMin !== null) fields.push('headway_offpeak_min');
  if (draft.typicalLengthKm !== null) fields.push('typical_length_km');
  if (draft.operator !== null && !blank(draft.operator)) fields.push('operator');
  return fields;
}

function validateNumber(
  errors: CommunityDraftError[],
  field: string,
  value: number | null,
  mode: 'integer' | 'decimal',
): void {
  if (value === null) return;
  const valid =
    Number.isFinite(value) &&
    value > 0 &&
    (mode === 'integer' ? Number.isInteger(value) : true);
  if (!valid) errors.push({ field, code: 'range' });
}

/**
 * Check a draft against the rules a maintainer would apply.
 *
 * Pure, so the screen can run it on every keystroke and use it to gate the
 * download/issue actions. It returns every failure rather than the first, so
 * the form can mark all bad fields at once. For a correction, blank optional
 * fields mean "leave unchanged", which is why at least one field must change.
 */
export function validateCommunityDraft(draft: CommunityDraft): CommunityDraftError[] {
  const errors: CommunityDraftError[] = [];
  if (blank(draft.contributor)) errors.push({ field: 'contributor', code: 'required' });
  if (blank(draft.evidenceUrl)) {
    errors.push({ field: 'evidenceUrl', code: 'required' });
  } else if (!HTTPS_PATTERN.test(draft.evidenceUrl.trim())) {
    errors.push({ field: 'evidenceUrl', code: 'format' });
  }
  if (!draft.licenceAccepted) errors.push({ field: 'licenceAccepted', code: 'licence' });

  const code = normaliseCode(draft.code);
  if (code.length === 0) {
    errors.push({ field: 'code', code: 'required' });
  } else if (!CODE_PATTERN.test(code)) {
    errors.push({ field: 'code', code: 'format' });
  }

  if (draft.kind === 'route-add') {
    if (blank(draft.name)) errors.push({ field: 'name', code: 'required' });
    if (draft.endpoints.some((endpoint) => blank(endpoint))) {
      errors.push({ field: 'endpoints', code: 'required' });
    }
    if (cleanList(draft.stopLandmarks).length < 2) {
      errors.push({ field: 'stopLandmarks', code: 'required' });
    }
  } else {
    const fields = changedCorrectionFields(draft);
    if (fields.length === 0) {
      errors.push({ field: 'fields', code: 'unchanged' });
    }
    if (fields.includes('endpoints') && draft.endpoints.some((endpoint) => blank(endpoint))) {
      errors.push({ field: 'endpoints', code: 'required' });
    }
    if (
      fields.includes('stop_landmarks') &&
      cleanList(draft.stopLandmarks).length < 2
    ) {
      errors.push({ field: 'stopLandmarks', code: 'required' });
    }
  }

  validateNumber(errors, 'headwayPeakMin', draft.headwayPeakMin, 'integer');
  validateNumber(errors, 'headwayOffpeakMin', draft.headwayOffpeakMin, 'integer');
  validateNumber(errors, 'typicalLengthKm', draft.typicalLengthKm, 'decimal');

  return errors;
}

/**
 * The groups of fields a rider can tick to correct.
 *
 * A correction starts by picking an existing route and then choosing which
 * parts of it are wrong; the screen clears the fields of every un-ticked group
 * so the builder's "blank means unchanged" rule keeps the rest of the row.
 */
export type CorrectionScope = 'name' | 'landmarks' | 'via' | 'service';

/** The scopes in display order; matches the order `changedScopes` reports. */
export const CORRECTION_SCOPES: readonly CorrectionScope[] = [
  'name',
  'landmarks',
  'via',
  'service',
];

/**
 * Blank exactly the fields of the scopes the rider removed.
 *
 * `name` owns the route name *and* both endpoints, because the two are the
 * same published identity in the registry row. Nothing outside the removed
 * scopes is touched, so the untouched fields keep travelling to the payload as
 * "leave unchanged".
 */
export function clearFieldsForScopes(
  draft: CommunityDraft,
  removed: readonly CorrectionScope[],
): CommunityDraft {
  const drop = new Set(removed);
  return {
    ...draft,
    ...(drop.has('name') ? { name: '', endpoints: ['', ''] as [string, string] } : {}),
    ...(drop.has('landmarks') ? { stopLandmarks: [] } : {}),
    ...(drop.has('via') ? { viaRoads: [] } : {}),
    ...(drop.has('service')
      ? {
          headwayPeakMin: null,
          headwayOffpeakMin: null,
          typicalLengthKm: null,
          operator: null,
        }
      : {}),
  };
}

/**
 * The inverse of `clearFieldsForScopes`: the scopes whose fields currently
 * hold a value, in `CORRECTION_SCOPES` order.
 *
 * The screen uses this to preselect the groups a rider has already filled, so
 * ticking one and submitting cannot accidentally claim a change the draft does
 * not actually carry.
 */
export function changedScopes(draft: CommunityDraft): CorrectionScope[] {
  const scopes: CorrectionScope[] = [];
  if (!blank(draft.name) || draft.endpoints.some((endpoint) => !blank(endpoint))) {
    scopes.push('name');
  }
  if (cleanList(draft.stopLandmarks).length > 0) scopes.push('landmarks');
  if (cleanList(draft.viaRoads).length > 0) scopes.push('via');
  if (
    draft.headwayPeakMin !== null ||
    draft.headwayOffpeakMin !== null ||
    draft.typicalLengthKm !== null ||
    (draft.operator !== null && !blank(draft.operator))
  ) {
    scopes.push('service');
  }
  return scopes;
}

/**
 * Normalize a draft into the exact values the payload uses.
 *
 * Exported so the platform API body and the YAML row share one normalization
 * (trimmed text, uppercased code, no blank list entries) instead of drifting.
 */
export function normaliseCommunityDraft(draft: CommunityDraft): CommunityDraft {
  return {
    ...draft,
    code: normaliseCode(draft.code),
    name: draft.name.trim(),
    endpoints: [draft.endpoints[0].trim(), draft.endpoints[1].trim()],
    viaRoads: cleanList(draft.viaRoads),
    stopLandmarks: cleanList(draft.stopLandmarks),
    operator: draft.operator === null ? null : draft.operator.trim() || null,
    contributor: draft.contributor.trim(),
    evidenceUrl: draft.evidenceUrl.trim(),
    notes: draft.notes.trim(),
  };
}

/** The suggested stable id; a maintainer may rename it on merge. */
export function suggestedSubmissionId(draft: CommunityDraft, today: Date = new Date()): string {
  const year = today.getUTCFullYear().toString().padStart(4, '0');
  const month = (today.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = today.getUTCDate().toString().padStart(2, '0');
  const slug = normaliseCode(draft.code).toLowerCase().replace(/[^a-z0-9-]/g, '');
  const suffix = draft.kind === 'route-add' ? 'add' : 'fix';
  return `sub-${year}${month}${day}-${slug}-${suffix}`;
}

/** A YAML double-quoted scalar. JSON escaping is valid YAML double-quoted syntax. */
function scalar(value: string): string {
  return JSON.stringify(value);
}

function blockList(name: string, values: readonly string[], indent: string): string[] {
  const lines = [`${indent}${name}:`];
  for (const value of values) {
    lines.push(`${indent}  - ${scalar(value)}`);
  }
  return lines;
}

function routeFieldsLines(draft: CommunityDraft, indent: string): string[] {
  return [
    `${indent}code: ${scalar(draft.code)}`,
    `${indent}name: ${scalar(draft.name)}`,
    `${indent}mode: ${scalar(draft.mode)}`,
    ...blockList('endpoints', draft.endpoints, indent),
    ...(draft.viaRoads.length > 0
      ? blockList('via_roads', draft.viaRoads, indent)
      : [`${indent}via_roads: []`]),
    ...blockList('stop_landmarks', draft.stopLandmarks, indent),
    `${indent}headway_peak_min: ${draft.headwayPeakMin === null ? 'null' : draft.headwayPeakMin}`,
    `${indent}headway_offpeak_min: ${draft.headwayOffpeakMin === null ? 'null' : draft.headwayOffpeakMin}`,
    `${indent}typical_length_km: ${draft.typicalLengthKm === null ? 'null' : draft.typicalLengthKm}`,
    `${indent}operator: ${draft.operator === null ? 'null' : scalar(draft.operator)}`,
  ];
}

function correctionFieldsLines(draft: CommunityDraft, indent: string): string[] {
  const lines: string[] = [];
  if (!blank(draft.name)) lines.push(`${indent}name: ${scalar(draft.name)}`);
  if (!blank(draft.endpoints[0]) && !blank(draft.endpoints[1])) {
    lines.push(...blockList('endpoints', draft.endpoints, indent));
  }
  if (draft.viaRoads.length > 0) {
    lines.push(...blockList('via_roads', draft.viaRoads, indent));
  }
  if (draft.stopLandmarks.length > 0) {
    lines.push(...blockList('stop_landmarks', draft.stopLandmarks, indent));
  }
  if (draft.headwayPeakMin !== null) {
    lines.push(`${indent}headway_peak_min: ${draft.headwayPeakMin}`);
  }
  if (draft.headwayOffpeakMin !== null) {
    lines.push(`${indent}headway_offpeak_min: ${draft.headwayOffpeakMin}`);
  }
  if (draft.typicalLengthKm !== null) {
    lines.push(`${indent}typical_length_km: ${draft.typicalLengthKm}`);
  }
  if (draft.operator !== null) lines.push(`${indent}operator: ${scalar(draft.operator)}`);
  return lines;
}

/**
 * Render the draft as a `pending` registry row.
 *
 * @throws RangeError when the draft has validation errors; the screen validates
 *   first and only calls this for a clean draft.
 */
export function draftToSubmissionYaml(
  draft: CommunityDraft,
  options: { id?: string; today?: Date } = {},
): { id: string; yaml: string } {
  const errors = validateCommunityDraft(draft);
  if (errors.length > 0) {
    throw new RangeError(
      `cannot build a submission from an invalid draft: ${errors
        .map((error) => `${error.field}:${error.code}`)
        .join(', ')}`,
    );
  }
  const value = normaliseCommunityDraft(draft);
  const id = options.id ?? suggestedSubmissionId(value, options.today);
  const submittedAt = (options.today ?? new Date()).toISOString().slice(0, 10);
  const lines: string[] = ['submissions:', `  - id: ${scalar(id)}`, `    kind: ${scalar(value.kind)}`];
  lines.push('    status: "pending"');
  lines.push(`    contributor: ${scalar(value.contributor)}`);
  lines.push(`    submitted_at: ${scalar(submittedAt)}`);
  lines.push(`    evidence_url: ${scalar(value.evidenceUrl)}`);
  if (value.kind === 'route-add') {
    lines.push('    route:');
    lines.push(...routeFieldsLines(value, '      '));
  } else {
    lines.push('    patch:');
    lines.push('      target:');
    lines.push(`        code: ${scalar(value.code)}`);
    lines.push(`        mode: ${scalar(value.mode)}`);
    lines.push('      fields:');
    lines.push(...correctionFieldsLines(value, '        '));
  }
  if (value.notes.length > 0) lines.push(`    notes: ${scalar(value.notes)}`);
  return { id, yaml: `${lines.join('\n')}\n` };
}

/**
 * Prefill a GitHub issue with the draft's YAML and the contributor checklist.
 * GitHub issue bodies are Markdown, so the registry row travels in a fenced
 * block that a maintainer can copy verbatim.
 */
export function buildCommunityIssueUrl(draft: CommunityDraft, repoUrl: string): string {
  const { id, yaml } = draftToSubmissionYaml(draft);
  const value = normaliseCommunityDraft(draft);
  const action = value.kind === 'route-add' ? 'Route submission' : 'Route correction';
  const title = `${action}: ${value.mode} ${value.code}${
    value.name.length > 0 ? ` — ${value.name}` : ''
  }`;
  const body = [
    '<!-- BiyaHey! community route submission from the app\'s /contribute screen.',
    '     Only a maintainer may move the row to status: verified after checking',
    `     the evidence. Workflow: ${COMMUNITY_DOCS_PATH} -->`,
    '',
    '## Community route submission',
    '',
    '```yaml',
    yaml.trimEnd(),
    '```',
    '',
    '## Contributor checklist',
    '',
    '- [ ] The evidence URL above shows this route or correction.',
    '- [ ] At least two named stop landmarks resolve to OSM stops.',
    '- [ ] The row is dedicated to the public domain (CC0 1.0).',
    '',
    `Proposed registry id: \`${id}\``,
  ].join('\n');
  const url = new URL(`${repoUrl.replace(/\/+$/, '')}/issues/new`);
  url.searchParams.set('title', title);
  url.searchParams.set('body', body);
  url.searchParams.set('labels', 'community-route');
  return url.toString();
}

/** True when a leg used a verified community submission (provenance badge). */
export function isCommunityLeg(leg: Pick<LegDto, 'sourceIds'>): boolean {
  return leg.sourceIds.includes('crowd-reports');
}
