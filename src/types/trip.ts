export type Trip = {
  id: string;
  startTime: string;
  endTime: string;
  distanceKm: number;
  durationMin: number;
  emissionKg: number;
  emissionCategory: string;
  label: 'Unpad' | 'Pribadi';
};

export type MonthlySummary = {
  emissionKg: number;
  changePercent: number;
  /** Emisi geofence Unpad. */
  commutingKg: number;
  /** Emisi geofence Pribadi. */
  personalKg: number;
  totalDistanceKm: number;
  activityCount: number;
};
