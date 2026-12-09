/**
 * The one persistent MapLibre canvas: draws the planned routes and pins, owns
 * the camera, and forwards map interactions to the shared map store.
 *
 * Mounted once by the app shell behind a lazy import (`Layout`), it renders the
 * store's itineraries and endpoints as GeoJSON layers, re-fits only when the
 * store bumps its fit nonce, and paints each leg by mode. In sketch mode it
 * also draws the dashed /contribute line and numbers the pins 1..n. It also
 * owns the "locate me" button. The basemap style is self-hosted; the worker URL
 * must be set before any map is constructed (below).
 */
import { decodePolyline, type ItineraryDto } from '@biyahey/shared';
import {
  LngLatBounds,
  Map as MapLibreMap,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import { useCopy } from '../i18n';
import { modeColorExpression } from './modes';
import { PickOverlay } from './PickOverlay';
import { sketchLine } from './sketch';
import {
  getMapState,
  mapActions,
  useMapState,
  type FitKind,
  type MapEndpoint,
  type MapState,
} from './store';

// MapLibre v6 ships its worker as a separate bundle. Vite emits it as an
// asset and MapLibre loads it from here in dev and in the built PWA.
setWorkerUrl(maplibreWorkerUrl);

// Self-hosted (and trimmed) copy of the OpenFreeMap Liberty style. It is
// committed under apps/web/public/map/style.json, preloaded from index.html and
// precached by the service worker, so the map no longer waits on a cross-origin
// style JSON fetch (or its sprite atlas) before it can draw.
const STYLE_URL = '/map/style.json';
const INITIAL_CENTER: [number, number] = [120.9842, 14.5995];
const INITIAL_ZOOM = 11;

/** True when any input can hover (phones report `none`, so we skip hover work). */
function hasHoverInput(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(any-hover: hover)').matches;
}

const ROUTES_SOURCE = 'biyahey-routes';
const PINS_SOURCE = 'biyahey-pins';
const SKETCH_SOURCE = 'biyahey-sketch';
const ROUTE_LAYERS = [
  'route-other',
  'route-selected',
  'route-selected-walk',
  'route-active',
] as const;

type LonLat = [number, number];

interface RouteFeature extends Feature<LineString, {
  routeId: string;
  legIndex: number;
  mode: string;
  selected: boolean;
  active: boolean;
}> {
  type: 'Feature';
  properties: {
    routeId: string;
    legIndex: number;
    mode: string;
    selected: boolean;
    active: boolean;
  };
  geometry: { type: 'LineString'; coordinates: LonLat[] };
}

function legCoordinates(itinerary: ItineraryDto, legIndex: number): LonLat[] {
  const leg = itinerary.legs[legIndex];
  if (leg === undefined) return [];
  if (leg.geometry !== undefined) {
    const points = decodePolyline(leg.geometry.points, leg.geometry.precision);
    if (points.length >= 2) return points.map(([lat, lon]): LonLat => [lon, lat]);
  }
  return [
    [leg.from.lon, leg.from.lat],
    [leg.to.lon, leg.to.lat],
  ];
}

function routeFeatures(state: MapState): RouteFeature[] {
  const features: RouteFeature[] = [];
  for (const itinerary of state.itineraries) {
    const selected = itinerary.id === state.selectedId;
    itinerary.legs.forEach((leg, legIndex) => {
      const coordinates = legCoordinates(itinerary, legIndex);
      if (coordinates.length < 2) return;
      features.push({
        type: 'Feature',
        properties: {
          routeId: itinerary.id,
          legIndex,
          mode: leg.mode,
          selected,
          active: selected && state.activeLegIndex === legIndex,
        },
        geometry: { type: 'LineString', coordinates },
      });
    });
  }
  return features;
}

type PinProperties = { kind: string; label?: string };
type PinFeature = Feature<Point, PinProperties>;

function pinFeatures(state: MapState): FeatureCollection<Point, PinProperties> {
  const endpoints: MapEndpoint[] =
    state.endpoints.length > 0
      ? state.endpoints
      : (() => {
          const selected = state.itineraries.find((itinerary) => itinerary.id === state.selectedId);
          if (selected === undefined || selected.legs.length === 0) return [];
          const first = selected.legs[0]!;
          const last = selected.legs[selected.legs.length - 1]!;
          return [
            { lat: first.from.lat, lon: first.from.lon, label: first.from.name, kind: 'origin' as const },
            { lat: last.to.lat, lon: last.to.lon, label: last.to.name, kind: 'destination' as const },
          ];
        })();
  const features: PinFeature[] = endpoints.map((endpoint, index) => ({
    type: 'Feature',
    // Sketch pins carry their stop number; every other mode leaves `label` off
    // so the `pin-label` symbol layer renders nothing.
    properties:
      state.sketch === null
        ? { kind: endpoint.kind }
        : { kind: endpoint.kind, label: String(endpoint.number ?? index + 1) },
    geometry: { type: 'Point', coordinates: [endpoint.lon, endpoint.lat] },
  }));
  if (state.userLocation !== null) {
    features.push({
      type: 'Feature',
      properties: { kind: 'user' },
      geometry: {
        type: 'Point',
        coordinates: [state.userLocation.lon, state.userLocation.lat],
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

function fitCoordinates(state: MapState, kind: FitKind): LonLat[] {
  if (kind === 'sketch') {
    return (state.sketch ?? []).map(({ lat, lon }): LonLat => [lon, lat]);
  }
  const selected =
    state.itineraries.find((itinerary) => itinerary.id === state.selectedId) ?? state.itineraries[0];
  if (selected === undefined) return [];
  if (kind === 'all') {
    return state.itineraries.flatMap((itinerary) =>
      itinerary.legs.flatMap((_, index) => legCoordinates(itinerary, index)),
    );
  }
  if (kind === 'active-leg' && state.activeLegIndex !== null) {
    return legCoordinates(selected, state.activeLegIndex);
  }
  return selected.legs.flatMap((_, index) => legCoordinates(selected, index));
}

function boundsOf(coordinates: LonLat[]): LngLatBounds | null {
  if (coordinates.length === 0) return null;
  const first = coordinates[0]!;
  const bounds = new LngLatBounds(first, first);
  for (const coordinate of coordinates) bounds.extend(coordinate);
  return bounds;
}

function addLayers(map: MapLibreMap): void {
  map.addSource(ROUTES_SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
  });
  map.addSource(PINS_SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
  });
  map.addSource(SKETCH_SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
  });

  map.addLayer({
    id: 'route-other',
    type: 'line',
    source: ROUTES_SOURCE,
    filter: ['!', ['get', 'selected']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#94a3b8', 'line-width': 4, 'line-opacity': 0.7 },
  });
  map.addLayer({
    id: 'route-active',
    type: 'line',
    source: ROUTES_SOURCE,
    filter: ['get', 'active'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': modeColorExpression() as ExpressionSpecification,
      'line-width': 11,
      'line-opacity': 0.25,
    },
  });
  map.addLayer({
    id: 'route-selected',
    type: 'line',
    source: ROUTES_SOURCE,
    filter: ['all', ['get', 'selected'], ['!=', ['get', 'mode'], 'walk']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': modeColorExpression() as ExpressionSpecification,
      'line-width': 6,
    },
  });
  map.addLayer({
    id: 'route-selected-walk',
    type: 'line',
    source: ROUTES_SOURCE,
    filter: ['all', ['get', 'selected'], ['==', ['get', 'mode'], 'walk']],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-color': '#6b7280',
      'line-width': 4,
      'line-dasharray': [2, 2],
    },
  });
  // The /contribute sketch line sits below the pins so the stop numbers stay
  // readable. A white halo keeps the dashed line legible over any basemap.
  map.addLayer({
    id: 'sketch-line-halo',
    type: 'line',
    source: SKETCH_SOURCE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 },
  });
  map.addLayer({
    id: 'sketch-line',
    type: 'line',
    source: SKETCH_SOURCE,
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-color': '#0066eb',
      'line-width': 4,
      'line-dasharray': [1.5, 1.5],
      'line-opacity': 0.9,
    },
  });
  map.addLayer({
    id: 'pin-dot',
    type: 'circle',
    source: PINS_SOURCE,
    filter: ['!=', ['get', 'kind'], 'user'],
    paint: {
      'circle-radius': 8,
      'circle-color': [
        'match',
        ['get', 'kind'],
        'origin',
        '#00af5f',
        'destination',
        '#e12e2e',
        '#495057',
      ],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 3,
    },
  });
  // Stop numbers in sketch mode only: the filter hides the layer entirely when
  // a pin has no `label` property (home, options and detail modes).
  map.addLayer({
    id: 'pin-label',
    type: 'symbol',
    source: PINS_SOURCE,
    filter: ['has', 'label'],
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 10,
      'text-anchor': 'center',
      'text-allow-overlap': true,
    },
    // A dark halo keeps the 10 px number readable on the green start pin
    // (~2.9:1 white-on-green without it) and the red end pin.
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#212529', 'text-halo-width': 1.4 },
  });
  map.addLayer({
    id: 'pin-user',
    type: 'circle',
    source: PINS_SOURCE,
    filter: ['==', ['get', 'kind'], 'user'],
    paint: {
      'circle-radius': 7,
      'circle-color': '#0066eb',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 3,
    },
  });
}

function updateMap(map: MapLibreMap, state: MapState, lastFit: { current: number }): void {
  const routeSource = map.getSource(ROUTES_SOURCE) as GeoJSONSource | undefined;
  routeSource?.setData({ type: 'FeatureCollection', features: routeFeatures(state) } as never);
  const pinSource = map.getSource(PINS_SOURCE) as GeoJSONSource | undefined;
  pinSource?.setData(pinFeatures(state) as never);
  const sketchSource = map.getSource(SKETCH_SOURCE) as GeoJSONSource | undefined;
  // The BFF-routed street path wins; until it lands (or if it failed) the
  // line is the straight connector between the placed pins.
  const line = sketchLine(state.sketchPath ?? state.sketch);
  sketchSource?.setData(
    (line === null ? { type: 'FeatureCollection', features: [] } : line) as never,
  );

  if (state.fit.nonce === lastFit.current) return;
  lastFit.current = state.fit.nonce;
  const coordinates = fitCoordinates(state, state.fit.kind);
  const bounds = boundsOf(coordinates);
  if (bounds === null) return;
  // In sketch mode the right edge stays wider than the locate FAB (44 px at a
  // 16 px inset), otherwise a start pin at the route's east edge can hide
  // under the control. Other modes keep the original 48 px.
  const edgePadding = state.fit.kind === 'sketch' ? 80 : 48;
  map.fitBounds(bounds, {
    padding: {
      top: 64,
      right: edgePadding,
      bottom: Math.max(48, state.inset.bottom + 24),
      left: Math.max(48, state.inset.left + 24),
    },
    maxZoom: 16.5,
    duration: 700,
  });
}

/**
 * Draw the current map state and wire the canvas's click, hover and locate
 * interactions. Mounted once at the shell level; state flows through
 * {@link mapActions}, not props.
 */
export function MapCanvas() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const lastFit = useRef(0);
  const [ready, setReady] = useState(false);
  const [locateState, setLocateState] = useState<'idle' | 'locating'>('idle');
  const state = useMapState();
  const { t } = useCopy();

  useEffect(() => {
    if (container.current === null) return;
    const map = new MapLibreMap({
      container: container.current,
      style: STYLE_URL,
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
      attributionControl: false,
      // Metro Manila only: wrapping the world duplicates tiles/place labels at
      // low zoom for no benefit and costs extra tile/placement work.
      renderWorldCopies: false,
      // No tile/symbol fade-in animation: the first frame is already the map
      // the rider will read, and phones stop re-compositing fades on every pan.
      fadeDuration: 0,
      // While the initial fitBounds/flyTo camera animates, do not finish tile
      // requests for zoom levels we are leaving - cancels wasted tile loads.
      cancelPendingTileRequestsWhileZooming: true,
    });
    mapRef.current = map;
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    const onStyleLoad = () => {
      if (map.getSource(ROUTES_SOURCE) === undefined) addLayers(map);
      setReady(true);
      updateMap(map, getMapState(), lastFit);
    };
    map.on('style.load', onStyleLoad);

    map.on('click', (event) => {
      const current = getMapState();
      const features = map.queryRenderedFeatures(event.point, {
        layers: ROUTE_LAYERS as unknown as string[],
      });
      const feature = features[0];
      if (feature === undefined) return;
      const properties = feature.properties ?? {};
      const routeId = String(properties.routeId ?? '');
      const legIndex = Number(properties.legIndex ?? 0);
      if (current.mode === 'options' && routeId.length > 0) {
        mapActions.selectItinerary(routeId);
      } else if (current.mode === 'detail') {
        mapActions.focusLeg(current.activeLegIndex === legIndex ? null : legIndex);
      }
    });

    // Reticle picking: the crosshair is fixed, so every settle of the camera is
    // a new candidate point. The overlay itself never moves the map.
    map.on('moveend', () => {
      if (!getMapState().pick.active) return;
      const center = map.getCenter();
      mapActions.setPickCenter({ lat: center.lat, lon: center.lng });
    });

    // Hover highlighting is desktop-only and must never run per mousemove: a
    // pointer move fires 60-120x/s and queryRenderedFeatures is one of the most
    // expensive MapLibre calls. Coalesce into one query per animation frame and
    // skip it entirely on touch-only devices (no hover state exists there).
    let hoverFrame: number | null = null;
    let hoverPoint: MapMouseEvent['point'] | null = null;
    const updateHover = () => {
      hoverFrame = null;
      const point = hoverPoint;
      hoverPoint = null;
      if (point === null) return;
      const features = map.queryRenderedFeatures(point, {
        layers: ROUTE_LAYERS as unknown as string[],
      });
      const cursor = features.length > 0 ? 'pointer' : '';
      if (map.getCanvas().style.cursor !== cursor) map.getCanvas().style.cursor = cursor;
    };
    const onMouseMove = (event: MapMouseEvent) => {
      hoverPoint = event.point;
      if (hoverFrame === null) hoverFrame = requestAnimationFrame(updateHover);
    };
    if (hasHoverInput()) map.on('mousemove', onMouseMove);

    return () => {
      if (hoverFrame !== null) cancelAnimationFrame(hoverFrame);
      map.remove();
      mapRef.current = null;
    };
    // Created once; store state is pushed in by the effect below.
  }, []);

  useEffect(() => {
    if (!ready || mapRef.current === null) return;
    updateMap(mapRef.current, state, lastFit);
  }, [ready, state]);

  // Opening the reticle takes the camera as it stands: the screen only guesses a
  // centre, and the first real one is whatever the map reports on activation.
  useEffect(() => {
    if (!ready || mapRef.current === null || !state.pick.active) return;
    const center = mapRef.current.getCenter();
    mapActions.setPickCenter({ lat: center.lat, lon: center.lng });
  }, [ready, state.pick.active]);

  const locate = () => {
    const map = mapRef.current;
    if (map === null || !('geolocation' in navigator)) return;
    setLocateState('locating');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const location = { lat: position.coords.latitude, lon: position.coords.longitude };
        mapActions.setUserLocation(location);
        map.flyTo({ center: [location.lon, location.lat], zoom: 15, duration: 900 });
        setLocateState('idle');
      },
      () => setLocateState('idle'),
      { enableHighAccuracy: true, timeout: 8_000 },
    );
  };

  return (
    <div className="relative size-full" aria-label={t('map.region')} role="region">
      <div className="absolute inset-0">
        {/* MapLibre sets `position: relative` on its container, so this wrapper
            owns the layout size and the container only fills it. */}
        <div ref={container} className="size-full bg-[#eceff1]" />
      </div>

      <PickOverlay />

      <button
        type="button"
        onClick={locate}
        aria-label={locateState === 'locating' ? t('map.locating') : t('map.locate')}
        className="absolute right-4 z-20 flex size-11 items-center justify-center rounded-full border border-line bg-white text-ink shadow-md transition hover:bg-canvas"
        style={{ bottom: Math.max(16, state.inset.bottom + 16) }}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

export default MapCanvas;
