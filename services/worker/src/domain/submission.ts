/**
 * The submission domain: request validation and the community-registry shape.
 *
 * Two schemas live here on purpose, because they describe the same data at two
 * moments:
 *
 *   * {@link submissionCreateSchema} is what `POST /api/submissions` accepts. It
 *     mirrors `data/community/schema/route-submissions.schema.json` for the
 *     route/patch content, but adds the request-only fields (`turnstileToken`,
 *     the `website` honeypot) and makes the registry-managed fields
 *     (`id`, `status`, `submitted_at`, `verification`) the Worker's job.
 *   * {@link registryFileSchema} is the committed registry file shape. The
 *     admin export writes YAML that must pass this schema *and* the committed
 *     JSON Schema; `test/submission-schema.test.ts` is the drift guard that runs
 *     both validators over the same fixtures.
 *
 * Validation messages are returned to the client as `INVALID_BODY`, so they
 * name the field path and stay short.
 */
import { z } from 'zod';

/** The two submission kinds; both are anonymous edits to the route catalogue. */
export const SUBMISSION_KINDS = ['route-add', 'route-correction'] as const;
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number];

/** Database lifecycle states (the plan's `submissions.status` check). */
export const SUBMISSION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'changes_requested',
  'withdrawn',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** Registry file states; only `verified` rows are applied by the data build. */
export const REGISTRY_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

/** The verification ladder in `docs/COMMUNITY-ROUTES.md`. */
export const VERIFICATION_METHODS = [
  'field-observation',
  'official-notice',
  'second-source',
  'maintainer-review',
] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

/** Vehicle families the catalogue supports (drives the GTFS route-id prefix). */
export const ROUTE_MODES = ['jeepney', 'uv-express', 'bus'] as const;
export type RouteMode = (typeof ROUTE_MODES)[number];

const ROUTE_CODE_PATTERN = /^[A-Z0-9]{2,8}$/;
const HTTPS_URL_PATTERN = /^https:\/\/\S+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SUBMISSION_ID_PATTERN = /^sub-\d{8}-[a-z0-9-]{2,40}$/;

const nonEmptyString = z.string().min(1);

/** An https evidence URL (`data/community/schema` `httpsUrl`). */
export const evidenceUrlSchema = z
  .string()
  .regex(HTTPS_URL_PATTERN, 'must be an https:// URL');
/** The public contributor handle (`contributor`). */
export const contributorSchema = z.string().min(1).max(80);
/** An ISO calendar date (`date`). */
export const registryDateSchema = z
  .string()
  .regex(DATE_PATTERN, 'must be an ISO date (YYYY-MM-DD)');
/** A published LTFRB route number (`routeCode`). */
export const routeCodeSchema = z
  .string()
  .regex(ROUTE_CODE_PATTERN, 'must be 2-8 uppercase letters or digits');
/** One of the supported vehicle families (`mode`). */
export const modeSchema = z.enum(ROUTE_MODES);

const endpointsSchema = z
  .array(nonEmptyString)
  .length(2, 'must name exactly two terminals');
const landmarksSchema = z.array(nonEmptyString).min(2, 'must name at least two landmarks');
const viaRoadsSchema = z.array(nonEmptyString);
const headwaySchema = z.number().int().min(1).nullable();
const typicalLengthSchema = z.number().positive().nullable();
const operatorSchema = z.string().min(1).nullable();

/** The full route row of a `route-add` (`definitions.route`). */
export const routeSchema = z.strictObject({
  code: routeCodeSchema,
  name: z.string().min(1),
  mode: modeSchema,
  endpoints: endpointsSchema,
  via_roads: viaRoadsSchema,
  stop_landmarks: landmarksSchema,
  headway_peak_min: headwaySchema,
  headway_offpeak_min: headwaySchema,
  typical_length_km: typicalLengthSchema,
  operator: operatorSchema,
});

/** Only the fields a correction actually changes (`definitions.patchFields`). */
export const patchFieldsSchema = z
  .strictObject({
    name: z.string().min(1).optional(),
    endpoints: endpointsSchema.optional(),
    via_roads: viaRoadsSchema.optional(),
    stop_landmarks: landmarksSchema.optional(),
    headway_peak_min: headwaySchema.optional(),
    headway_offpeak_min: headwaySchema.optional(),
    typical_length_km: typicalLengthSchema.optional(),
    operator: operatorSchema.optional(),
  })
  .refine((fields) => Object.keys(fields).length > 0, {
    message: 'must change at least one field',
  });

/** A correction: which existing row, and the fields that change (`definitions.patch`). */
export const patchSchema = z.strictObject({
  target: z.strictObject({ code: routeCodeSchema, mode: modeSchema }),
  fields: patchFieldsSchema,
});

/** The verification record required on a `verified` registry row. */
export const verificationSchema = z.strictObject({
  verified_at: registryDateSchema,
  verified_by: z.string().min(1).max(80),
  method: z.enum(VERIFICATION_METHODS),
  note: z.string().min(10).max(1000),
});

/**
 * The `POST /api/submissions` body.
 *
 * Unknown top-level keys are dropped (the PWA may send `kind`, `route`, ... and
 * later add new optional request fields), while the route/patch content is
 * strict so a typo in a registry field is rejected instead of silently lost.
 */
export const submissionCreateSchema = z
  .object({
    kind: z.enum(SUBMISSION_KINDS),
    route: routeSchema.optional(),
    patch: patchSchema.optional(),
    /** Optional here: a rider can attach photo evidence instead, and moderation
     *  rejects a submission that ends up with neither. */
    evidence_url: evidenceUrlSchema.optional(),
    notes: z.string().min(1).max(2000).optional(),
    contributor: contributorSchema.optional(),
    contact_email: z.email().optional(),
    /** Turnstile token; only required when the bot check is enabled. */
    turnstileToken: z.string().min(1).optional(),
    /** Honeypot: a real browser leaves this empty; a naive bot fills it. */
    website: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'route-add') {
      if (!value.route) {
        ctx.addIssue({
          code: 'custom',
          path: ['route'],
          message: 'route is required for a route-add',
        });
      }
      if (value.patch) {
        ctx.addIssue({
          code: 'custom',
          path: ['patch'],
          message: 'patch is not allowed for a route-add',
        });
      }
      return;
    }
    if (!value.patch) {
      ctx.addIssue({
        code: 'custom',
        path: ['patch'],
        message: 'patch is required for a route-correction',
      });
    }
    if (value.route) {
      ctx.addIssue({
        code: 'custom',
        path: ['route'],
        message: 'route is not allowed for a route-correction',
      });
    }
  });

/** The parsed create body. */
export type SubmissionCreateInput = z.infer<typeof submissionCreateSchema>;

/** One row of the committed registry file (`definitions.submission`). */
export const registrySubmissionSchema = z
  .strictObject({
    id: z.string().regex(SUBMISSION_ID_PATTERN, 'must be a stable submission id'),
    kind: z.enum(SUBMISSION_KINDS),
    status: z.enum(REGISTRY_STATUSES),
    contributor: contributorSchema,
    submitted_at: registryDateSchema,
    evidence_url: evidenceUrlSchema,
    route: routeSchema.optional(),
    patch: patchSchema.optional(),
    verification: verificationSchema.optional(),
    notes: z.string().min(1).max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'route-add') {
      if (!value.route) {
        ctx.addIssue({
          code: 'custom',
          path: ['route'],
          message: 'route is required for a route-add',
        });
      }
      if (value.patch) {
        ctx.addIssue({
          code: 'custom',
          path: ['patch'],
          message: 'patch is not allowed for a route-add',
        });
      }
    } else {
      if (!value.patch) {
        ctx.addIssue({
          code: 'custom',
          path: ['patch'],
          message: 'patch is required for a route-correction',
        });
      }
      if (value.route) {
        ctx.addIssue({
          code: 'custom',
          path: ['route'],
          message: 'route is not allowed for a route-correction',
        });
      }
    }
    if (value.status === 'verified' && !value.verification) {
      ctx.addIssue({
        code: 'custom',
        path: ['verification'],
        message: 'verification is required for a verified row',
      });
    }
  });

/** The whole registry file (`data/community/route-submissions.yaml`). */
export const registryFileSchema = z.strictObject({
  submissions: z.array(registrySubmissionSchema),
});

export type RegistrySubmission = z.infer<typeof registrySubmissionSchema>;
export type RegistryFile = z.infer<typeof registryFileSchema>;

/** A short, field-qualified description of the first validation failures. */
export function describeValidationError(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'body';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

/** The kind-specific part of a submission, as stored in `submissions.payload`. */
export interface SubmissionPayloadContent {
  route?: z.infer<typeof routeSchema>;
  patch?: z.infer<typeof patchSchema>;
}

/**
 * The JSON payload for `submissions.payload`: only the route or patch content.
 *
 * The other fields (evidence URL, notes, contributor, contact email) have their
 * own columns, so a moderator query never has to parse JSON to filter on them.
 */
export function submissionPayloadContent(input: SubmissionCreateInput): SubmissionPayloadContent {
  if (input.kind === 'route-add') {
    return input.route ? { route: input.route } : {};
  }
  return input.patch ? { patch: input.patch } : {};
}

/**
 * The parts of a submission that make two rows "the same report".
 *
 * The plan rejects a duplicate `normalized kind + code + mode + endpoints` from
 * the same client within 24 hours: the rider should manage the existing
 * submission instead of filing it twice.
 */
export function duplicateKeyParts(input: SubmissionCreateInput): {
  kind: SubmissionKind;
  code: string;
  mode: RouteMode | '';
  endpoints: string[];
} {
  if (input.kind === 'route-add' && input.route) {
    return {
      kind: input.kind,
      code: input.route.code,
      mode: input.route.mode,
      endpoints: [...input.route.endpoints],
    };
  }
  if (input.patch) {
    return {
      kind: input.kind,
      code: input.patch.target.code,
      mode: input.patch.target.mode,
      endpoints: input.patch.fields.endpoints ? [...input.patch.fields.endpoints] : [],
    };
  }
  return { kind: input.kind, code: '', mode: '', endpoints: [] };
}

/** The canonical duplicate key string, before it is hashed. */
export function duplicateKeyString(parts: {
  kind: SubmissionKind;
  code: string;
  mode: string;
  endpoints: readonly string[];
}): string {
  const endpoints = parts.endpoints
    .map((endpoint) => endpoint.trim().toLowerCase())
    .join('>');
  return `${parts.kind}|${parts.code.trim().toUpperCase()}|${parts.mode}|${endpoints}`;
}
