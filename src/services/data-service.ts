/**
 * SERVICE: data perjalanan dan ringkasan emisi dari backend serta helper offline-first.
 */
import type { StoredTrip } from '@/features/tracking/db';
import { apiRequest } from '@/lib/api';
import type { MonthlySummary, Trip } from '@/types/trip';

type Activity = {
  activity_id: string;
  start_time: string;
  end_time: string;
  mileage: string | number;
  produced_emission: string | number;
  emission_category?: string;
  geofence_label: 'Unpad' | 'Pribadi';
};

type Summary = {
  total_emission_current_month_kg: string | number;
  emission_change_vs_last_month_percent: string | number;
  total_mileage_km: string | number;
  breakdown_by_geofence?: { Unpad?: string | number; Pribadi?: string | number };
  total_activities_count: string | number;
};

type ActivitiesResponse = { success: boolean; data: Activity[] };
type SummaryResponse = { success: boolean; summary: Summary };

function asNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function durationMinutes(startTime: string, endTime: string): number {
  const durationMs = Date.parse(endTime) - Date.parse(startTime);
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return Math.round(durationMs / 60_000);
}

export function fromStoredTrip(stored: StoredTrip): Trip {
  return {
    id: stored.activityId,
    startTime: stored.startTime,
    endTime: stored.endTime,
    distanceKm: stored.mileageKm,
    durationMin: durationMinutes(stored.startTime, stored.endTime),
    emissionKg: stored.producedEmissionKg,
    emissionCategory: stored.emissionCategory || 'Scope_3',
    label: stored.geofenceLabel,
  };
}

export function mergeTrips(local: Trip[], server: Trip[]): Trip[] {
  const byId = new Map<string, Trip>();
  for (const trip of server) {
    byId.set(trip.id, trip);
  }
  for (const trip of local) {
    if (!byId.has(trip.id)) {
      byId.set(trip.id, trip);
    }
  }
  return [...byId.values()].sort(
    (a, b) => Date.parse(b.startTime) - Date.parse(a.startTime),
  );
}

export function computeOfflineMonthlySummary(
  trips: Trip[],
  now = new Date(),
): MonthlySummary {
  const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();

  let currentEmission = 0;
  let commutingKg = 0;
  let personalKg = 0;
  let totalDistanceKm = 0;
  let activityCount = 0;
  let lastEmission = 0;

  for (const trip of trips) {
    const startMs = Date.parse(trip.startTime);
    if (!Number.isFinite(startMs)) continue;

    if (startMs >= startOfCurrentMonth) {
      currentEmission += trip.emissionKg;
      if (trip.label === 'Unpad') {
        commutingKg += trip.emissionKg;
      } else {
        personalKg += trip.emissionKg;
      }
      totalDistanceKm += trip.distanceKm;
      activityCount += 1;
    } else if (startMs >= startOfLastMonth) {
      lastEmission += trip.emissionKg;
    }
  }

  const changePercent =
    lastEmission > 0
      ? Number((((currentEmission - lastEmission) / lastEmission) * 100).toFixed(2))
      : 0;

  return {
    emissionKg: currentEmission,
    changePercent,
    commutingKg,
    personalKg,
    totalDistanceKm,
    activityCount,
  };
}

export function mergeMonthlySummaryWithPending(
  serverSummary: MonthlySummary,
  pendingTrips: Trip[],
  serverTripIds: ReadonlySet<string>,
  now = new Date(),
): MonthlySummary {
  const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  let extraEmission = 0;
  let extraCommuting = 0;
  let extraPersonal = 0;
  let extraDistance = 0;
  let extraCount = 0;

  for (const trip of pendingTrips) {
    if (serverTripIds.has(trip.id)) continue;
    const startMs = Date.parse(trip.startTime);
    if (!Number.isFinite(startMs) || startMs < startOfCurrentMonth) continue;

    extraEmission += trip.emissionKg;
    if (trip.label === 'Unpad') {
      extraCommuting += trip.emissionKg;
    } else {
      extraPersonal += trip.emissionKg;
    }
    extraDistance += trip.distanceKm;
    extraCount += 1;
  }

  if (extraCount === 0) return serverSummary;

  return {
    emissionKg: serverSummary.emissionKg + extraEmission,
    changePercent: serverSummary.changePercent,
    commutingKg: serverSummary.commutingKg + extraCommuting,
    personalKg: serverSummary.personalKg + extraPersonal,
    totalDistanceKm: serverSummary.totalDistanceKm + extraDistance,
    activityCount: serverSummary.activityCount + extraCount,
  };
}

export async function getTrips(): Promise<Trip[]> {
  const response = await apiRequest<ActivitiesResponse>('/api/activity', { auth: true });

  return (response.data ?? [])
    .map((activity) => ({
      id: activity.activity_id,
      startTime: activity.start_time,
      endTime: activity.end_time,
      distanceKm: asNumber(activity.mileage),
      durationMin: durationMinutes(activity.start_time, activity.end_time),
      emissionKg: asNumber(activity.produced_emission),
      emissionCategory: activity.emission_category || 'Scope_3',
      label: activity.geofence_label,
    }))
    .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
}

export async function getMonthlySummary(): Promise<MonthlySummary> {
  const response = await apiRequest<SummaryResponse>('/api/activity/summary', { auth: true });
  const summary = response.summary;

  return {
    emissionKg: asNumber(summary.total_emission_current_month_kg),
    changePercent: asNumber(summary.emission_change_vs_last_month_percent),
    commutingKg: asNumber(summary.breakdown_by_geofence?.Unpad),
    personalKg: asNumber(summary.breakdown_by_geofence?.Pribadi),
    totalDistanceKm: asNumber(summary.total_mileage_km),
    activityCount: asNumber(summary.total_activities_count),
  };
}
