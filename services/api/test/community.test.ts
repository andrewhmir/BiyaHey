import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCommunityLayer,
  loadCommunitySubmissions,
  type CommunityInventoryRow,
} from '../src/domain/community.js';
import { loadCuratedData } from '../src/domain/curated-data.js';

const created: string[] = [];

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'biyahey-community-'));
  created.push(dir);
  return dir;
}

function writeCommunity(dir: string, body: string): void {
  mkdirSync(join(dir, 'community'), { recursive: true });
  writeFileSync(join(dir, 'community', 'route-submissions.yaml'), body, 'utf8');
}

function writeInventory(dir: string, body: string): void {
  mkdirSync(join(dir, 'routes'), { recursive: true });
  writeFileSync(join(dir, 'routes', 'jeepney-inventory.yaml'), body, 'utf8');
}

const INVENTORY = `routes:
  - code: T101
    name: Bagong Silang - Novaliches via Quirino Highway
    mode: jeepney
    stop_landmarks: [Bagong Silang, Novaliches]
`;

const VERIFICATION = `    verification:
      verified_at: "2026-11-27"
      verified_by: maintainer-one
      method: second-source
      note: Matched the operator notice and a field observation.
`;

function addRow(id = 'sub-20261127-t123', code = 'T123'): string {
  return `  - id: ${id}
    kind: route-add
    status: verified
    contributor: rider-one
    submitted_at: "2026-11-27"
    evidence_url: https://example.org/route-notice
    route:
      code: ${code}
      name: Bagong Silang - Novaliches via Quirino Highway
      mode: jeepney
      endpoints: [Bagong Silang, Novaliches]
      via_roads: [Quirino Highway]
      stop_landmarks: [Bagong Silang, Quirino Highway, Novaliches]
      headway_peak_min: null
      headway_offpeak_min: null
      typical_length_km: null
      operator: null
${VERIFICATION}`;
}

function correctionRow(): string {
  return `  - id: sub-20261127-t101
    kind: route-correction
    status: verified
    contributor: rider-two
    submitted_at: "2026-11-27"
    evidence_url: https://example.org/operator-notice
    patch:
      target: { code: T101, mode: jeepney }
      fields:
        stop_landmarks: [Bagong Silang, Quirino Highway, Novaliches]
${VERIFICATION}`;
}

function registry(...rows: string[]): string {
  return `submissions:\n${rows.join('\n')}\n`;
}

afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const inventoryRow: CommunityInventoryRow = {
  code: 'T101',
  mode: 'jeepney',
  stop_landmarks: ['Bagong Silang', 'Novaliches'],
};

describe('loadCommunitySubmissions', () => {
  it('returns no submissions when the registry is absent', () => {
    expect(loadCommunitySubmissions(dataDir())).toEqual([]);
  });

  it('parses a verified route-add row', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(addRow()));

    const [submission] = loadCommunitySubmissions(dir);

    expect(submission?.id).toBe('sub-20261127-t123');
    expect(submission?.kind).toBe('route-add');
    expect(submission?.status).toBe('verified');
    expect(submission?.route?.code).toBe('T123');
  });

  it('rejects a malformed registry instead of failing later', () => {
    const dir = dataDir();
    writeCommunity(dir, 'submissions: not-an-array\n');

    expect(() => loadCommunitySubmissions(dir)).toThrow(/route-submissions\.yaml/);
  });

  it('rejects duplicate submission ids', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(addRow(), addRow()));

    expect(() => loadCommunitySubmissions(dir)).toThrow(/duplicate submission id/);
  });
});

describe('applyCommunityLayer', () => {
  it('ignores pending and rejected rows', () => {
    const dir = dataDir();
    writeCommunity(
      dir,
      registry(
        addRow().replace('status: verified', 'status: pending'),
        correctionRow().replace('status: verified', 'status: rejected'),
      ),
    );

    const result = applyCommunityLayer([inventoryRow], loadCommunitySubmissions(dir));

    expect(result.rows).toEqual([inventoryRow]);
    expect(result.routeIds.size).toBe(0);
  });

  it('appends a verified addition and records its route id', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(addRow()));

    const result = applyCommunityLayer([inventoryRow], loadCommunitySubmissions(dir));

    expect(result.rows.map((row) => row.code)).toEqual(['T101', 'T123']);
    expect(result.routeIds.has('jeep-t123')).toBe(true);
    expect(result.contributions.get('jeep-t123')).toEqual({
      submissionId: 'sub-20261127-t123',
      kind: 'route-add',
    });
  });

  it('patches the landmarks of an existing route from a verified correction', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(correctionRow()));

    const result = applyCommunityLayer([inventoryRow], loadCommunitySubmissions(dir));

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.stop_landmarks).toEqual([
      'Bagong Silang',
      'Quirino Highway',
      'Novaliches',
    ]);
    expect(result.routeIds.has('jeep-t101')).toBe(true);
    expect(result.contributions.get('jeep-t101')?.kind).toBe('route-correction');
  });

  it('raises when a correction targets a route that is not in the inventory', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(correctionRow().replace('{ code: T101', '{ code: T999')));

    expect(() => applyCommunityLayer([inventoryRow], loadCommunitySubmissions(dir))).toThrow(
      /sub-20261127-t101/,
    );
  });

  it('raises on a duplicate code + mode instead of shadowing the row', () => {
    const dir = dataDir();
    writeCommunity(dir, registry(addRow('sub-20261127-t101-dup', 'T101')));

    expect(() => applyCommunityLayer([inventoryRow], loadCommunitySubmissions(dir))).toThrow(
      /sub-20261127-t101-dup/,
    );
  });
});

describe('loadCuratedData community integration', () => {
  it('merges corrections and additions without claiming the OSM Wiki dataset for adds', () => {
    const dir = dataDir();
    writeInventory(dir, INVENTORY);
    writeCommunity(dir, registry(correctionRow(), addRow()));

    const curated = loadCuratedData(dir);

    // The corrected inventory route keeps its curated-inventory identity...
    expect(curated.curatedRouteIds.has('jeep-t101')).toBe(true);
    // ...but a community-added route must not claim the OSM Wiki inventory.
    expect(curated.curatedRouteIds.has('jeep-t123')).toBe(false);

    expect([...curated.communityRouteIds].sort()).toEqual(['jeep-t101', 'jeep-t123']);
    expect(curated.curatedLandmarks.get('jeep-t101')).toEqual([
      'Bagong Silang',
      'Quirino Highway',
      'Novaliches',
    ]);
    expect(curated.curatedLandmarks.get('jeep-t123')).toEqual([
      'Bagong Silang',
      'Quirino Highway',
      'Novaliches',
    ]);
  });

  it('still loads an inventory without a community registry', () => {
    const dir = dataDir();
    writeInventory(dir, INVENTORY);

    const curated = loadCuratedData(dir);

    expect(curated.curatedRouteIds.has('jeep-t101')).toBe(true);
    expect(curated.communityRouteIds.size).toBe(0);
  });
});
