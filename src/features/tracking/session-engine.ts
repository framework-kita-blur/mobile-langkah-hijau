import { haversineKm, pointInAnyPolygon, type GeoPoint } from './geo';

/** Ambang mulai bergerak: 20 km/jam dalam m/s. */
export const MIN_MOVING_SPEED_MPS = 20 / 3.6;
/** Ambang lanjut bergerak saat sesi sudah aktif (macet/jalan pelan): 8 km/jam dalam m/s. */
export const MIN_CONTINUE_SPEED_MPS = 8 / 3.6;
export const MAX_ACCURACY_M = 80;
/** Celah maksimum antar titik yang jaraknya masih boleh diakumulasi (30 menit). */
export const GAP_RESET_MS = 30 * 60 * 1000;
/** Sesi berakhir setelah 2 jam tanpa titik bergerak. */
export const SESSION_END_MS = 2 * 60 * 60 * 1000;
/** Perjalanan di bawah 100 meter dianggap bukan perjalanan sungguhan. */
export const MIN_TRIP_DISTANCE_KM = 0.1;
/** Guard teleportasi: kecepatan turunan di atas 60 m/s (216 km/jam) ditolak. */
export const MAX_DERIVED_SPEED_MPS = 60;
/** Jeda minimum antar titik untuk menghitung kecepatan fallback (detik). */
export const MIN_FALLBACK_ELAPSED_S = 3;
/** Perpindahan minimum agar tidak dianggap noise/jitter GPS (meter). */
export const MIN_FALLBACK_DISTANCE_M = 25;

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
  acceptedPoints?: TrackPoint[];
};

export function isUsablePoint(point: TrackPoint): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  if (!Number.isFinite(point.timestamp)) return false;
  return point.accuracy === null || point.accuracy <= MAX_ACCURACY_M;
}

function hasReportedSpeed(point: TrackPoint): boolean {
  return point.speedMps !== null && Number.isFinite(point.speedMps) && point.speedMps > 0;
}

function resolveSpeed(
  state: SessionState | null,
  point: TrackPoint,
  previousPoint?: TrackPoint | null,
): number | null {
  if (hasReportedSpeed(point)) {
    return point.speedMps;
  }

  const stateRef = state
    ? {
        lat: state.lastLat,
        lng: state.lastLng,
        timestamp: state.lastMovingAt,
        accuracy: null as number | null,
      }
    : null;
  const prevRef =
    previousPoint && isUsablePoint(previousPoint)
      ? {
          lat: previousPoint.lat,
          lng: previousPoint.lng,
          timestamp: previousPoint.timestamp,
          accuracy: previousPoint.accuracy,
        }
      : null;

  // Selalu pakai titik referensi paling baru agar jeda berhenti atau celah > 5 menit tidak memacetkan fallback.
  const ref =
    prevRef && (!stateRef || prevRef.timestamp > stateRef.timestamp) ? prevRef : stateRef;

  if (!ref) return null;

  const elapsedSeconds = (point.timestamp - ref.timestamp) / 1000;
  if (elapsedSeconds < MIN_FALLBACK_ELAPSED_S || elapsedSeconds > GAP_RESET_MS / 1000) {
    return null;
  }

  const distanceM =
    haversineKm({ lat: ref.lat, lng: ref.lng }, { lat: point.lat, lng: point.lng }) * 1000;
  const minDisplacementM = Math.max(
    MIN_FALLBACK_DISTANCE_M,
    (point.accuracy ?? 0) + (ref.accuracy ?? 0),
  );
  if (distanceM < minDisplacementM) return 0;

  const derivedSpeed = distanceM / elapsedSeconds;
  if (!Number.isFinite(derivedSpeed) || derivedSpeed > MAX_DERIVED_SPEED_MPS) {
    return null;
  }
  return derivedSpeed;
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

type ApplyResult = {
  state: SessionState | null;
  acceptedPoints: TrackPoint[];
};

function applyPoint(
  state: SessionState | null,
  point: TrackPoint,
  config: SessionConfig,
  previousPoint?: TrackPoint | null,
): ApplyResult {
  if (!isUsablePoint(point)) return { state, acceptedPoints: [] };
  if (state && point.timestamp < state.lastMovingAt) return { state, acceptedPoints: [] };

  const speed = resolveSpeed(state, point, previousPoint);
  const minSpeedMps = state ? MIN_CONTINUE_SPEED_MPS : MIN_MOVING_SPEED_MPS;
  if (speed === null || speed < minSpeedMps) return { state, acceptedPoints: [] };

  const polygons = resolvePolygons(config);

  if (!state) {
    const derivedFromPrevious =
      !hasReportedSpeed(point) &&
      !!previousPoint &&
      isUsablePoint(previousPoint) &&
      point.timestamp - previousPoint.timestamp > 0 &&
      point.timestamp - previousPoint.timestamp <= GAP_RESET_MS;

    if (derivedFromPrevious && previousPoint) {
      const startInsideCampus = pointInAnyPolygon(
        { lat: previousPoint.lat, lng: previousPoint.lng },
        polygons,
      );
      const lastInsideCampus = pointInAnyPolygon({ lat: point.lat, lng: point.lng }, polygons);
      return {
        state: {
          userId: config.userId,
          vehicleId: config.vehicleId,
          emissionFactor: config.emissionFactor,
          startedAt: previousPoint.timestamp,
          startLat: previousPoint.lat,
          startLng: previousPoint.lng,
          lastMovingAt: point.timestamp,
          lastLat: point.lat,
          lastLng: point.lng,
          distanceKm: haversineKm(
            { lat: previousPoint.lat, lng: previousPoint.lng },
            { lat: point.lat, lng: point.lng },
          ),
          startInsideCampus,
          lastInsideCampus,
          insideCampus: startInsideCampus || lastInsideCampus,
        },
        acceptedPoints: [previousPoint, point],
      };
    }

    const startInside = pointInAnyPolygon({ lat: point.lat, lng: point.lng }, polygons);
    return {
      state: {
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
      },
      acceptedPoints: [point],
    };
  }

  const endInside = pointInAnyPolygon({ lat: point.lat, lng: point.lng }, polygons);
  const startInside = state.startInsideCampus ?? state.insideCampus;

  const gap = point.timestamp - state.lastMovingAt;
  const rawSegKm =
    gap <= 0 || gap > GAP_RESET_MS
      ? 0
      : haversineKm(
          { lat: state.lastLat, lng: state.lastLng },
          { lat: point.lat, lng: point.lng },
        );
  const impliedSpeedMps = gap > 0 ? (rawSegKm * 1000) / (gap / 1000) : Number.POSITIVE_INFINITY;
  const addedKm = impliedSpeedMps <= MAX_DERIVED_SPEED_MPS ? rawSegKm : 0;

  return {
    state: {
      ...state,
      lastMovingAt: point.timestamp,
      lastLat: point.lat,
      lastLng: point.lng,
      distanceKm: state.distanceKm + addedKm,
      startInsideCampus: startInside,
      lastInsideCampus: endInside,
      insideCampus: startInside || endInside,
    },
    acceptedPoints: [point],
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
  previousPoint?: TrackPoint | null,
): ProcessResult {
  const expired = closeIfExpired(state, now);
  const applied = applyPoint(expired.state, point, config, previousPoint);

  return {
    state: applied.state,
    finished: expired.finished,
    acceptedPoints: applied.acceptedPoints,
  };
}

/** Menutup sesi tanpa titik baru (dipanggil saat app dibuka/foreground). */
export function checkExpiry(state: SessionState | null, now: number): ProcessResult {
  return closeIfExpired(state, now);
}

/** Menutup sesi aktif secara manual saat ini juga. */
export function finalizeSessionNow(state: SessionState | null): ProcessResult {
  if (!state) return { state: null };
  return { state: null, finished: finalize(state) };
}
