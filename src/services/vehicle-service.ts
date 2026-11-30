import {
  ensureTrackingRunning,
  syncTrackingConfigWithActiveVehicle,
} from '@/features/tracking/background-task';
import { getCachedVehicles, saveVehiclesCache } from '@/features/tracking/db';
import { calculateEmissionMultiplier } from '@/features/tracking/emission';
import { apiRequest } from '@/lib/api';
import { getStoredUser } from '@/lib/token-storage';
import type { FuelType, Vehicle, VehicleInput, VehicleType } from '@/types/vehicle';

type BackendVehicle = {
  vehicle_id: string;
  name: string | null;
  is_active: boolean;
  vehicle_type: VehicleType;
  engine_capacity: number;
  fuel_type: FuelType;
  emission_multiplier: string | number;
};

type VehiclesListResponse = {
  success: boolean;
  data: BackendVehicle[];
};

type VehicleMutationResponse = {
  success: boolean;
  message: string;
  data: BackendVehicle;
};

function mapBackendVehicle(row: BackendVehicle): Vehicle {
  const parsedMultiplier = Number(row.emission_multiplier);
  const emissionMultiplier =
    Number.isFinite(parsedMultiplier) && parsedMultiplier > 0
      ? parsedMultiplier
      : calculateEmissionMultiplier({
          type: row.vehicle_type,
          engineCapacity: row.engine_capacity,
          fuelType: row.fuel_type,
        });

  return {
    id: row.vehicle_id,
    name: row.name?.trim() || (row.vehicle_type === 'Car' ? 'Mobil' : 'Sepeda Motor'),
    type: row.vehicle_type,
    engineCapacity: row.engine_capacity,
    fuelType: row.fuel_type,
    emissionMultiplier,
    isActive: Boolean(row.is_active),
  };
}

async function persistVehiclesAndSyncTracking(userId: string, vehicles: Vehicle[]): Promise<void> {
  await saveVehiclesCache(userId, vehicles);
  if ((await getStoredUser())?.id !== userId) return;
  const active = vehicles.find((vehicle) => vehicle.isActive) ?? null;
  await syncTrackingConfigWithActiveVehicle(userId, active);
  if (active !== null) {
    await ensureTrackingRunning(userId).catch(() => false);
  }
}

export async function fetchVehicles(userId: string): Promise<Vehicle[]> {
  const response = await apiRequest<VehiclesListResponse>('/api/vehicles', { auth: true });
  const mapped = Array.isArray(response?.data) ? response.data.map(mapBackendVehicle) : [];
  await persistVehiclesAndSyncTracking(userId, mapped);
  return mapped;
}

export async function getVehiclesOfflineFirst(
  userId: string,
): Promise<{ vehicles: Vehicle[]; fromCache: boolean; error: string | null }> {
  try {
    const vehicles = await fetchVehicles(userId);
    return { vehicles, fromCache: false, error: null };
  } catch (error) {
    const cached = await getCachedVehicles(userId);
    const message = error instanceof Error ? error.message : 'Gagal memuat daftar kendaraan.';
    return { vehicles: cached, fromCache: true, error: message };
  }
}

export async function createVehicle(userId: string, input: VehicleInput): Promise<Vehicle> {
  const emissionMultiplier = calculateEmissionMultiplier({
    type: input.type,
    engineCapacity: input.engineCapacity,
    fuelType: input.fuelType,
  });

  const response = await apiRequest<VehicleMutationResponse>('/api/vehicles', {
    method: 'POST',
    auth: true,
    body: {
      name: input.name.trim(),
      vehicle_type: input.type,
      engine_capacity: input.engineCapacity,
      fuel_type: input.fuelType,
      emission_multiplier: emissionMultiplier,
      ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
    },
  });

  const created = mapBackendVehicle(response.data);

  try {
    await fetchVehicles(userId);
  } catch {
    const existing = await getCachedVehicles(userId);
    const nextList = created.isActive
      ? [...existing.map((vehicle) => ({ ...vehicle, isActive: false })), created]
      : [...existing, created];
    await persistVehiclesAndSyncTracking(userId, nextList);
  }

  return created;
}

export async function updateVehicle(
  userId: string,
  vehicleId: string,
  input: Partial<VehicleInput> & { isActive?: boolean },
): Promise<Vehicle> {
  const body: Record<string, unknown> = {};

  if (input.name !== undefined) body.name = input.name.trim();
  if (input.type !== undefined) body.vehicle_type = input.type;
  if (input.engineCapacity !== undefined) body.engine_capacity = input.engineCapacity;
  if (input.fuelType !== undefined) body.fuel_type = input.fuelType;
  if (input.isActive !== undefined) body.is_active = input.isActive;

  const needsMultiplier =
    input.type !== undefined || input.engineCapacity !== undefined || input.fuelType !== undefined;

  if (needsMultiplier) {
    let type = input.type;
    let engineCapacity = input.engineCapacity;
    let fuelType = input.fuelType;

    if (type === undefined || engineCapacity === undefined || fuelType === undefined) {
      const cached = await getCachedVehicles(userId);
      const existing = cached.find((vehicle) => vehicle.id === vehicleId);
      if (existing) {
        type = type ?? existing.type;
        engineCapacity = engineCapacity ?? existing.engineCapacity;
        fuelType = fuelType ?? existing.fuelType;
      }
    }

    if (type !== undefined && engineCapacity !== undefined && fuelType !== undefined) {
      body.emission_multiplier = calculateEmissionMultiplier({
        type,
        engineCapacity,
        fuelType,
      });
    }
  }

  const response = await apiRequest<VehicleMutationResponse>(`/api/vehicles/${vehicleId}`, {
    method: 'PUT',
    auth: true,
    body,
  });

  const updated = mapBackendVehicle(response.data);

  try {
    await fetchVehicles(userId);
  } catch {
    const existing = await getCachedVehicles(userId);
    const nextList = existing.map((vehicle) => {
      if (vehicle.id === vehicleId) return updated;
      return updated.isActive ? { ...vehicle, isActive: false } : vehicle;
    });
    await persistVehiclesAndSyncTracking(userId, nextList);
  }

  return updated;
}

export async function setActiveVehicle(userId: string, vehicleId: string): Promise<Vehicle> {
  return updateVehicle(userId, vehicleId, { isActive: true });
}

export async function deleteVehicle(userId: string, vehicleId: string): Promise<void> {
  await apiRequest<{ success: boolean; message: string }>(`/api/vehicles/${vehicleId}`, {
    method: 'DELETE',
    auth: true,
  });

  try {
    await fetchVehicles(userId);
  } catch {
    const existing = await getCachedVehicles(userId);
    const nextList = existing.filter((vehicle) => vehicle.id !== vehicleId);
    await persistVehiclesAndSyncTracking(userId, nextList);
  }
}
