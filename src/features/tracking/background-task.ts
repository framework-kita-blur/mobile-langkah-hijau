import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { PermissionsAndroid, Platform } from 'react-native';

import { getStoredUser } from '@/lib/token-storage';
import { getActiveGeofencePolygons } from '@/services/geofence-service';
import { autoSyncPendingTrips } from '@/services/sync-service';
import type { Vehicle } from '@/types/vehicle';

import {
  attachRoutePointsToTrip,
  clearLastTrackPoint,
  clearSession,
  clearTrackingConfig,
  deleteUnattachedRoutePoints,
  getActiveCachedVehicle,
  isTrackingPaused,
  loadLastTrackPoint,
  loadSession,
  loadTrackingConfig,
  loadTrackingDiagnostics,
  saveLastTrackPoint,
  saveRoutePoints,
  saveSession,
  saveTrackingConfig,
  saveTrackingDiagnostics,
  saveTrip,
  setTrackingPaused,
  type TrackingDiagnostics,
} from './db';
import { emissionFactor } from './emission';
import { haversineKm } from './geo';
import {
  checkExpiry,
  finalizeSessionNow,
  GAP_RESET_MS,
  isUsablePoint,
  MAX_DERIVED_SPEED_MPS,
  MIN_FALLBACK_DISTANCE_M,
  MIN_FALLBACK_ELAPSED_S,
  processPoint,
  type FinishedTrip,
  type SessionConfig,
  type TrackPoint,
} from './session-engine';

export const LOCATION_TASK_NAME = 'langkahhijau-location-task';
export const TRACKING_OPTIONS_VERSION = 3;

const sessionLocks = new Map<string, Promise<void>>();
const ensureLocks = new Map<string, Promise<boolean>>();
const ensureRerunRequested = new Set<string>();
let lifecycleTail: Promise<void> = Promise.resolve();

/** Menserialisasi pembaruan sesi pelacakan per pengguna agar tidak saling menimpa. */
async function withSessionLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const previous = sessionLocks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  sessionLocks.set(userId, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (sessionLocks.get(userId) === tail) {
      sessionLocks.delete(userId);
    }
  }
}

/** Menserialisasi operasi lifecycle pelacakan agar tidak saling menimpa. */
async function withLifecycleLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = lifecycleTail;
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  lifecycleTail = previous.then(() => current);

  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function stopLocationUpdatesUnlocked(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  } catch {
    // Penghentian tracking tidak boleh menggagalkan logout.
  }
}

async function startTrackingUnlocked(
  userId: string,
  options: { clearPaused: boolean },
): Promise<boolean> {
  if ((await getStoredUser())?.id !== userId) {
    if (options.clearPaused) {
      throw new Error('Sesi pengguna tidak sesuai. Silakan masuk ulang.');
    }
    return false;
  }

  const foreground = await Location.getForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    if (options.clearPaused) {
      throw new Error('Izin lokasi belum diberikan.');
    }
    return false;
  }

  const background = await Location.getBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    if (options.clearPaused) {
      throw new Error('Izin lokasi latar belakang belum diberikan.');
    }
    return false;
  }

  if (!options.clearPaused && (await isTrackingPaused(userId))) {
    return false;
  }

  const vehicle = await getActiveCachedVehicle(userId);
  if (!vehicle) {
    if (options.clearPaused) {
      throw new Error(
        'Tambahkan dan aktifkan minimal satu kendaraan terlebih dahulu sebelum merekam perjalanan.',
      );
    }
    return false;
  }

  if (options.clearPaused) {
    await setTrackingPaused(userId, false);
  }

  await saveTrackingConfig({
    userId,
    vehicleId: vehicle.id,
    vehicleType: vehicle.type,
    emissionFactor: emissionFactor(vehicle),
    optionsVersion: TRACKING_OPTIONS_VERSION,
  });

  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.High,
    distanceInterval: 15,
    timeInterval: 10_000,
    deferredUpdatesInterval: 0,
    deferredUpdatesDistance: 0,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'Langkah Hijau merekam perjalanan',
      notificationBody: 'Perjalananmu dicatat di latar belakang. Ketuk untuk membuka aplikasi.',
      notificationColor: '#266210',
      killServiceOnDestroy: false,
    },
  });

  return true;
}

export async function syncTrackingConfigWithActiveVehicle(
  userId: string,
  vehicle: Vehicle | null,
): Promise<void> {
  await withLifecycleLock(async () => {
    const storedUser = await getStoredUser();
    if (storedUser?.id !== userId) return;

    const [config, active] = await Promise.all([loadTrackingConfig(), isTrackingActive()]);

    if (vehicle === null) {
      if (config?.userId === userId || (active && !config)) {
        await stopLocationUpdatesUnlocked();
        await clearTrackingConfig();
      }
      return;
    }

    if (config?.userId === userId || (active && !config)) {
      await saveTrackingConfig({
        userId,
        vehicleId: vehicle.id,
        vehicleType: vehicle.type,
        emissionFactor: emissionFactor(vehicle),
        optionsVersion: config?.optionsVersion ?? TRACKING_OPTIONS_VERSION,
      });
    }
  });
}

function computeDiagnosticSpeedKmh(
  point: TrackPoint,
  lastPoint: TrackPoint | null,
): number | null {
  if (point.speedMps !== null && Number.isFinite(point.speedMps) && point.speedMps > 0) {
    return point.speedMps * 3.6;
  }
  if (!lastPoint || !isUsablePoint(point) || !isUsablePoint(lastPoint)) return null;

  const elapsedSeconds = (point.timestamp - lastPoint.timestamp) / 1000;
  if (elapsedSeconds < MIN_FALLBACK_ELAPSED_S || elapsedSeconds > GAP_RESET_MS / 1000) {
    return null;
  }

  const distanceM =
    haversineKm({ lat: lastPoint.lat, lng: lastPoint.lng }, { lat: point.lat, lng: point.lng }) *
    1000;
  const minDisplacementM = Math.max(
    MIN_FALLBACK_DISTANCE_M,
    (point.accuracy ?? 0) + (lastPoint.accuracy ?? 0),
  );
  if (distanceM < minDisplacementM) return 0;

  const derivedSpeed = distanceM / elapsedSeconds;
  if (!Number.isFinite(derivedSpeed) || derivedSpeed > MAX_DERIVED_SPEED_MPS) {
    return null;
  }
  return derivedSpeed * 3.6;
}

async function recordTrackingError(userId: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  try {
    await withSessionLock(userId, async () => {
      const prev = await loadTrackingDiagnostics(userId);
      await saveTrackingDiagnostics(userId, { ...prev, lastError: message });
    });
  } catch {
    // Diagnostics write failure must never throw.
  }
}

if (Platform.OS !== 'web') {
  // Wajib di scope global agar task bisa dijalankan tanpa komponen React.
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
    LOCATION_TASK_NAME,
    async ({ data, error }) => {
      let activeUserId: string | null = null;
      if (error) {
        try {
          const config = await loadTrackingConfig();
          if (config) {
            await recordTrackingError(config.userId, error.message ?? error);
          }
        } catch {
          // Task latar belakang tidak boleh melempar error.
        }
        return;
      }
      if (!data?.locations?.length) return;

      try {
        const [initialConfig, polygons] = await Promise.all([
          loadTrackingConfig(),
          getActiveGeofencePolygons(),
        ]);
        if (!initialConfig) return;
        activeUserId = initialConfig.userId;

        const finishedUserId = await withSessionLock(initialConfig.userId, async () => {
          const config = await loadTrackingConfig();
          if (!config || config.userId !== initialConfig.userId) return null;

          const sessionConfig: SessionConfig = {
            userId: config.userId,
            vehicleId: config.vehicleId,
            emissionFactor: config.emissionFactor,
            polygons,
          };

          let state = await loadSession(config.userId);
          let lastPoint = await loadLastTrackPoint(config.userId);
          let diag = await loadTrackingDiagnostics(config.userId);
          let tripSaved = false;
          const pendingRoutePoints = new Map<number, TrackPoint[]>();

          const flushPendingRoutePoints = async (sessionStartedAt?: number) => {
            if (sessionStartedAt !== undefined) {
              const queued = pendingRoutePoints.get(sessionStartedAt);
              if (queued && queued.length > 0) {
                await saveRoutePoints(config.userId, sessionStartedAt, queued);
                pendingRoutePoints.delete(sessionStartedAt);
              }
              return;
            }
            for (const [startedAt, queued] of pendingRoutePoints.entries()) {
              if (queued.length > 0) {
                await saveRoutePoints(config.userId, startedAt, queued);
              }
            }
            pendingRoutePoints.clear();
          };

          const orderedLocations = [...data.locations].sort((a, b) => a.timestamp - b.timestamp);

          for (const location of orderedLocations) {
            const point: TrackPoint = {
              lat: location.coords.latitude,
              lng: location.coords.longitude,
              speedMps: location.coords.speed,
              accuracy: location.coords.accuracy,
              timestamp: location.timestamp,
            };

            const prevStartedAt = state?.startedAt ?? null;

            // Pakai waktu titik agar batch tertunda tidak langsung kedaluwarsa.
            const result = processPoint(state, point, point.timestamp, sessionConfig, lastPoint);
            const lastSpeedKmh = computeDiagnosticSpeedKmh(point, lastPoint);

            diag = {
              lastLocationAt: point.timestamp,
              lastSpeedKmh,
              lastAccuracyM: point.accuracy,
              pointsReceived: diag.pointsReceived + 1,
              lastError: null,
            };

            if (isUsablePoint(point) && (!lastPoint || point.timestamp >= lastPoint.timestamp)) {
              lastPoint = point;
            }

            if (result.finished) {
              await flushPendingRoutePoints(result.finished.startedAt);
              const activityId = await saveTrip(result.finished);
              await attachRoutePointsToTrip(config.userId, result.finished.startedAt, activityId);
              tripSaved = true;
            } else if (
              prevStartedAt !== null &&
              (!result.state || result.state.startedAt !== prevStartedAt)
            ) {
              pendingRoutePoints.delete(prevStartedAt);
              await deleteUnattachedRoutePoints(config.userId, prevStartedAt);
            }

            if (result.state && result.acceptedPoints && result.acceptedPoints.length > 0) {
              const list = pendingRoutePoints.get(result.state.startedAt) ?? [];
              list.push(...result.acceptedPoints);
              pendingRoutePoints.set(result.state.startedAt, list);
            }

            state = result.state;
          }

          await flushPendingRoutePoints();

          if (state) {
            await saveSession(state);
          } else {
            await clearSession(config.userId);
          }
          if (lastPoint) {
            await saveLastTrackPoint(config.userId, lastPoint);
          }
          await saveTrackingDiagnostics(config.userId, diag);

          return tripSaved ? config.userId : null;
        });

        if (finishedUserId && (await getStoredUser())?.id === finishedUserId) {
          void autoSyncPendingTrips(finishedUserId);
        }
      } catch (err) {
        if (activeUserId) {
          await recordTrackingError(activeUserId, err);
        }
      }
    },
  );
}

export async function startTracking(userId: string): Promise<void> {
  const foreground = await Location.getForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    throw new Error('Izin lokasi belum diberikan.');
  }

  const background = await Location.getBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    throw new Error('Izin lokasi latar belakang belum diberikan.');
  }

  if (
    Platform.OS === 'android' &&
    typeof Platform.Version === 'number' &&
    Platform.Version >= 33
  ) {
    try {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    } catch {
      // Non-fatal if user denies or OS throws; foreground service notification still attempts start.
    }
  }

  await withLifecycleLock(async () => {
    await startTrackingUnlocked(userId, { clearPaused: true });
  });
}

export async function stopTracking(): Promise<void> {
  await withLifecycleLock(() => stopLocationUpdatesUnlocked());
}

export async function pauseTracking(userId: string): Promise<void> {
  await withLifecycleLock(async () => {
    await setTrackingPaused(userId, true);
    await stopLocationUpdatesUnlocked();
    await clearTrackingConfig();
  });
}

async function runEnsureTracking(userId: string): Promise<boolean> {
  try {
    if (Platform.OS === 'web') return false;

    return await withLifecycleLock(async () => {
      if ((await getStoredUser())?.id !== userId) return false;
      if (await isTrackingPaused(userId)) return false;

      const [foreground, background] = await Promise.all([
        Location.getForegroundPermissionsAsync(),
        Location.getBackgroundPermissionsAsync(),
      ]);
      if (foreground.status !== 'granted' || background.status !== 'granted') {
        return false;
      }

      const vehicle = await getActiveCachedVehicle(userId);
      if (!vehicle) return false;

      const [active, config] = await Promise.all([isTrackingActive(), loadTrackingConfig()]);
      const nextFactor = emissionFactor(vehicle);

      if (
        !active ||
        !config ||
        config.userId !== userId ||
        config.optionsVersion !== TRACKING_OPTIONS_VERSION
      ) {
        return startTrackingUnlocked(userId, { clearPaused: false });
      }

      if (
        config.vehicleId !== vehicle.id ||
        config.vehicleType !== vehicle.type ||
        config.emissionFactor !== nextFactor
      ) {
        await saveTrackingConfig({
          userId,
          vehicleId: vehicle.id,
          vehicleType: vehicle.type,
          emissionFactor: nextFactor,
          optionsVersion: TRACKING_OPTIONS_VERSION,
        });
      }

      return true;
    });
  } catch (err) {
    await recordTrackingError(userId, err);
    return false;
  }
}

export function ensureTrackingRunning(userId: string): Promise<boolean> {
  const existing = ensureLocks.get(userId);
  if (existing) {
    ensureRerunRequested.add(userId);
    return existing;
  }

  let promise!: Promise<boolean>;
  promise = (async () => {
    try {
      let result = await runEnsureTracking(userId);
      while (ensureRerunRequested.delete(userId)) {
        result = await runEnsureTracking(userId);
      }
      return result;
    } finally {
      ensureRerunRequested.delete(userId);
      if (ensureLocks.get(userId) === promise) {
        ensureLocks.delete(userId);
      }
    }
  })();

  ensureLocks.set(userId, promise);
  return promise;
}

export async function isTrackingActive(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  } catch {
    return false;
  }
}

/** Tutup sesi yang sudah lewat 2 jam tanpa titik bergerak. */
export async function expireStaleSession(now = Date.now()) {
  const initialConfig = await loadTrackingConfig();
  if (!initialConfig) return null;

  const finished = await withSessionLock(initialConfig.userId, async () => {
    const config = await loadTrackingConfig();
    if (!config || config.userId !== initialConfig.userId) return null;

    const state = await loadSession(config.userId);
    if (!state) return null;

    const result = checkExpiry(state, now);
    if (result.state) return null;

    if (result.finished) {
      const activityId = await saveTrip(result.finished);
      await attachRoutePointsToTrip(config.userId, state.startedAt, activityId);
    } else {
      await deleteUnattachedRoutePoints(config.userId, state.startedAt);
    }
    await clearSession(config.userId);
    await clearLastTrackPoint(config.userId);
    return result.finished ?? null;
  });

  if (finished && (await getStoredUser())?.id === initialConfig.userId) {
    void autoSyncPendingTrips(initialConfig.userId);
  }
  return finished;
}

export async function finalizeActiveSessionNow(
  userId: string,
): Promise<{ finished: FinishedTrip | null; discardedShort: boolean }> {
  const outcome = await withSessionLock(userId, async () => {
    const state = await loadSession(userId);
    if (!state) return { finished: null, discardedShort: false };

    const result = finalizeSessionNow(state);
    if (result.finished) {
      const activityId = await saveTrip(result.finished);
      await attachRoutePointsToTrip(userId, state.startedAt, activityId);
    } else {
      await deleteUnattachedRoutePoints(userId, state.startedAt);
    }
    await clearSession(userId);
    await clearLastTrackPoint(userId);
    return { finished: result.finished ?? null, discardedShort: !result.finished };
  });

  if (outcome.finished && (await getStoredUser())?.id === userId) {
    void autoSyncPendingTrips(userId);
  }
  return outcome;
}

export async function getTrackingDiagnostics(userId: string): Promise<TrackingDiagnostics> {
  return loadTrackingDiagnostics(userId);
}
