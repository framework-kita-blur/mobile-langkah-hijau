/**
 * DATA PLACEHOLDER: kendaraan.
 * Akan diganti saat endpoint kendaraan dipakai pada fase berikutnya.
 */

export type VehicleType = 'motorcycle' | 'car';

export type Vehicle = {
  id: string;
  name: string;
  type: VehicleType;
  cc: number;
  fuel: string;
  isActive: boolean;
};

export const mockVehicles: Vehicle[] = [
  { id: 'v1', name: 'Kendaraan 1', type: 'motorcycle', cc: 200, fuel: 'Bensin', isActive: true },
];
