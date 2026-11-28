import { haversineKm, pointInAnyPolygon, type GeoPoint } from './geo';

/** Ambang bergerak: 20 km/jam dalam m/s. */
export const MIN_MOVING_SPEED_MPS = 20 / 3.6;
export const MAX_ACCURACY_M = 50;
/** Celah antar titik yang tidak dihitung sebagai jarak. */
export const GAP_RESET_MS = 5 * 60 * 1000;
/** Sesi berakhir setelah 2 jam tanpa titik bergerak. */
export const SESSION_END_MS = 2 * 60 * 60 * 1000;
/** Perjalanan di bawah 100 meter dianggap bukan perjalanan sungguhan. */
export const MIN_TRIP_DISTANCE_KM = 0.1;

export type TrackPoint = {
  lat: number;
  lng: number;
  speedMps: number | null;
  accuracy: number | null;
  /** Epoch milliseconds. */
  timestamp: number;
};

export type SessionConfig = {
  userId: string;
  vehicleId: string;
  /** Snapshot faktor emisi saat sesi dimulai. */
  emissionFactor: number;
  polygon?: GeoPoint[];
  polygons?: GeoPoint[][];
};

export type SessionState = {
  userId: string;
  vehicleId: string;
  emissionFactor: number;
  startedAt: number;
  startLat: number;
  startLng: number;
  lastMovingAt: number;
  lastLat: number;
  lastLng: number;
  distanceKm: number;
  startInsideCampus?: boolean;
  lastInsideCampus?: boolean;
  insideCampus: boolean;
};

export type FinishedTrip = {
  userId: string;
  vehicleId: string;
  startedAt: number;
  endedAt: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  distanceKm: number;
  emissionKg: number;
  emissionCategory: 'Scope_3';
  label: 'Unpad' | 'Pribadi';
};

export type ProcessResult = {
  state: SessionState | null;
  finished?: FinishedTrip;
};

function isUsablePoint(point: TrackPoint): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  if (!Number.isFinite(point.timestamp)) return false;
  return point.accuracy === null || point.accuracy <= MAX_ACCURACY_M;
}

function resolveSpeed(state: SessionState | null, point: TrackPoint): number | null {
  if (point.speedMps !== null && Number.isFinite(point.speedMps) && point.speedMps >= 0) {
    return point.speedMps;
  }
  if (!state) return null;

  const elapsedSeconds = (point.timestamp - state.lastMovingAt) / 1000;
  if (elapsedSeconds <= 0) return null;

  const distanceM = haversineKm(
    { lat: state.lastLat, lng: state.lastLng },
    { lat: point.lat, lng: point.lng },
  ) * 1000;
  return distanceM / elapsedSeconds;
}

function finalize(state: SessionState): FinishedTrip | undefined {
  if (state.distanceKm < MIN_TRIP_DISTANCE_KM) return undefined;

  const isUnpad =
    state.startInsideCampus !== undefined && state.lastInsideCampus !== undefined
      ? state.startInsideCampus || state.lastInsideCampus
      : state.insideCampus;

  return {
    userId: state.userId,
    vehicleId: state.vehicleId,
    startedAt: state.startedAt,
    endedAt: state.lastMovingAt,
    startLat: state.startLat,
    startLng: state.startLng,
    endLat: state.lastLat,
    endLng: state.lastLng,
    distanceKm: state.distanceKm,
    emissionKg: state.distanceKm * state.emissionFactor,
    emissionCategory: 'Scope_3',
    label: isUnpad ? 'Unpad' : 'Pribadi',
  };
}

function resolvePolygons(config: SessionConfig): GeoPoint[][] {
  return config.polygons ?? (config.polygon ? [config.polygon] : []);
}

function applyPoint(
  state: SessionState | null,
  point: TrackPoint,
  config: SessionConfig,
): SessionState | null {
  if (!isUsablePoint(point)) return state;
  if (state && point.timestamp < state.lastMovingAt) return state;

  const speed = resolveSpeed(state, point);
  if (speed === null || speed < MIN_MOVING_SPEED_MPS) return state;

  const polygons = resolvePolygons(config);

  if (!state) {
    const startInside = pointInAnyPolygon({ lat: point.lat, lng: point.lng }, polygons);
    return {
      userId: config.userId,
      vehicleId: config.vehicleId,
      emissionFactor: config.emissionFactor,
      startedAt: point.timestamp,
      startLat: point.lat,
      startLng: point.lng,
      lastMovingAt: point.timestamp,
      lastLat: point.lat,
      lastLng: point.lng,
      distanceKm: 0,
      startInsideCampus: startInside,
      lastInsideCampus: startInside,
      insideCampus: startInside,
    };
  }

  const endInside = pointInAnyPolygon({ lat: point.lat, lng: point.lng }, polygons);
  const startInside = state.startInsideCampus ?? state.insideCampus;

  const gap = point.timestamp - state.lastMovingAt;
  const addedKm =
    gap > GAP_RESET_MS
      ? 0
      : haversineKm(
          { lat: state.lastLat, lng: state.lastLng },
          { lat: point.lat, lng: point.lng },
        );

  return {
    ...state,
    lastMovingAt: point.timestamp,
    lastLat: point.lat,
    lastLng: point.lng,
    distanceKm: state.distanceKm + addedKm,
    startInsideCampus: startInside,
    lastInsideCampus: endInside,
    insideCampus: startInside || endInside,
  };
}

function closeIfExpired(state: SessionState | null, now: number): ProcessResult {
  if (!state || now - state.lastMovingAt < SESSION_END_MS) return { state };
  return { state: null, finished: finalize(state) };
}

/**
 * Proses satu titik GPS. Titik lambat hanya dipakai untuk memicu penutupan
 * sesi lewat `now`; titik itu tidak menambah jarak dan tidak memperpanjang sesi.
 */
export function processPoint(
  state: SessionState | null,
  point: TrackPoint,
  now: number,
  config: SessionConfig,
): ProcessResult {
  const expired = closeIfExpired(state, now);
  const nextState = applyPoint(expired.state, point, config);

  return {
    state: nextState,
    finished: expired.finished,
  };
}

/** Menutup sesi tanpa titik baru (dipanggil saat app dibuka/foreground). */
export function checkExpiry(state: SessionState | null, now: number): ProcessResult {
  return closeIfExpired(state, now);
}
