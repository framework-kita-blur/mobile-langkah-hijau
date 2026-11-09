import type { GeoPoint } from './geo';

/**
 * TODO: PLACEHOLDER. Ganti dengan data dari GET /api/geofence (format
 * polygon_vertices belum didokumentasikan backend) atau koordinat resmi.
 *
 * Poligon kasar di sekitar kampus Unpad Jatinangor (pusat ~-6.9275, 107.7710).
 * Bentuk ini TIDAK akurat dan hanya untuk pengembangan offline.
 */
export const CAMPUS_POLYGON: GeoPoint[] = [
  { lat: -6.9365, lng: 107.7625 },
  { lat: -6.9205, lng: 107.7605 },
  { lat: -6.9145, lng: 107.771 },
  { lat: -6.9195, lng: 107.7825 },
  { lat: -6.9325, lng: 107.784 },
  { lat: -6.939, lng: 107.7735 },
];
