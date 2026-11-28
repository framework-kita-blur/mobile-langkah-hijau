export type VehicleType = 'Motorcycle' | 'Car';

export type FuelType = 'Gasoline_90' | 'Gasoline_92' | 'Diesel' | 'Electric';

export type Vehicle = {
  id: string;
  name: string;
  type: VehicleType;
  engineCapacity: number;
  fuelType: FuelType;
  emissionMultiplier: number;
  isActive: boolean;
};

export type VehicleInput = {
  name: string;
  type: VehicleType;
  engineCapacity: number;
  fuelType: FuelType;
  isActive?: boolean;
};

export const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  Motorcycle: 'Sepeda Motor',
  Car: 'Mobil',
};

export const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  Gasoline_90: 'Bensin Oktan 90 (Pertalite)',
  Gasoline_92: 'Bensin Oktan 92 (Pertamax)',
  Diesel: 'Diesel (Solar)',
  Electric: 'Listrik',
};

export const VEHICLE_TYPE_OPTIONS: { value: VehicleType; label: string }[] = [
  { value: 'Motorcycle', label: VEHICLE_TYPE_LABELS.Motorcycle },
  { value: 'Car', label: VEHICLE_TYPE_LABELS.Car },
];

export const FUEL_TYPE_OPTIONS: { value: FuelType; label: string }[] = [
  { value: 'Gasoline_90', label: FUEL_TYPE_LABELS.Gasoline_90 },
  { value: 'Gasoline_92', label: FUEL_TYPE_LABELS.Gasoline_92 },
  { value: 'Diesel', label: FUEL_TYPE_LABELS.Diesel },
  { value: 'Electric', label: FUEL_TYPE_LABELS.Electric },
];

export const UNPAD_FACULTIES: readonly string[] = [
  'Fakultas Hukum',
  'Fakultas Ekonomi dan Bisnis',
  'Fakultas Kedokteran',
  'Fakultas Matematika dan Ilmu Pengetahuan Alam',
  'Fakultas Pertanian',
  'Fakultas Kedokteran Gigi',
  'Fakultas Ilmu Budaya',
  'Fakultas Ilmu Sosial dan Ilmu Politik',
  'Fakultas Ilmu Komunikasi',
  'Fakultas Keperawatan',
  'Fakultas Perikanan dan Ilmu Kelautan',
  'Fakultas Peternakan',
  'Fakultas Teknologi Industri Pertanian',
  'Fakultas Farmasi',
  'Fakultas Teknik Geologi',
  'Fakultas Psikologi',
];
