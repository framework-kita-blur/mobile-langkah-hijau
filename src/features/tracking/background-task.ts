import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { getStoredUser } from '@/lib/token-storage';
import { getActiveGeofencePolygons } from '@/services/geofence-service';
import { autoSyncPendingTrips } from '@/services/sync-service';
import type { Vehicle } from '@/types/vehicle';

import {
  clearSession,
  clearTrackingConfig,
  getActiveCachedVehicle,
  loadSession,
  loadTrackingConfig,
  saveSession,
  saveTrackingConfig,
  saveTrip,
} from './db';
import { emissionFactor } from './emission';
import {
  checkExpiry,
  processPoint,
  type SessionConfig,
  type TrackPoint,
} from './session-engine';

export const LOCATION_TASK_NAME = 'langkahhijau-location-task';

const sessionLocks = new Map<string, Promise<void>>();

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

async function resolveActiveVehicle(userId: string): Promise<Vehicle> {
  const vehicle = await getActiveCachedVehicle(userId);
  if (!vehicle) {
    throw new Error(
      'Tambahkan dan aktifkan minimal satu kendaraan terlebih dahulu sebelum merekam perjalanan.',
    );
  }
  return vehicle;
}

/** Snapshot yang dipakai tracker nyata maupun simulasi pengembangan. */
export async function buildSessionConfig(userId: string): Promise<SessionConfig> {
  const [vehicle, polygons] = await Promise.all([
    resolveActiveVehicle(userId),
    getActiveGeofencePolygons(),
  ]);

  return {
    userId,
    vehicleId: vehicle.id,
    emissionFactor: emissionFactor(vehicle),
    polygons,
  };
}

export async function syncTrackingConfigWithActiveVehicle(
  userId: string,
  vehicle: Vehicle | null,
): Promise<void> {
  const storedUser = await getStoredUser();
  if (storedUser?.id !== userId) return;

  const [config, active] = await Promise.all([loadTrackingConfig(), isTrackingActive()]);

  if (vehicle === null) {
    if (config?.userId === userId || (active && !config)) {
      await stopTracking();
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
    });
  }
}

if (Platform.OS !== 'web') {
  // Wajib di scope global agar task bisa dijalankan tanpa komponen React.
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
    LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error || !data?.locations?.length) return;

      try {
        const [initialConfig, polygons] = await Promise.all([
          loadTrackingConfig(),
          getActiveGeofencePolygons(),
        ]);
        if (!initialConfig) return;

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
          let tripSaved = false;

          for (const location of data.locations) {
            const point: TrackPoint = {
              lat: location.coords.latitude,
              lng: location.coords.longitude,
              speedMps: location.coords.speed,
              accuracy: location.coords.accuracy,
              timestamp: location.timestamp,
            };

            // Pakai waktu titik agar batch tertunda tidak langsung kedaluwarsa.
            const result = processPoint(state, point, point.timestamp, sessionConfig);
            state = result.state;
            if (result.finished) {
              await saveTrip(result.finished);
              tripSaved = true;
            }
          }

          if (state) {
            await saveSession(state);
          } else {
            await clearSession(config.userId);
          }

          return tripSaved ? config.userId : null;
        });

        if (finishedUserId && (await getStoredUser())?.id === finishedUserId) {
          void autoSyncPendingTrips(finishedUserId);
        }
      } catch {
        // Task latar belakang tidak boleh melempar error.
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

  const vehicle = await resolveActiveVehicle(userId);
  await saveTrackingConfig({
    userId,
    vehicleId: vehicle.id,
    vehicleType: vehicle.type,
    emissionFactor: emissionFactor(vehicle),
  });

  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.Balanced,
    // Hemat baterai: kirim saat bergerak ~50 m atau tiap 30 detik.
    distanceInterval: 50,
    timeInterval: 30_000,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'Langkah Hijau merekam perjalanan',
      notificationBody: 'Perjalananmu dicatat di latar belakang. Ketuk untuk membuka aplikasi.',
      notificationColor: '#266210',
      killServiceOnDestroy: false,
    },
  });
}

export async function stopTracking(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  } catch {
    // Penghentian tracking tidak boleh menggagalkan logout.
  }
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

    if (result.finished) await saveTrip(result.finished);
    await clearSession(config.userId);
    return result.finished ?? null;
  });

  if (finished && (await getStoredUser())?.id === initialConfig.userId) {
    void autoSyncPendingTrips(initialConfig.userId);
  }
  return finished;
}
