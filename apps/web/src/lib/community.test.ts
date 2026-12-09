import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  CORRECTION_SCOPES,
  buildCommunityIssueUrl,
  changedScopes,
  clearFieldsForScopes,
  draftToSubmissionYaml,
  isCommunityLeg,
  validateCommunityDraft,
  type CommunityDraft,
} from './community';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCHEMA_FILE = join(REPO_ROOT, 'data', 'community', 'schema', 'route-submissions.schema.json');

/** The real registry schema: generated YAML must satisfy the same contract. */
const validateSubmissionDocument = new Ajv({ allErrors: true, strict: false }).compile(
  JSON.parse(readFileSync(SCHEMA_FILE, 'utf8')),
);

function addDraft(overrides: Partial<CommunityDraft> = {}): CommunityDraft {
  return {
    kind: 'route-add',
    mode: 'jeepney',
    code: 'T123',
    name: 'Bagong Silang - Novaliches via Quirino Highway',
    endpoints: ['Bagong Silang', 'Novaliches'],
    viaRoads: ['Quirino Highway'],
    stopLandmarks: ['Bagong Silang', 'Quirino Highway', 'Novaliches'],
    headwayPeakMin: null,
    headwayOffpeakMin: null,
    typicalLengthKm: null,
    operator: null,
    contributor: 'rider-one',
    evidenceUrl: 'https://example.org/route-notice/t123',
    notes: 'Fare looked like P15; fare changes are not applied in v1.',
    licenceAccepted: true,
    ...overrides,
  };
}

function correctionDraft(overrides: Partial<CommunityDraft> = {}): CommunityDraft {
  return {
    ...addDraft(),
    kind: 'route-correction',
    code: 'T101',
    name: 'Bagong Silang - Novaliches via Quirino Highway (corrected)',
    evidenceUrl: 'https://example.org/operator-notice/t101',
    ...overrides,
  };
}

describe('validateCommunityDraft', () => {
  it('accepts a complete route-add draft', () => {
    expect(validateCommunityDraft(addDraft())).toEqual([]);
  });

  it('requires a contributor, an https evidence URL and the CC0 consent', () => {
    const errors = validateCommunityDraft(
      addDraft({ contributor: '', evidenceUrl: 'http://example.org/x', licenceAccepted: false }),
    );

    expect(errors).toEqual(
      expect.arrayContaining([
        { field: 'contributor', code: 'required' },
        { field: 'evidenceUrl', code: 'format' },
        { field: 'licenceAccepted', code: 'licence' },
      ]),
    );
  });

  it('requires a code, a name, both endpoints and at least two landmarks', () => {
    const errors = validateCommunityDraft(
      addDraft({ code: 't', name: ' ', endpoints: ['A', ''], stopLandmarks: ['Only one'] }),
    );

    expect(errors.map((error) => error.field)).toEqual(
      expect.arrayContaining(['code', 'name', 'endpoints', 'stopLandmarks']),
    );
  });

  it('requires a target code for a correction', () => {
    const errors = validateCommunityDraft(correctionDraft({ code: '' }));

    expect(errors).toContainEqual({ field: 'code', code: 'required' });
  });

  it('requires a correction to actually change a field', () => {
    const errors = validateCommunityDraft(
      correctionDraft({
        name: '',
        endpoints: ['', ''],
        viaRoads: [],
        stopLandmarks: [],
        operator: null,
      }),
    );

    expect(errors).toContainEqual({ field: 'fields', code: 'unchanged' });
  });
});

describe('draftToSubmissionYaml', () => {
  it('emits YAML that validates against the real registry schema', () => {
    const { id, yaml } = draftToSubmissionYaml(addDraft(), { today: new Date('2026-11-27') });

    const document = parse(yaml) as { submissions: unknown[] };
    expect(validateSubmissionDocument(document)).toBe(true);
    expect(id).toMatch(/^sub-20261127-[a-z0-9-]+$/);
    expect((document.submissions[0] as { status: string }).status).toBe('pending');
  });

  it('emits a schema-valid correction with only the changed fields', () => {
    const { yaml } = draftToSubmissionYaml(
      correctionDraft({
        name: '',
        endpoints: ['', ''],
        viaRoads: [],
        operator: null,
        stopLandmarks: ['Bagong Silang', 'Quirino Highway', 'Novaliches'],
      }),
      { id: 'sub-20261127-t101' },
    );

    const document = parse(yaml) as {
      submissions: { patch: { target: { code: string }; fields: Record<string, unknown> } }[];
    };
    expect(validateSubmissionDocument(document)).toBe(true);
    const [submission] = document.submissions;
    expect(submission?.patch.target.code).toBe('T101');
    expect(submission?.patch.fields.stop_landmarks).toEqual([
      'Bagong Silang',
      'Quirino Highway',
      'Novaliches',
    ]);
    // Blank name/operator/headways mean "unchanged", not a null write.
    expect(Object.keys(submission?.patch.fields ?? {}).sort()).toEqual(['stop_landmarks']);
  });

  it('escapes newlines and quotes instead of letting a value break the YAML', () => {
    const hostile = 'Line one\ninjected: true\n"quoted"';
    const { yaml } = draftToSubmissionYaml(addDraft({ name: hostile }));

    const document = parse(yaml) as { submissions: { route: { name: string } }[] };
    expect(document.submissions[0]?.route.name).toBe(hostile);
    expect(validateSubmissionDocument(document)).toBe(true);
  });
});

describe('buildCommunityIssueUrl', () => {
  it('prefills the issue title and a fenced YAML body', () => {
    const url = new URL(
      buildCommunityIssueUrl(addDraft(), 'https://github.com/example/repo/'),
    );

    expect(url.origin + url.pathname).toBe('https://github.com/example/repo/issues/new');
    expect(url.searchParams.get('title')).toContain('T123');
    const body = url.searchParams.get('body') ?? '';
    expect(body).toContain('```yaml');
    expect(body).toContain('kind: "route-add"');
    expect(body).toContain('CC0');
  });
});

describe('isCommunityLeg', () => {
  it('is true only when the leg cites the community source', () => {
    expect(isCommunityLeg({ sourceIds: ['osm', 'crowd-reports'] })).toBe(true);
    expect(isCommunityLeg({ sourceIds: ['osm'] })).toBe(false);
  });
});

describe('clearFieldsForScopes / changedScopes', () => {
  /** A correction that has filled in every scope, so each removal is observable. */
  function fullCorrection(): CommunityDraft {
    return correctionDraft({
      headwayPeakMin: 8,
      headwayOffpeakMin: 12,
      typicalLengthKm: 12.5,
      operator: 'LTO',
    });
  }

  it('clears only the fields of the removed scope', () => {
    const full = fullCorrection();

    const nameCleared = clearFieldsForScopes(full, ['name']);
    expect(nameCleared.name).toBe('');
    expect(nameCleared.endpoints).toEqual(['', '']);
    expect(nameCleared.stopLandmarks).toEqual(full.stopLandmarks);
    expect(nameCleared.viaRoads).toEqual(full.viaRoads);
    expect(nameCleared.operator).toBe('LTO');

    const landmarksCleared = clearFieldsForScopes(full, ['landmarks']);
    expect(landmarksCleared.stopLandmarks).toEqual([]);
    expect(landmarksCleared.name).toBe(full.name);
    expect(landmarksCleared.endpoints).toEqual(full.endpoints);
    expect(landmarksCleared.viaRoads).toEqual(full.viaRoads);

    const viaCleared = clearFieldsForScopes(full, ['via']);
    expect(viaCleared.viaRoads).toEqual([]);
    expect(viaCleared.stopLandmarks).toEqual(full.stopLandmarks);
    expect(viaCleared.operator).toBe('LTO');
  });

  it('clearing every scope leaves a correction with fields/unchanged', () => {
    const cleared = clearFieldsForScopes(fullCorrection(), CORRECTION_SCOPES);

    expect(changedScopes(cleared)).toEqual([]);
    expect(validateCommunityDraft(cleared)).toContainEqual({ field: 'fields', code: 'unchanged' });
  });

  it('changedScopes reports one scope per dirty field group in order', () => {
    expect(CORRECTION_SCOPES).toEqual(['name', 'landmarks', 'via', 'service']);
    expect(changedScopes(fullCorrection())).toEqual(['name', 'landmarks', 'via', 'service']);

    const viaAndService = correctionDraft({
      name: '',
      endpoints: ['', ''],
      stopLandmarks: [],
      headwayPeakMin: 10,
    });
    expect(changedScopes(viaAndService)).toEqual(['via', 'service']);

    // `name` owns the endpoints, so one non-blank side is enough to report it.
    const endpointsOnly = correctionDraft({
      name: '',
      endpoints: ['Bagong Silang', ''],
      viaRoads: [],
      stopLandmarks: [],
      operator: null,
    });
    expect(changedScopes(endpointsOnly)).toEqual(['name']);
  });

  it('a name-only draft reports a single name scope', () => {
    const nameOnly = correctionDraft({
      endpoints: ['', ''],
      viaRoads: [],
      stopLandmarks: [],
      operator: null,
    });

    expect(changedScopes(nameOnly)).toEqual(['name']);
  });

  it('clearing service keeps name, landmarks and via', () => {
    const cleared = clearFieldsForScopes(fullCorrection(), ['service']);

    expect(cleared.headwayPeakMin).toBeNull();
    expect(cleared.headwayOffpeakMin).toBeNull();
    expect(cleared.typicalLengthKm).toBeNull();
    expect(cleared.operator).toBeNull();
    expect(cleared.name).toBe(fullCorrection().name);
    expect(cleared.stopLandmarks).toEqual(fullCorrection().stopLandmarks);
    expect(cleared.viaRoads).toEqual(fullCorrection().viaRoads);
    expect(changedScopes(cleared)).toEqual(['name', 'landmarks', 'via']);
  });
});
