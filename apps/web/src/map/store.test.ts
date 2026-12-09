import { beforeEach, describe, expect, it } from 'vitest';
import { getMapState, mapActions } from './store';

/**
 * The store is the only thing the map and the screens share, so its reticle
 * picking contract is pinned here: exactly one confirm per placement, a result
 * the screen consumes once, and no pick state left behind by a screen change.
 */

function pick() {
  return getMapState().pick;
}

beforeEach(() => {
  mapActions.reset();
  mapActions.clearPickResult();
});

describe('reticle picking', () => {
  it('beginPick opens reticle mode at the given centre', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });

    expect(pick().active).toBe(true);
    expect(pick().center).toEqual({ lat: 14.6, lon: 120.98 });
    expect(pick().label).toBeNull();
  });

  it('setPickCenter is ignored outside reticle mode', () => {
    mapActions.setPickCenter({ lat: 1, lon: 2 });

    expect(pick().center).toBeNull();
  });

  it('setPickCenter updates the centre and drops a stale label', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.setPickLabel({ name: 'Security Bank', locality: 'Quiapo' });

    mapActions.setPickCenter({ lat: 14.61, lon: 120.99 });

    expect(pick().center).toEqual({ lat: 14.61, lon: 120.99 });
    expect(pick().label).toBeNull();
  });

  it('setPickLabel is ignored when the reticle is closed', () => {
    mapActions.setPickLabel({ name: 'Security Bank', locality: 'Quiapo' });

    expect(pick().label).toBeNull();
  });

  it('confirmPick closes the reticle and hands over one result with the label', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.setPickLabel({ name: 'Security Bank', locality: 'Quiapo' });

    mapActions.confirmPick();

    expect(pick().active).toBe(false);
    expect(pick().center).toBeNull();
    expect(pick().result).toEqual({
      lat: 14.6,
      lon: 120.98,
      name: 'Security Bank',
      locality: 'Quiapo',
      seq: 1,
    });
  });

  it('a second confirm bumps seq even at the same coordinates', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.confirmPick();
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.confirmPick();

    expect(pick().result?.seq).toBe(2);
  });

  it('cancelPick leaves no result behind', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });

    mapActions.cancelPick();

    expect(pick().active).toBe(false);
    expect(pick().result).toBeNull();
  });

  it('clearPickResult consumes the result so it cannot be applied twice', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.confirmPick();

    mapActions.clearPickResult();

    expect(pick().result).toBeNull();
  });

  it('reset clears reticle state', () => {
    mapActions.beginPick({ lat: 14.6, lon: 120.98 });
    mapActions.confirmPick();

    mapActions.reset();

    expect(pick().active).toBe(false);
    expect(pick().result).toBeNull();
  });
});
