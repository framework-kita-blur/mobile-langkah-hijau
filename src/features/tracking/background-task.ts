import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { getVehicles } from '@/services/data-service';

import { CAMPUS_POLYGON } from './campus-geofence';
import {
  clearSession,
  loadSession,
  loadTrackingConfig,
  saveSession,
  saveTrackingConfig,
  saveTrip,
  type TrackingConfig,
} from './db';
import { EMISSION_FACTORS, emissionFactor } from './emission';
import {
  checkExpiry,
  processPoint,
  type SessionConfig,
  type TrackPoint,
} from './session-engine';

export const LOCATION_TASK_NAME = 'langkahhijau-location-task';

type VehicleSnapshot = Omit<TrackingConfig, 'userId'>;

function resolveActiveVehicle(): VehicleSnapshot {
  const vehicle = getVehicles().find((item) => item.isActive);

  if (!vehicle) {
    // TODO: ganti dengan kendaraan aktif dari backend saat endpoint tersedia.
    return {
      vehicleId: 'motor-default',
      vehicleType: 'motorcycle',
      emissionFactor: EMISSION_FACTORS.motorcycle,
    };
  }

  // TODO: id kendaraan mock ('v1') bukan UUID dari server. Simpan apa adanya
  // sampai kendaraan terhubung ke backend, lalu ganti dengan id server.
  return {
    vehicleId: vehicle.id,
    vehicleType: vehicle.type,
    emissionFactor: emissionFactor(vehicle),
  };
}

/** Snapshot yang dipakai tracker nyata maupun simulasi pengembangan. */
export function buildSessionConfig(userId: string): SessionConfig {
  const snapshot = resolveActiveVehicle();
  return {
    userId,
    vehicleId: snapshot.vehicleId,
    emissionFactor: snapshot.emissionFactor,
    polygon: CAMPUS_POLYGON,
  };
}

if (Platform.OS !== 'web') {
  // Wajib di scope global agar task bisa dijalankan tanpa komponen React.
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
    LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error || !data?.locations?.length) return;

      try {
        const config = await loadTrackingConfig();
        if (!config) return;

        const sessionConfig: SessionConfig = {
          userId: config.userId,
          vehicleId: config.vehicleId,
          emissionFactor: config.emissionFactor,
          polygon: CAMPUS_POLYGON,
        };

        let state = await loadSession(config.userId);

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
          if (result.finished) await saveTrip(result.finished);
        }

        if (state) {
          await saveSession(state);
        } else {
          await clearSession(config.userId);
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

  const snapshot = resolveActiveVehicle();
  await saveTrackingConfig({ ...snapshot, userId });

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
  const config = await loadTrackingConfig();
  if (!config) return null;

  const state = await loadSession(config.userId);
  if (!state) return null;

  const result = checkExpiry(state, now);
  if (result.state) return null;

  if (result.finished) await saveTrip(result.finished);
  await clearSession(config.userId);
  return result.finished ?? null;
}
