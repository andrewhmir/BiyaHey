#!/usr/bin/env node
/**
 * Upload the published data build to the Cloudflare R2 exports bucket.
 *
 * The Worker reads bulk artifacts from the `EXPORTS` R2 binding, so a data
 * build is not live until its files are in R2. This script uses
 * `wrangler r2 object put --remote` — the same authenticated CLI the deploy
 * uses — rather than a hand-rolled S3 client, so there is one credential path
 * (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, or a local
 * `npx wrangler login`).
 *
 * Inputs come from `data/build/` (gitignored, produced by `npm run data:build`):
 *
 *   data/build/gtfs/gtfs.zip        -> gtfs.zip
 *   data/build/route-index.json     -> route-index.json
 *   data/build/api/*.json           -> api/<name>.json
 *
 * Usage:
 *   node scripts/r2-sync.mjs --dry-run          # list the uploads, touch nothing
 *   node scripts/r2-sync.mjs                    # upload to biyahey-exports
 *   node scripts/r2-sync.mjs --bucket biyahey-exports-staging
 *
 * The bucket name is not a secret; the token is. Never pass a token value on the
 * command line where it lands in shell history: export CLOUDFLARE_API_TOKEN.
 */
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const DEFAULT_BUCKET = 'biyahey-exports';
const DEFAULT_SOURCE = join(repoRoot, 'data', 'build');
const CACHE_CONTROL = 'public, max-age=300';
const JSON_TYPE = 'application/json';

/** Files with a fixed R2 key and content type. */
const FIXED_ARTIFACTS = [
  { path: 'gtfs/gtfs.zip', key: 'gtfs.zip', contentType: 'application/zip' },
  { path: 'route-index.json', key: 'route-index.json', contentType: JSON_TYPE },
];

function usage() {
  console.log(`r2-sync: upload data/build artifacts to an R2 bucket.

Usage:
  node scripts/r2-sync.mjs [--dry-run] [--bucket <name>] [--source <dir>]

Options:
  --dry-run        Print the wrangler commands without uploading.
  --bucket <name>  Destination bucket (default: ${DEFAULT_BUCKET}).
  --source <dir>   Build directory to read (default: data/build).
  -h, --help       Show this help.

Environment:
  CLOUDFLARE_API_TOKEN   API token with Workers R2 Storage:Edit (CI/headless).
  CLOUDFLARE_ACCOUNT_ID  Account id; required when the token is not scoped to one.
`);
}

/** @returns {{ bucket: string, source: string, dryRun: boolean }} */
function parseArgs(argv) {
  const options = { bucket: DEFAULT_BUCKET, source: DEFAULT_SOURCE, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--bucket') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--bucket needs a bucket name');
      }
      options.bucket = value;
      index += 1;
    } else if (arg === '--source') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--source needs a directory');
      }
      options.source = resolve(value);
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg} (try --help)`);
    }
  }
  return options;
}

/**
 * Collect the files that exist in the build directory.
 * @param {string} sourceDir
 * @returns {{ artifacts: { key: string, absolute: string, contentType: string }[], missing: string[] }}
 */
function discoverArtifacts(sourceDir) {
  const artifacts = [];
  const missing = [];
  for (const entry of FIXED_ARTIFACTS) {
    const absolute = join(sourceDir, entry.path);
    if (existsSync(absolute)) {
      artifacts.push({ key: entry.key, absolute, contentType: entry.contentType });
    } else {
      missing.push(entry.path);
    }
  }
  const apiDir = join(sourceDir, 'api');
  if (existsSync(apiDir)) {
    const names = readdirSync(apiDir)
      .filter((name) => name.endsWith('.json'))
      .sort();
    for (const name of names) {
      artifacts.push({
        key: `api/${name}`,
        absolute: join(apiDir, name),
        contentType: JSON_TYPE,
      });
    }
    if (names.length === 0) {
      missing.push('api/*.json');
    }
  } else {
    missing.push('api/');
  }
  return { artifacts, missing };
}

function run() {
  const options = parseArgs(process.argv.slice(2));

  if (!existsSync(options.source)) {
    throw new Error(
      `build directory not found: ${options.source}. Run \`npm run data:build\` first.`,
    );
  }

  const { artifacts, missing } = discoverArtifacts(options.source);
  if (missing.length > 0) {
    console.warn(`r2-sync: not found, skipping: ${missing.join(', ')}`);
  }
  if (artifacts.length === 0) {
    throw new Error(`no artifacts found under ${options.source}; run \`npm run data:build\` first.`);
  }

  if (!options.dryRun) {
    if (!existsSync(wranglerBin)) {
      throw new Error('wrangler is not installed; run `npm ci` from the repository root.');
    }
    if (!process.env.CLOUDFLARE_API_TOKEN) {
      console.warn(
        'r2-sync: CLOUDFLARE_API_TOKEN is not set; falling back to a local `npx wrangler login` session.',
      );
    }
  }

  let uploaded = 0;
  for (const artifact of artifacts) {
    const destination = `${options.bucket}/${artifact.key}`;
    const args = [
      wranglerBin,
      'r2',
      'object',
      'put',
      destination,
      '--file',
      artifact.absolute,
      '--content-type',
      artifact.contentType,
      '--cache-control',
      CACHE_CONTROL,
      '--remote',
      '--force',
    ];

    if (options.dryRun) {
      console.log(`r2-sync: [dry-run] node ${args.map((arg) => JSON.stringify(arg)).join(' ')}`);
      continue;
    }

    const result = spawnSync(process.execPath, args, {
      cwd: repoRoot,
      stdio: 'inherit',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    if (result.error) {
      throw new Error(`could not run wrangler: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(`wrangler r2 object put failed for ${destination}`);
    }
    uploaded += 1;
    console.log(`r2-sync: uploaded ${destination}`);
  }

  const verb = options.dryRun ? 'would upload' : 'uploaded';
  console.log(
    `r2-sync: ${verb} ${options.dryRun ? artifacts.length : uploaded} object(s) to the ${options.bucket} bucket.`,
  );
  if (options.dryRun) {
    console.log('r2-sync: dry run only — nothing was written.');
  } else {
    console.log('r2-sync: confirm in the dashboard (R2 Object Storage → bucket) or with `npx wrangler r2 object list <bucket>`.');
  }
}

try {
  run();
} catch (error) {
  console.error(`r2-sync: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
