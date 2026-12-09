/**
 * The correction screen's route picker.
 *
 * A correction must target a route the registry already knows, so the rider
 * searches the published route index. The index mixes short LTFRB codes with
 * whole published route names, so matching ignores case and diacritics and
 * ranks a code hit above a name hit: a rider typing `T21` almost certainly
 * means a code, while `novaliches` is a place and should fall through to the
 * name/endpoint matches.
 */
import type { RouteIndexEntryDto } from '@biyahey/shared';

/** Trim, case- and diacritic-fold, and collapse internal whitespace. */
export function foldText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** True when a route's short name is a submitable LTFRB code rather than a full name. */
export function isLtfrbCode(value: string): boolean {
  return /^[A-Z0-9]{2,8}$/.test(value.trim().toUpperCase());
}

/** How strongly a route matched, low is better; `null` means no match. */
function rankOf(entry: RouteIndexEntryDto, query: string): number | null {
  const code = foldText(entry.code);
  if (code === query) return 1;
  if (code.startsWith(query)) return 2;
  if (code.includes(query)) return 3;
  if (entry.endpoints?.some((endpoint) => foldText(endpoint).includes(query))) return 4;
  if (foldText(entry.name).includes(query)) return 5;
  return null;
}

/**
 * Search the published route index.
 *
 * A blank query lists the index as published (the picker's browse mode), so the
 * rider can scroll rather than guess a name. Matches rank by code exactness,
 * then code prefix/substring, then endpoint, then name; ties fall back to
 * `routeId` so the order is stable across requests.
 */
export function searchRoutes(
  routes: readonly RouteIndexEntryDto[],
  query: string,
  limit = 20,
): RouteIndexEntryDto[] {
  const folded = foldText(query);
  if (folded.length === 0) return routes.slice(0, Math.max(0, limit));
  const matches: { entry: RouteIndexEntryDto; rank: number }[] = [];
  for (const entry of routes) {
    const rank = rankOf(entry, folded);
    if (rank !== null) matches.push({ entry, rank });
  }
  matches.sort((a, b) => a.rank - b.rank || a.entry.routeId.localeCompare(b.entry.routeId));
  return matches.slice(0, Math.max(0, limit)).map((match) => match.entry);
}

/** The code when it is a real LTFRB code, otherwise the published route name. */
export function routeLabel(entry: RouteIndexEntryDto): string {
  return isLtfrbCode(entry.code) ? entry.code : entry.name;
}

/** True when a route has a code a correction can target. */
export function canCorrect(entry: RouteIndexEntryDto): boolean {
  return isLtfrbCode(entry.code);
}

/** Copy key for one catalog mode, so screens never inline a ternary chain. */
export function routeModeKey(mode: RouteIndexEntryDto['mode']): string {
  switch (mode) {
    case 'jeepney':
      return 'contribute.modeJeepney';
    case 'uv-express':
      return 'contribute.modeUvExpress';
    case 'bus':
      return 'contribute.modeBus';
  }
}
