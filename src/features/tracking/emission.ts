import type { FuelType, VehicleType } from '@/types/vehicle';

/** Faktor emisi dasar kg CO2e/km sesuai proposal (UI GreenMetric). */
export const EMISSION_FACTORS = {
  Motorcycle: 0.1,
  Car: 0.2,
  motorcycle: 0.1,
  car: 0.2,
} as const;

const ELECTRIC_FACTORS: Record<VehicleType, number> = {
  Motorcycle: 0.025,
  Car: 0.06,
};

const FUEL_FACTORS: Record<Exclude<FuelType, 'Electric'>, number> = {
  Gasoline_90: 1.0,
  Gasoline_92: 0.95,
  Diesel: 1.1,
};

const CC_TIERS: Record<VehicleType, readonly { maxCc: number; factor: number }[]> = {
  Motorcycle: [
    { maxCc: 125, factor: 0.9 },
    { maxCc: 155, factor: 1.0 },
    { maxCc: 250, factor: 1.2 },
    { maxCc: Number.POSITIVE_INFINITY, factor: 1.5 },
  ],
  Car: [
    { maxCc: 1200, factor: 0.85 },
    { maxCc: 1600, factor: 1.0 },
    { maxCc: 2000, factor: 1.2 },
    { maxCc: Number.POSITIVE_INFINITY, factor: 1.45 },
  ],
};

function resolveCcFactor(type: VehicleType, engineCapacity: number): number {
  const cc = Number.isFinite(engineCapacity) ? engineCapacity : 0;
  const tiers = CC_TIERS[type];
  return tiers.find((tier) => cc <= tier.maxCc)?.factor ?? tiers[tiers.length - 1].factor;
}

/**
 * Menghitung pengali emisi (kg CO2e/km) deterministik berdasarkan jenis kendaraan,
 * kapasitas mesin (cc), dan jenis bahan bakar (FR-011). Selalu bernilai positif (> 0).
 */
export function calculateEmissionMultiplier(input: {
  type: VehicleType;
  engineCapacity: number;
  fuelType: FuelType;
}): number {
  if (input.fuelType === 'Electric') {
    return ELECTRIC_FACTORS[input.type];
  }

  const base = EMISSION_FACTORS[input.type];
  const ccFactor = resolveCcFactor(input.type, input.engineCapacity);
  const fuelFactor = FUEL_FACTORS[input.fuelType];

  return Number((base * ccFactor * fuelFactor).toFixed(4));
}

export type EmissionVehicleInput =
  | {
      type: VehicleType;
      engineCapacity: number;
      fuelType: FuelType;
      emissionMultiplier?: number;
    }
  | {
      type: 'motorcycle' | 'car';
      fuel: string;
      cc?: number;
    };

function mapLegacyFuel(fuel: string): FuelType {
  const normalized = fuel.trim().toLowerCase();
  if (normalized === 'electric' || normalized === 'listrik') return 'Electric';
  if (normalized === 'diesel' || normalized === 'solar') return 'Diesel';
  if (normalized.includes('92') || normalized.includes('pertamax')) return 'Gasoline_92';
  return 'Gasoline_90';
}

/** Satu-satunya sumber faktor emisi untuk pelacakan perjalanan (domain maupun mock lama). */
export function emissionFactor(vehicle: EmissionVehicleInput): number {
  if ('fuelType' in vehicle) {
    if (
      typeof vehicle.emissionMultiplier === 'number' &&
      Number.isFinite(vehicle.emissionMultiplier) &&
      vehicle.emissionMultiplier > 0
    ) {
      return vehicle.emissionMultiplier;
    }
    return calculateEmissionMultiplier(vehicle);
  }

  const type: VehicleType = vehicle.type === 'car' ? 'Car' : 'Motorcycle';
  const engineCapacity =
    typeof vehicle.cc === 'number' && Number.isFinite(vehicle.cc) && vehicle.cc > 0
      ? vehicle.cc
      : type === 'Car'
        ? 1500
        : 150;

  return calculateEmissionMultiplier({
    type,
    engineCapacity,
    fuelType: mapLegacyFuel(vehicle.fuel),
  });
}
