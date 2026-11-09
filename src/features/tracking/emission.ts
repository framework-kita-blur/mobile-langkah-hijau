import type { Vehicle } from '@/data/mock';

/** Faktor emisi kg CO2e/km sesuai proposal (UI GreenMetric). */
export const EMISSION_FACTORS = {
  motorcycle: 0.1,
  car: 0.2,
} as const;

/**
 * Satu-satunya sumber faktor emisi.
 * TODO: kapasitas mesin (cc) dan jenis bahan bakar belum punya tabel
 * koefisien di proposal, jadi belum dipakai untuk membedakan nilai.
 */
export function emissionFactor(vehicle: Pick<Vehicle, 'type' | 'fuel'>): number {
  // Proposal tidak mengatur kendaraan listrik. Diasumsikan tanpa emisi langsung.
  if (vehicle.fuel.trim().toLowerCase() === 'electric') return 0;
  return EMISSION_FACTORS[vehicle.type];
}
