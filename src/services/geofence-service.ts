import {
  DEFAULT_CAMPUS_GEOFENCE,
  DEFAULT_CAMPUS_POLYGONS,
  type CachedGeofence,
} from '@/features/tracking/campus-geofence';
import { getCachedGeofences, saveGeofencesCache } from '@/features/tracking/db';
import type { GeoPoint } from '@/features/tracking/geo';
import { apiRequest } from '@/lib/api';

type BackendGeofence = {
  location_id?: unknown;
  area_name?: unknown;
  polygon_vertices?: unknown;
};

type GeofenceResponse = {
  success: boolean;
  data: BackendGeofence[];
};

function parseVertices(raw: unknown): GeoPoint[] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;

  const vertices: GeoPoint[] = [];
  for (const point of raw) {
    if (typeof point !== 'object' || point === null) return null;
    const { lat, lng } = point as { lat?: unknown; lng?: unknown };
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return null;
    }
    vertices.push({ lat, lng });
  }

  return vertices;
}

export async function fetchGeofences(): Promise<CachedGeofence[]> {
  const response = await apiRequest<GeofenceResponse>('/api/geofence', { auth: true });
  if (!response || !Array.isArray(response.data)) return [];

  const valid: CachedGeofence[] = [];
  for (const item of response.data) {
    if (typeof item !== 'object' || item === null) continue;
    const locationId = typeof item.location_id === 'string' ? item.location_id.trim() : '';
    const areaName = typeof item.area_name === 'string' ? item.area_name.trim() : '';
    const vertices = parseVertices(item.polygon_vertices);

    if (!locationId || !areaName || !vertices) continue;
    valid.push({ locationId, areaName, vertices });
  }

  if (valid.length > 0) {
    await saveGeofencesCache(valid);
  }

  return valid;
}

export async function getActiveGeofencePolygons(): Promise<GeoPoint[][]> {
  const cached = await getCachedGeofences();
  if (cached.length > 0) {
    return cached.map((geofence) => geofence.vertices);
  }
  return DEFAULT_CAMPUS_POLYGONS;
}

export async function getActiveGeofenceNames(): Promise<string[]> {
  const cached = await getCachedGeofences();
  if (cached.length > 0) {
    return cached.map((geofence) => geofence.areaName);
  }
  return [DEFAULT_CAMPUS_GEOFENCE.areaName];
}
