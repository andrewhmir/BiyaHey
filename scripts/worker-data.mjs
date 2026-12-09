#!/usr/bin/env node
/**
 * Bundle the committed YAML datasets into one JSON module for the Worker.
 *
 * Workers have no filesystem, so the platform data the BFF reads at boot
 * (provenance, fares, curated inventory, landmark aliases, the community
 * registry) is generated into `services/worker/src/generated/data.json` and
 * imported by the Worker bundle. The YAML files stay the source of truth and
 * keep their own schema validation (`npm run validate:data`).
 *
 * The output is deterministic (sorted file names, stable key order) and carries
 * a content hash, so a rebuild with unchanged data is byte-identical and the
 * generated file can be gitignored safely.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(repoRoot, 'services', 'worker', 'src', 'generated');
const outFile = join(outDir, 'data.json');

/** Parse one committed YAML file relative to the repository root. */
function readYaml(relativePath) {
  return parse(readFileSync(join(repoRoot, relativePath), 'utf8'));
}

/** Parse every `*.yaml` file in a directory, keyed by file stem, sorted. */
function readYamlDirectory(relativeDir) {
  const dir = join(repoRoot, relativeDir);
  const names = readdirSync(dir)
    .filter((name) => name.endsWith('.yaml'))
    .sort();
  /** @type {Record<string, unknown>} */
  const files = {};
  for (const name of names) {
    files[name.slice(0, -'.yaml'.length)] = parse(readFileSync(join(dir, name), 'utf8'));
  }
  return files;
}

const payload = {
  provenance: readYaml('data/provenance/sources.yaml'),
  fares: readYamlDirectory('data/fares'),
  inventory: readYaml('data/routes/jeepney-inventory.yaml'),
  landmarkAliases: readYaml('data/routes/landmark-aliases.yaml'),
  community: readYaml('data/community/route-submissions.yaml'),
};

const canonical = JSON.stringify(payload);
const buildId = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
const document = { buildId, ...payload };
const serialized = `${JSON.stringify(document, null, 2)}\n`;

mkdirSync(outDir, { recursive: true });
let previous = '';
try {
  previous = readFileSync(outFile, 'utf8');
} catch {
  // First run: write it.
}
if (previous !== serialized) {
  writeFileSync(outFile, serialized);
  console.log(`worker-data: wrote services/worker/src/generated/data.json (build ${buildId})`);
} else {
  console.log(`worker-data: up to date (build ${buildId})`);
}
