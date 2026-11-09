import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

import type { FinishedTrip, SessionState } from './session-engine';

const DB_NAME = 'langkahhijau.db';
const SCHEMA_VERSION = 1;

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

export type TrackingConfig = {
  userId: string;
  vehicleId: string;
  vehicleType: 'motorcycle' | 'car';
  emissionFactor: number;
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

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if ((row?.user_version ?? 0) >= SCHEMA_VERSION) return;

  await db.execAsync(`
PRAGMA journal_mode = WAL;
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
PRAGMA user_version = ${SCHEMA_VERSION};
`);
}

/** Database dibuka sekali dan migrasi dijalankan tepat satu kali. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync(DB_NAME).then(async (db) => {
      await migrate(db);
      return db;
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
    `INSERT INTO trips (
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

/** Hanya mengubah status; pengiriman ke server belum dikerjakan. */
export async function markSynced(activityIds: string[]): Promise<void> {
  if (activityIds.length === 0) return;
  const db = await getDb();
  const placeholders = activityIds.map(() => '?').join(', ');
  await db.runAsync(
    `UPDATE trips SET sync_status = 'synced' WHERE activity_id IN (${placeholders})`,
    activityIds,
  );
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

export async function saveTrackingConfig(config: TrackingConfig): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO tracking_meta (key, value) VALUES ('tracking', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    JSON.stringify(config),
  );
}

export async function loadTrackingConfig(): Promise<TrackingConfig | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM tracking_meta WHERE key = 'tracking'",
  );
  if (!row) return null;

  try {
    return JSON.parse(row.value) as TrackingConfig;
  } catch {
    return null;
  }
}

export async function clearTrackingConfig(): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM tracking_meta WHERE key = 'tracking'");
}
