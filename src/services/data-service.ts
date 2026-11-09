/**
 * SERVICE: data perjalanan dan ringkasan emisi dari backend.
 * Kendaraan dan sinkronisasi masih memakai placeholder sampai fase berikutnya.
 */
import { apiRequest } from '@/lib/api';
import { mockVehicles, type Vehicle } from '@/data/mock';
import type { MonthlySummary, Trip } from '@/types/trip';

type Activity = {
  activity_id: string;
  start_time: string;
  end_time: string;
  mileage: string | number;
  produced_emission: string | number;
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
  const durationMs = new Date(endTime).getTime() - new Date(startTime).getTime();
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return Math.round(durationMs / 60_000);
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
      label: activity.geofence_label,
    }))
    .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());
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

/** TODO: ganti dengan data kendaraan dari backend pada fase berikutnya. */
export function getVehicles(): Vehicle[] {
  return mockVehicles;
}

/** TODO: sinkronisasi data pending ke backend belum dikerjakan. */
export async function syncTrips(): Promise<{ synced: number }> {
  await new Promise<void>((resolve) => setTimeout(resolve, 800));
  return { synced: 0 };
}
