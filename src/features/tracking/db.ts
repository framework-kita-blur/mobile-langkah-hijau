import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import type { FuelType, Vehicle, VehicleType } from '@/types/vehicle';

import type { CachedGeofence } from './campus-geofence';
import type { GeoPoint } from './geo';
import type { FinishedTrip, SessionState, TrackPoint } from './session-engine';

const DB_NAME = 'langkahhijau.db';
const SCHEMA_VERSION = 3;

export type StoredTrip = {
  activityId: string;
  userId: string;
  vehicleId: string;
  startTime: string;
  endTime: string;
  mileageKm: number;
  producedEmissionKg: number;
  startLat: number;
  startLong: number;
  endLat: number;
  endLong: number;
  emissionCategory: string;
  geofenceLabel: 'Unpad' | 'Pribadi';
  syncStatus: 'pending' | 'synced';
};

export type StoredRoutePoint = {
  id: number;
  userId: string;
  sessionStartedAt: number;
  activityId: string | null;
  lat: number;
  lng: number;
  speedMps: number | null;
  accuracy: number | null;
  timestamp: number;
};

export type TrackingConfig = {
  userId: string;
  vehicleId: string;
  vehicleType: VehicleType;
  emissionFactor: number;
  optionsVersion?: number;
};

export type TrackingDiagnostics = {
  lastLocationAt: number | null;
  lastSpeedKmh: number | null;
  lastAccuracyM: number | null;
  pointsReceived: number;
  lastError: string | null;
};

export const EMPTY_TRACKING_DIAGNOSTICS: TrackingDiagnostics = {
  lastLocationAt: null,
  lastSpeedKmh: null,
  lastAccuracyM: null,
  pointsReceived: 0,
  lastError: null,
};

type VehicleRow = {
  vehicle_id: string;
  user_id: string;
  name: string;
  vehicle_type: string;
  engine_capacity: number;
  fuel_type: string;
  emission_multiplier: number;
  is_active: number;
  updated_at: string;
};

type GeofenceRow = {
  location_id: string;
  area_name: string;
  polygon_json: string;
  updated_at: string;
};

type TripRow = {
  activity_id: string;
  user_id: string;
  vehicle_id: string;
  start_time: string;
  end_time: string;
  mileage_km: number;
  produced_emission_kg: number;
  start_lat: number;
  start_long: number;
  end_lat: number;
  end_long: number;
  emission_category: string;
  geofence_label: 'Unpad' | 'Pribadi';
  sync_status: 'pending' | 'synced';
};

type RoutePointRow = {
  id: number;
  user_id: string;
  session_started_at: number;
  activity_id: string | null;
  lat: number;
  lng: number;
  speed_mps: number | null;
  accuracy: number | null;
  timestamp: number;
};

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function withTx(
  db: SQLite.SQLiteDatabase,
  task: (tx: SQLite.SQLiteDatabase) => Promise<void>,
): Promise<void> {
  if (Platform.OS === 'web') {
    await db.withTransactionAsync(() => task(db));
    return;
  }
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync('PRAGMA busy_timeout = 5000;');
    await task(txn);
  });
}

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA busy_timeout = 5000;');
  await db.execAsync('PRAGMA journal_mode = WAL;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = row?.user_version ?? 0;
  if (currentVersion >= SCHEMA_VERSION) return;

  if (currentVersion < 1) {
    await withTx(db, async (tx) => {
      await tx.execAsync(`
CREATE TABLE IF NOT EXISTS trips (
  activity_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  mileage_km REAL NOT NULL,
  produced_emission_kg REAL NOT NULL,
  start_lat REAL NOT NULL,
  start_long REAL NOT NULL,
  end_lat REAL NOT NULL,
  end_long REAL NOT NULL,
  emission_category TEXT NOT NULL DEFAULT 'Scope_3',
  geofence_label TEXT NOT NULL,
  sync_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trips_user_start ON trips (user_id, start_time);
CREATE INDEX IF NOT EXISTS idx_trips_user_sync ON trips (user_id, sync_status);
CREATE TABLE IF NOT EXISTS active_session (
  user_id TEXT PRIMARY KEY NOT NULL,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tracking_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
PRAGMA user_version = 1;
`);
    });
  }

  if (currentVersion < 2) {
    await withTx(db, async (tx) => {
      await tx.execAsync(`
CREATE TABLE IF NOT EXISTS vehicles (
  vehicle_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  vehicle_type TEXT NOT NULL,
  engine_capacity INTEGER NOT NULL,
  fuel_type TEXT NOT NULL,
  emission_multiplier REAL NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vehicles_user ON vehicles (user_id);
CREATE TABLE IF NOT EXISTS geofences (
  location_id TEXT PRIMARY KEY NOT NULL,
  area_name TEXT NOT NULL,
  polygon_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
PRAGMA user_version = 2;
`);
    });
  }

  if (currentVersion < 3) {
    await withTx(db, async (tx) => {
      await tx.execAsync(`
CREATE TABLE IF NOT EXISTS route_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  session_started_at INTEGER NOT NULL,
  activity_id TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  speed_mps REAL,
  accuracy REAL,
  timestamp INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_route_points_unique ON route_points (user_id, session_started_at, timestamp);
CREATE INDEX IF NOT EXISTS idx_route_points_activity ON route_points (activity_id);
PRAGMA user_version = 3;
`);
    });
  }
}

/** Database dibuka sekali dan migrasi dijalankan tepat satu kali. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync(DB_NAME)
      .then(async (db) => {
        await migrate(db);
        return db;
      })
      .catch((error) => {
        databasePromise = null;
        throw error;
      });
  }
  return databasePromise;
}

function mapTrip(row: TripRow): StoredTrip {
  return {
    activityId: row.activity_id,
    userId: row.user_id,
    vehicleId: row.vehicle_id,
    startTime: row.start_time,
    endTime: row.end_time,
    mileageKm: row.mileage_km,
    producedEmissionKg: row.produced_emission_kg,
    startLat: row.start_lat,
    startLong: row.start_long,
    endLat: row.end_lat,
    endLong: row.end_long,
    emissionCategory: row.emission_category,
    geofenceLabel: row.geofence_label,
    syncStatus: row.sync_status,
  };
}

/** UUID v4 dihasilkan di klien agar idempoten saat sinkronisasi nanti. */
export async function saveTrip(trip: FinishedTrip): Promise<string> {
  const db = await getDb();
  const activityId = Crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await db.runAsync(
    `INSERT OR IGNORE INTO trips (
      activity_id, user_id, vehicle_id, start_time, end_time,
      mileage_km, produced_emission_kg, start_lat, start_long, end_lat, end_long,
      emission_category, geofence_label, sync_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [
      activityId,
      trip.userId,
      trip.vehicleId,
      new Date(trip.startedAt).toISOString(),
      new Date(trip.endedAt).toISOString(),
      trip.distanceKm,
      trip.emissionKg,
      trip.startLat,
      trip.startLng,
      trip.endLat,
      trip.endLng,
      trip.emissionCategory,
      trip.label,
      createdAt,
    ],
  );

  return activityId;
}

export async function getTrips(userId: string): Promise<StoredTrip[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TripRow>(
    'SELECT * FROM trips WHERE user_id = ? ORDER BY start_time DESC',
    userId,
  );
  return rows.map(mapTrip);
}

export async function getPendingTrips(userId: string): Promise<StoredTrip[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TripRow>(
    "SELECT * FROM trips WHERE user_id = ? AND sync_status = 'pending' ORDER BY start_time DESC",
    userId,
  );
  return rows.map(mapTrip);
}

/** Menandai perjalanan tersinkron dan membersihkan titik rute mentah yang sudah tidak dibutuhkan. */
export async function markSynced(activityIds: string[]): Promise<void> {
  if (activityIds.length === 0) return;
  const db = await getDb();
  const placeholders = activityIds.map(() => '?').join(', ');
  await withTx(db, async (tx) => {
    await tx.runAsync(
      `UPDATE trips SET sync_status = 'synced' WHERE activity_id IN (${placeholders})`,
      activityIds,
    );
    await tx.runAsync(
      `DELETE FROM route_points WHERE activity_id IN (${placeholders})`,
      activityIds,
    );
  });
}

function mapRoutePoint(row: RoutePointRow): StoredRoutePoint {
  return {
    id: row.id,
    userId: row.user_id,
    sessionStartedAt: row.session_started_at,
    activityId: row.activity_id,
    lat: row.lat,
    lng: row.lng,
    speedMps: row.speed_mps,
    accuracy: row.accuracy,
    timestamp: row.timestamp,
  };
}

/** Menyimpan rangkaian titik rute yang diterima secara berurutan ke SQLite. */
export async function saveRoutePoints(
  userId: string,
  sessionStartedAt: number,
  points: TrackPoint[],
): Promise<void> {
  if (points.length === 0) return;
  const db = await getDb();
  await withTx(db, async (tx) => {
    for (const point of points) {
      await tx.runAsync(
        `INSERT OR IGNORE INTO route_points (
          user_id, session_started_at, activity_id, lat, lng, speed_mps, accuracy, timestamp
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
        [
          userId,
          sessionStartedAt,
          point.lat,
          point.lng,
          point.speedMps,
          point.accuracy,
          point.timestamp,
        ],
      );
    }
  });
}

export async function attachRoutePointsToTrip(
  userId: string,
  sessionStartedAt: number,
  activityId: string,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE route_points
     SET activity_id = ?
     WHERE user_id = ? AND session_started_at = ? AND activity_id IS NULL`,
    [activityId, userId, sessionStartedAt],
  );
}

export async function deleteUnattachedRoutePoints(
  userId: string,
  sessionStartedAt?: number,
): Promise<void> {
  const db = await getDb();
  if (sessionStartedAt !== undefined) {
    await db.runAsync(
      'DELETE FROM route_points WHERE user_id = ? AND session_started_at = ? AND activity_id IS NULL',
      [userId, sessionStartedAt],
    );
    return;
  }
  await db.runAsync('DELETE FROM route_points WHERE user_id = ? AND activity_id IS NULL', userId);
}

export async function getRoutePointsForSession(
  userId: string,
  sessionStartedAt: number,
): Promise<StoredRoutePoint[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<RoutePointRow>(
    `SELECT * FROM route_points
     WHERE user_id = ? AND session_started_at = ? AND activity_id IS NULL
     ORDER BY timestamp ASC`,
    [userId, sessionStartedAt],
  );
  return rows.map(mapRoutePoint);
}

export async function getRoutePointsForTrip(activityId: string): Promise<StoredRoutePoint[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<RoutePointRow>(
    'SELECT * FROM route_points WHERE activity_id = ? ORDER BY timestamp ASC',
    activityId,
  );
  return rows.map(mapRoutePoint);
}

export async function getSessionRoutePointCount(
  userId: string,
  sessionStartedAt: number,
): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM route_points
     WHERE user_id = ? AND session_started_at = ? AND activity_id IS NULL`,
    [userId, sessionStartedAt],
  );
  return row?.count ?? 0;
}

export async function loadSession(userId: string): Promise<SessionState | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ state_json: string }>(
    'SELECT state_json FROM active_session WHERE user_id = ?',
    userId,
  );
  if (!row) return null;

  try {
    return JSON.parse(row.state_json) as SessionState;
  } catch {
    return null;
  }
}

export async function saveSession(state: SessionState): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO active_session (user_id, state_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       state_json = excluded.state_json,
       updated_at = excluded.updated_at`,
    [state.userId, JSON.stringify(state), new Date().toISOString()],
  );
}

export async function clearSession(userId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM active_session WHERE user_id = ?', userId);
}

async function getMeta(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM tracking_meta WHERE key = ?',
    key,
  );
  return row?.value ?? null;
}

async function setMeta(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO tracking_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

async function deleteMeta(key: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM tracking_meta WHERE key = ?', key);
}

export async function saveTrackingConfig(config: TrackingConfig): Promise<void> {
  await setMeta('tracking', JSON.stringify(config));
}

export async function loadTrackingConfig(): Promise<TrackingConfig | null> {
  const raw = await getMeta('tracking');
  if (!raw) return null;

  try {
    return JSON.parse(raw) as TrackingConfig;
  } catch {
    return null;
  }
}

export async function clearTrackingConfig(): Promise<void> {
  await deleteMeta('tracking');
}

function isFiniteOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

export async function loadLastTrackPoint(userId: string): Promise<TrackPoint | null> {
  const raw = await getMeta(`last_point:${userId}`);
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.lat !== 'number' ||
      !Number.isFinite(candidate.lat) ||
      typeof candidate.lng !== 'number' ||
      !Number.isFinite(candidate.lng) ||
      typeof candidate.timestamp !== 'number' ||
      !Number.isFinite(candidate.timestamp) ||
      !isFiniteOrNull(candidate.speedMps) ||
      !isFiniteOrNull(candidate.accuracy)
    ) {
      return null;
    }
    return {
      lat: candidate.lat,
      lng: candidate.lng,
      speedMps: candidate.speedMps,
      accuracy: candidate.accuracy,
      timestamp: candidate.timestamp,
    };
  } catch {
    return null;
  }
}

export async function saveLastTrackPoint(userId: string, point: TrackPoint): Promise<void> {
  await setMeta(`last_point:${userId}`, JSON.stringify(point));
}

export async function clearLastTrackPoint(userId: string): Promise<void> {
  await deleteMeta(`last_point:${userId}`);
}

export async function loadTrackingDiagnostics(userId: string): Promise<TrackingDiagnostics> {
  const raw = await getMeta(`diagnostics:${userId}`);
  if (!raw) return { ...EMPTY_TRACKING_DIAGNOSTICS };

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ...EMPTY_TRACKING_DIAGNOSTICS };
    }
    const candidate = parsed as Record<string, unknown>;
    return {
      lastLocationAt: isFiniteOrNull(candidate.lastLocationAt) ? candidate.lastLocationAt : null,
      lastSpeedKmh: isFiniteOrNull(candidate.lastSpeedKmh) ? candidate.lastSpeedKmh : null,
      lastAccuracyM: isFiniteOrNull(candidate.lastAccuracyM) ? candidate.lastAccuracyM : null,
      pointsReceived:
        typeof candidate.pointsReceived === 'number' &&
        Number.isFinite(candidate.pointsReceived) &&
        candidate.pointsReceived >= 0
          ? candidate.pointsReceived
          : 0,
      lastError: typeof candidate.lastError === 'string' ? candidate.lastError : null,
    };
  } catch {
    return { ...EMPTY_TRACKING_DIAGNOSTICS };
  }
}

export async function saveTrackingDiagnostics(
  userId: string,
  diagnostics: TrackingDiagnostics,
): Promise<void> {
  await setMeta(`diagnostics:${userId}`, JSON.stringify(diagnostics));
}

export async function isTrackingPaused(userId: string): Promise<boolean> {
  const raw = await getMeta(`paused:${userId}`);
  return raw === '1' || raw === 'true';
}

export async function setTrackingPaused(userId: string, paused: boolean): Promise<void> {
  await setMeta(`paused:${userId}`, paused ? '1' : '0');
}

function parseVehicleType(value: string): VehicleType {
  if (value === 'Car' || value === 'car') return 'Car';
  return 'Motorcycle';
}

function parseFuelType(value: string): FuelType {
  if (
    value === 'Gasoline_90' ||
    value === 'Gasoline_92' ||
    value === 'Diesel' ||
    value === 'Electric'
  ) {
    return value;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'electric' || normalized === 'listrik') return 'Electric';
  if (normalized === 'diesel' || normalized === 'solar') return 'Diesel';
  if (normalized.includes('92') || normalized.includes('pertamax')) return 'Gasoline_92';
  return 'Gasoline_90';
}

function mapVehicle(row: VehicleRow): Vehicle {
  return {
    id: row.vehicle_id,
    name: row.name,
    type: parseVehicleType(row.vehicle_type),
    engineCapacity: row.engine_capacity,
    fuelType: parseFuelType(row.fuel_type),
    emissionMultiplier: row.emission_multiplier,
    isActive: row.is_active === 1,
  };
}

export async function saveVehiclesCache(userId: string, vehicles: Vehicle[]): Promise<void> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();

  await withTx(db, async (tx) => {
    await tx.runAsync('DELETE FROM vehicles WHERE user_id = ?', userId);
    for (const vehicle of vehicles) {
      await tx.runAsync(
        `INSERT OR REPLACE INTO vehicles (
          vehicle_id, user_id, name, vehicle_type, engine_capacity,
          fuel_type, emission_multiplier, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          vehicle.id,
          userId,
          vehicle.name,
          vehicle.type,
          vehicle.engineCapacity,
          vehicle.fuelType,
          vehicle.emissionMultiplier,
          vehicle.isActive ? 1 : 0,
          updatedAt,
        ],
      );
    }
  });
}

export async function getCachedVehicles(userId: string): Promise<Vehicle[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<VehicleRow>(
    'SELECT * FROM vehicles WHERE user_id = ? ORDER BY is_active DESC, name ASC',
    userId,
  );
  return rows.map(mapVehicle);
}

export async function getActiveCachedVehicle(userId: string): Promise<Vehicle | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<VehicleRow>(
    'SELECT * FROM vehicles WHERE user_id = ? AND is_active = 1 LIMIT 1',
    userId,
  );
  return row ? mapVehicle(row) : null;
}

function parsePolygonJson(raw: string): GeoPoint[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;

    const vertices: GeoPoint[] = [];
    for (const item of parsed) {
      if (
        typeof item === 'object' &&
        item !== null &&
        'lat' in item &&
        'lng' in item &&
        typeof (item as { lat: unknown }).lat === 'number' &&
        typeof (item as { lng: unknown }).lng === 'number' &&
        Number.isFinite((item as { lat: number }).lat) &&
        Number.isFinite((item as { lng: number }).lng)
      ) {
        vertices.push({
          lat: (item as { lat: number }).lat,
          lng: (item as { lng: number }).lng,
        });
      }
    }

    return vertices.length >= 3 ? vertices : null;
  } catch {
    return null;
  }
}

export async function saveGeofencesCache(geofences: CachedGeofence[]): Promise<void> {
  const db = await getDb();
  const updatedAt = new Date().toISOString();

  await withTx(db, async (tx) => {
    await tx.runAsync('DELETE FROM geofences');
    for (const geofence of geofences) {
      await tx.runAsync(
        `INSERT OR REPLACE INTO geofences (location_id, area_name, polygon_json, updated_at)
         VALUES (?, ?, ?, ?)`,
        [
          geofence.locationId,
          geofence.areaName,
          JSON.stringify(geofence.vertices),
          updatedAt,
        ],
      );
    }
  });
}

export async function getCachedGeofences(): Promise<CachedGeofence[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<GeofenceRow>('SELECT * FROM geofences');
  const result: CachedGeofence[] = [];

  for (const row of rows) {
    const vertices = parsePolygonJson(row.polygon_json);
    if (!vertices) continue;
    result.push({
      locationId: row.location_id,
      areaName: row.area_name,
      vertices,
    });
  }

  return result;
}

export async function getPendingTripCount(userId: string): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM trips WHERE user_id = ? AND sync_status = 'pending'",
    userId,
  );
  return row?.count ?? 0;
}
