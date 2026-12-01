import { describe, expect, it } from 'vitest';
import { sketchLine } from './sketch';

describe('sketchLine', () => {
  it('returns null for no points', () => {
    expect(sketchLine(null)).toBeNull();
    expect(sketchLine([])).toBeNull();
  });

  it('returns null for a single point', () => {
    expect(sketchLine([{ lat: 14.5995, lon: 120.9842 }])).toBeNull();
  });

  it('draws a LineString in [lon, lat] order for two points', () => {
    const feature = sketchLine([
      { lat: 14.676, lon: 121.0437 },
      { lat: 14.6572, lon: 120.9839 },
    ]);
    expect(feature).not.toBeNull();
    expect(feature?.type).toBe('Feature');
    expect(feature?.geometry.type).toBe('LineString');
    expect(feature?.geometry.coordinates).toEqual([
      [121.0437, 14.676],
      [120.9839, 14.6572],
    ]);
  });

  it('keeps the given point order for three or more points', () => {
    const feature = sketchLine([
      { lat: 1, lon: 10 },
      { lat: 2, lon: 20 },
      { lat: 3, lon: 30 },
    ]);
    expect(feature?.geometry.coordinates).toEqual([
      [10, 1],
      [20, 2],
      [30, 3],
    ]);
  });
});
