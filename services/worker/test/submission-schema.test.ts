/**
 * Schema drift guard.
 *
 * `data/community/schema/route-submissions.schema.json` is the committed contract
 * that `pipeline.community.load_submissions` and `npm run validate:data` enforce.
 * The Worker's zod schemas are a second implementation of the same rules, so the
 * two can silently drift apart. This suite runs the same fixtures through both
 * validators: everything one accepts, the other must accept, and the same set of
 * broken rows must be rejected by both. When the committed JSON Schema changes,
 * this file fails until the zod mirror is updated too.
 */
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import registrySchemaJson from '../../../data/community/schema/route-submissions.schema.json';
import {
  registryFileSchema,
  submissionCreateSchema,
  type RegistryFile,
} from '../src/domain/submission.js';

const ajv = new Ajv({ allErrors: true, strict: false });
const validateRegistry = ajv.compile(registrySchemaJson);

const method = 'second-source' as const;
const verifiedAt = '2026-12-01';
const verification = {
  verified_at: verifiedAt,
  verified_by: 'maintainer-one',
  method,
  note: 'Matched the operator notice at https://example.com/notice, checked 2026-12-01.',
};

const routeAddRow: RegistryFile['submissions'][number] = {
  id: 'sub-20261201-t123',
  kind: 'route-add',
  status: 'verified',
  contributor: 'rider-one',
  submitted_at: '2026-12-01',
  evidence_url: 'https://example.com/operator-notice',
  route: {
    code: 'T123',
    name: 'Terminal A - Terminal B via Sample Road',
    mode: 'jeepney',
    endpoints: ['Terminal A', 'Terminal B'],
    via_roads: ['Sample Road'],
    stop_landmarks: ['Terminal A', 'Terminal B'],
    headway_peak_min: null,
    headway_offpeak_min: null,
    typical_length_km: null,
    operator: null,
  },
  verification,
};

const correctionRow: RegistryFile['submissions'][number] = {
  id: 'sub-20261201-t124',
  kind: 'route-correction',
  status: 'pending',
  contributor: 'rider-two',
  submitted_at: '2026-12-01',
  evidence_url: 'https://example.com/new-stop-notice',
  patch: {
    target: { code: 'T101', mode: 'jeepney' },
    fields: { stop_landmarks: ['Terminal A', 'New Landmark', 'Terminal B'] },
  },
};

/** What each validator thinks of a fixture; zod must agree with ajv. */
function verdicts(value: unknown): { zod: boolean; ajv: boolean; zodMessage: string } {
  const parsed = registryFileSchema.safeParse(value);
  return {
    zod: parsed.success,
    ajv: validateRegistry(value) as boolean,
    zodMessage: parsed.success ? '' : JSON.stringify(parsed.error.issues),
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

describe('registry file schema drift', () => {
  it('accepts a verified route-add in both validators', () => {
    const fixture: RegistryFile = { submissions: [routeAddRow] };
    const result = verdicts(fixture);
    expect(result.ajv, JSON.stringify(validateRegistry.errors)).toBe(true);
    expect(result.zod, result.zodMessage).toBe(true);
  });

  it('accepts a pending route-correction in both validators', () => {
    const fixture: RegistryFile = { submissions: [correctionRow] };
    const result = verdicts(fixture);
    expect(result.ajv, JSON.stringify(validateRegistry.errors)).toBe(true);
    expect(result.zod, result.zodMessage).toBe(true);
  });

  it('accepts a whole file with several rows (schema version 1 shape)', () => {
    const fixture: RegistryFile = { submissions: [routeAddRow, correctionRow] };
    expect(verdicts(fixture).ajv).toBe(true);
    expect(verdicts(fixture).zod).toBe(true);
  });

  const brokenFixtures: Array<{ name: string; value: unknown }> = [
    {
      name: 'a verified row without a verification block',
      value: {
        submissions: [
          (() => {
            const row = clone(routeAddRow);
            delete row.verification;
            return row;
          })(),
        ],
      },
    },
    {
      name: 'a route-add that also carries a patch',
      value: {
        submissions: [
          {
            ...clone(routeAddRow),
            patch: clone(correctionRow.patch),
          },
        ],
      },
    },
    {
      name: 'a correction without a patch',
      value: {
        submissions: [
          (() => {
            const row = clone(correctionRow);
            delete row.patch;
            return row;
          })(),
        ],
      },
    },
    {
      name: 'an unknown property',
      value: { submissions: [{ ...clone(routeAddRow), reviewer_notes: 'nope' }] },
    },
    {
      name: 'an http evidence URL',
      value: {
        submissions: [{ ...clone(routeAddRow), evidence_url: 'http://example.com/notice' }],
      },
    },
    {
      name: 'a verification note that is too short',
      value: {
        submissions: [
          {
            ...clone(routeAddRow),
            verification: { ...clone(verification), note: 'looks ok' },
          },
        ],
      },
    },
    {
      name: 'an unknown verification method',
      value: {
        submissions: [
          {
            ...clone(routeAddRow),
            verification: { ...clone(verification), method: 'vibes' },
          },
        ],
      },
    },
    {
      name: 'a route code with lowercase letters',
      value: {
        submissions: [
          {
            ...clone(routeAddRow),
            route: { ...clone(routeAddRow.route!), code: 't123' },
          },
        ],
      },
    },
    {
      name: 'a correction with an empty fields object',
      value: {
        submissions: [
          {
            ...clone(correctionRow),
            patch: { target: clone(correctionRow.patch!.target), fields: {} },
          },
        ],
      },
    },
    {
      name: 'a status outside the registry enum',
      value: {
        submissions: [{ ...clone(routeAddRow), status: 'approved' }],
      },
    },
  ];

  for (const fixture of brokenFixtures) {
    it(`rejects ${fixture.name} in both validators`, () => {
      const result = verdicts(fixture.value);
      expect(result.ajv, 'the committed JSON Schema accepted a broken row').toBe(false);
      expect(result.zod, 'the zod mirror accepted a broken row').toBe(false);
    });
  }
});

describe('create body schema', () => {
  it('accepts a route-add body and a correction body', () => {
    expect(
      submissionCreateSchema.safeParse({
        kind: 'route-add',
        route: routeAddRow.route,
        evidence_url: routeAddRow.evidence_url,
        contributor: 'rider-one',
        turnstileToken: 'token',
      }).success,
    ).toBe(true);

    expect(
      submissionCreateSchema.safeParse({
        kind: 'route-correction',
        patch: correctionRow.patch,
        contributor: 'rider-two',
        turnstileToken: 'token',
      }).success,
    ).toBe(true);
  });

  it('rejects a route-add without a route and a correction without a patch', () => {
    expect(submissionCreateSchema.safeParse({ kind: 'route-add' }).success).toBe(false);
    expect(submissionCreateSchema.safeParse({ kind: 'route-correction' }).success).toBe(false);
  });

  it('rejects a body carrying the other kind payload', () => {
    expect(
      submissionCreateSchema.safeParse({
        kind: 'route-add',
        route: routeAddRow.route,
        patch: correctionRow.patch,
      }).success,
    ).toBe(false);
    expect(
      submissionCreateSchema.safeParse({
        kind: 'route-correction',
        route: routeAddRow.route,
        patch: correctionRow.patch,
      }).success,
    ).toBe(false);
  });

  it('rejects an empty correction fields object', () => {
    expect(
      submissionCreateSchema.safeParse({
        kind: 'route-correction',
        patch: { target: { code: 'T101', mode: 'jeepney' }, fields: {} },
      }).success,
    ).toBe(false);
  });
});

describe('cross-schema agreement on route content', () => {
  it('accepts a route the create schema accepts, wrapped as a registry row', () => {
    const create = submissionCreateSchema.safeParse({
      kind: 'route-add',
      route: routeAddRow.route,
      evidence_url: routeAddRow.evidence_url,
      contributor: 'rider-one',
    });
    expect(create.success).toBe(true);

    const row = {
      ...clone(routeAddRow),
      status: 'verified',
      verification: clone(verification),
    };
    expect(validateRegistry({ submissions: [row] })).toBe(true);
    expect(registryFileSchema.safeParse({ submissions: [row] }).success).toBe(true);
  });

  it('rejects the same malformed route in both validators', () => {
    const malformedRoute = {
      ...clone(routeAddRow.route!),
      endpoints: ['Only One Terminal'],
    };
    expect(
      submissionCreateSchema.safeParse({ kind: 'route-add', route: malformedRoute }).success,
    ).toBe(false);
    expect(
      validateRegistry({
        submissions: [
          { ...clone(routeAddRow), route: malformedRoute },
        ],
      }),
    ).toBe(false);
  });

  it('keeps the generated submission id shape valid for the registry', () => {
    // `POST /api/submissions` builds ids from the UTC date and a random suffix.
    const generated = 'sub-20261201-4f0a9c2b7e11';
    expect(/^sub-\d{8}-[a-z0-9-]{2,40}$/.test(generated)).toBe(true);
    expect(
      registryFileSchema.safeParse({
        submissions: [{ ...clone(routeAddRow), id: generated }],
      }).success,
    ).toBe(true);
    expect(validateRegistry({ submissions: [{ ...clone(routeAddRow), id: generated }] })).toBe(true);
  });
});
