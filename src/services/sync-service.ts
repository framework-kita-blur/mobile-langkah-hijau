import {
  getPendingTripCount,
  getPendingTrips,
  markSynced,
  type StoredTrip,
} from '@/features/tracking/db';
import { apiRequest } from '@/lib/api';
import { getStoredUser, getToken } from '@/lib/token-storage';

export type SyncResult = {
  synced: number;
  skippedInvalid: number;
  remaining: number;
};

type SyncBatchResponse = {
  success: boolean;
  message: string;
  synced_activity_ids: string[];
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BATCH_SIZE = 100;

const inFlightByUser = new Map<string, Promise<SyncResult>>();
const rerunRequested = new Set<string>();

function isValidLat(lat: number): boolean {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

function isValidLng(lng: number): boolean {
  return Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function isValidTrip(trip: StoredTrip): boolean {
  if (!UUID_REGEX.test(trip.activityId) || !UUID_REGEX.test(trip.vehicleId)) {
    return false;
  }

  const startMs = Date.parse(trip.startTime);
  const endMs = Date.parse(trip.endTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return false;
  }

  if (
    !Number.isFinite(trip.mileageKm) ||
    trip.mileageKm < 0 ||
    !Number.isFinite(trip.producedEmissionKg) ||
    trip.producedEmissionKg < 0
  ) {
    return false;
  }

  if (
    !isValidLat(trip.startLat) ||
    !isValidLng(trip.startLong) ||
    !isValidLat(trip.endLat) ||
    !isValidLng(trip.endLong)
  ) {
    return false;
  }

  return trip.geofenceLabel === 'Unpad' || trip.geofenceLabel === 'Pribadi';
}

async function runSync(userId: string): Promise<SyncResult> {
  const [storedUser, token] = await Promise.all([getStoredUser(), getToken()]);
  if (!token || storedUser?.id !== userId) {
    return { synced: 0, skippedInvalid: 0, remaining: await getPendingTripCount(userId) };
  }

  const pending = await getPendingTrips(userId);
  const valid = pending.filter(isValidTrip);
  const skippedInvalid = pending.length - valid.length;

  let synced = 0;

  for (let offset = 0; offset < valid.length; offset += MAX_BATCH_SIZE) {
    const [currentUser, currentToken] = await Promise.all([getStoredUser(), getToken()]);
    if (currentUser?.id !== userId || currentToken !== token) {
      break;
    }

    const batch = valid.slice(offset, offset + MAX_BATCH_SIZE);
    const batchIds = new Set(batch.map((trip) => trip.activityId));

    const response = await apiRequest<SyncBatchResponse>('/api/activity/sync', {
      method: 'POST',
      auth: true,
      tokenOverride: token,
      skipUnauthorizedHandler: true,
      body: {
        activities: batch.map((trip) => ({
          activity_id: trip.activityId,
          vehicle_id: trip.vehicleId,
          start_time: trip.startTime,
          end_time: trip.endTime,
          mileage: trip.mileageKm,
          produced_emission: trip.producedEmissionKg,
          start_lat: trip.startLat,
          start_long: trip.startLong,
          end_lat: trip.endLat,
          end_long: trip.endLong,
          emission_category: 'Scope_3' as const,
          geofence_label: trip.geofenceLabel,
        })),
      },
    });

    const confirmedIds = Array.isArray(response?.synced_activity_ids)
      ? Array.from(
          new Set(
            response.synced_activity_ids.filter(
              (id): id is string => typeof id === 'string' && batchIds.has(id),
            ),
          ),
        )
      : [];

    if (confirmedIds.length > 0) {
      await markSynced(confirmedIds);
      synced += confirmedIds.length;
    }
  }

  const remaining = await getPendingTripCount(userId);
  return { synced, skippedInvalid, remaining };
}

export function syncPendingTrips(userId: string): Promise<SyncResult> {
  const existing = inFlightByUser.get(userId);
  if (existing) {
    rerunRequested.add(userId);
    return existing;
  }

  let promise!: Promise<SyncResult>;
  promise = (async () => {
    try {
      let result = await runSync(userId);
      while (rerunRequested.delete(userId)) {
        const storedUser = await getStoredUser();
        if (storedUser?.id !== userId) break;
        result = await runSync(userId);
      }
      return result;
    } finally {
      rerunRequested.delete(userId);
      if (inFlightByUser.get(userId) === promise) {
        inFlightByUser.delete(userId);
      }
    }
  })();

  inFlightByUser.set(userId, promise);
  return promise;
}

export async function autoSyncPendingTrips(userId: string): Promise<SyncResult | null> {
  try {
    return await syncPendingTrips(userId);
  } catch {
    return null;
  }
}
