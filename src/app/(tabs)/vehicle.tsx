import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TabScreen } from '@/components/tab-screen';
import { VehicleFormModal } from '@/components/vehicle-form-modal';
import { brand } from '@/constants/brand';
import { ApiError } from '@/lib/api';
import { formatDecimal } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import {
  createVehicle,
  deleteVehicle,
  getVehiclesOfflineFirst,
  setActiveVehicle,
  updateVehicle,
} from '@/services/vehicle-service';
import {
  FUEL_TYPE_LABELS,
  VEHICLE_TYPE_LABELS,
  type Vehicle,
  type VehicleInput,
} from '@/types/vehicle';

function errorMessage(reason: unknown, fallback: string): string {
  if (reason instanceof ApiError) return reason.message;
  if (reason instanceof Error && reason.message) return reason.message;
  return fallback;
}

export default function VehicleScreen() {
  const { user } = useAuth();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [savingModal, setSavingModal] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(
    async ({ showSpinner = true }: { showSpinner?: boolean } = {}) => {
      if (!user) {
        setVehicles([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const currentRequest = ++requestId.current;
      if (showSpinner) setLoading(true);
      setError(null);

      try {
        const result = await getVehiclesOfflineFirst(user.id);
        if (currentRequest !== requestId.current) return;

        setVehicles(result.vehicles);
        if (!result.fromCache) {
          setOfflineNotice(null);
          setError(null);
        } else if (result.vehicles.length > 0) {
          setOfflineNotice('Offline: menampilkan daftar kendaraan tersimpan di perangkat.');
          setError(null);
        } else {
          setOfflineNotice(null);
          setError(result.error ?? 'Gagal memuat daftar kendaraan.');
        }
      } catch (reason) {
        if (currentRequest !== requestId.current) return;
        setOfflineNotice(null);
        setError(errorMessage(reason, 'Gagal memuat daftar kendaraan.'));
      } finally {
        if (currentRequest === requestId.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestId.current += 1;
      };
    }, [load]),
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void load({ showSpinner: false });
  }, [load]);

  const handleSelectActive = async (vehicle: Vehicle) => {
    if (!user || vehicle.isActive || mutatingId !== null) return;
    setMutatingId(vehicle.id);
    try {
      await setActiveVehicle(user.id, vehicle.id);
      await load({ showSpinner: false });
    } catch (reason) {
      Alert.alert(
        'Gagal mengaktifkan kendaraan',
        errorMessage(reason, 'Tidak dapat mengganti kendaraan aktif. Coba lagi.'),
      );
    } finally {
      setMutatingId(null);
    }
  };

  const openCreateModal = () => {
    if (mutatingId !== null) return;
    setEditingVehicle(null);
    setModalVisible(true);
  };

  const openEditModal = (vehicle: Vehicle) => {
    if (mutatingId !== null) return;
    setEditingVehicle(vehicle);
    setModalVisible(true);
  };

  const handleSubmitModal = async (input: VehicleInput) => {
    if (!user) return;
    setSavingModal(true);
    try {
      if (editingVehicle) {
        await updateVehicle(user.id, editingVehicle.id, input);
      } else {
        await createVehicle(user.id, input);
      }
      setModalVisible(false);
      setEditingVehicle(null);
      await load({ showSpinner: false });
    } catch (reason) {
      Alert.alert(
        editingVehicle ? 'Gagal memperbarui kendaraan' : 'Gagal menambahkan kendaraan',
        errorMessage(reason, 'Terjadi kesalahan saat menyimpan kendaraan. Coba lagi.'),
      );
    } finally {
      setSavingModal(false);
    }
  };

  const confirmDelete = (vehicle: Vehicle) => {
    if (!user || mutatingId !== null) return;
    Alert.alert(
      'Hapus kendaraan',
      `Hapus ${vehicle.name}? Menghapus kendaraan juga akan menghapus riwayat perjalanan yang terhubung di server.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setMutatingId(vehicle.id);
              try {
                await deleteVehicle(user.id, vehicle.id);
                await load({ showSpinner: false });
              } catch (reason) {
                Alert.alert(
                  'Gagal menghapus kendaraan',
                  errorMessage(reason, 'Tidak dapat menghapus kendaraan. Coba lagi.'),
                );
              } finally {
                setMutatingId(null);
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <TabScreen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          colors={[brand.primary]}
          tintColor={brand.primary}
        />
      }>
      {offlineNotice ? (
        <AppText size={12} color={brand.warning}>
          {offlineNotice}
        </AppText>
      ) : null}

      {loading ? (
        <View style={styles.state}>
          <ActivityIndicator color={brand.primary} />
          <AppText size={13} color={brand.gray}>
            Memuat daftar kendaraan...
          </AppText>
        </View>
      ) : error ? (
        <Card variant="outlined" style={styles.stateCard}>
          <AppText size={13} color={brand.danger} style={styles.center}>
            {error}
          </AppText>
          <Button label="Coba lagi" height={40} fontSize={14} onPress={() => void load()} />
        </Card>
      ) : (
        <>
          {vehicles.length === 0 ? (
            <Card variant="outlined" style={styles.stateCard}>
              <AppText size={13} color={brand.grayDark} style={styles.center}>
                Belum ada kendaraan terdaftar. Tambahkan minimal satu kendaraan aktif agar pelacakan
                otomatis dan perhitungan emisi dapat berjalan.
              </AppText>
            </Card>
          ) : (
            vehicles.map((vehicle) => {
              const isMutating = mutatingId === vehicle.id;
              const disabled = mutatingId !== null;
              return (
                <Pressable
                  key={vehicle.id}
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={() => void handleSelectActive(vehicle)}>
                  <Card variant={vehicle.isActive ? 'tinted' : 'outlined'} style={styles.vehicle}>
                    <MaterialCommunityIcons
                      name={vehicle.type === 'Car' ? 'car' : 'motorbike'}
                      size={40}
                      color={brand.black}
                      style={styles.icon}
                    />
                    <View style={styles.info}>
                      <View style={styles.headerRow}>
                        <AppText
                          weight="semibold"
                          size={15}
                          color={brand.text}
                          style={styles.vehicleName}>
                          {vehicle.name}
                        </AppText>
                        {vehicle.isActive ? (
                          <View style={styles.activeBadge}>
                            <AppText weight="semibold" size={11} color={brand.white}>
                              Aktif
                            </AppText>
                          </View>
                        ) : (
                          <AppText weight="medium" size={11} color={brand.gray}>
                            {isMutating ? 'Memilih...' : 'Pilih'}
                          </AppText>
                        )}
                      </View>
                      <AppText size={12} color={brand.gray}>
                        Jenis: {VEHICLE_TYPE_LABELS[vehicle.type]}
                      </AppText>
                      <AppText size={12} color={brand.gray}>
                        Kapasitas: {vehicle.engineCapacity} CC
                      </AppText>
                      <AppText size={12} color={brand.gray}>
                        Bahan Bakar: {FUEL_TYPE_LABELS[vehicle.fuelType]}
                      </AppText>
                      <AppText size={12} color={brand.gray}>
                        Faktor Emisi: {formatDecimal(vehicle.emissionMultiplier, 4)} kg CO2e/km
                      </AppText>
                      <View style={styles.actions}>
                        <Button
                          label="Edit"
                          variant="outline"
                          height={36}
                          disabled={disabled}
                          onPress={() => openEditModal(vehicle)}
                          style={styles.action}
                        />
                        <Button
                          label="Hapus"
                          variant="danger"
                          height={36}
                          disabled={disabled}
                          onPress={() => confirmDelete(vehicle)}
                          style={styles.action}
                        />
                      </View>
                    </View>
                  </Card>
                </Pressable>
              );
            })
          )}

          <Pressable
            accessibilityRole="button"
            disabled={mutatingId !== null || !user}
            onPress={openCreateModal}
            style={({ pressed }) => [
              styles.add,
              pressed && styles.addPressed,
              mutatingId !== null && styles.addDisabled,
            ]}>
            <Ionicons name="add-circle-outline" size={34} color={brand.gray} />
            <AppText size={12} color={brand.grayDark}>
              Tambah Data Kendaraan
            </AppText>
          </Pressable>
        </>
      )}

      <VehicleFormModal
        visible={modalVisible}
        initialVehicle={editingVehicle}
        saving={savingModal}
        onClose={() => {
          if (savingModal) return;
          setModalVisible(false);
          setEditingVehicle(null);
        }}
        onSubmit={handleSubmitModal}
      />
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  state: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  stateCard: { padding: 16, gap: 12 },
  center: { textAlign: 'center' },
  vehicle: { flexDirection: 'row', gap: 16, padding: 16 },
  icon: { marginTop: 4 },
  info: { flex: 1, gap: 2 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  vehicleName: { flex: 1 },
  activeBadge: {
    backgroundColor: brand.primary,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 },
  action: { paddingHorizontal: 16 },
  add: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 90,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: brand.primary,
    borderRadius: 12,
    backgroundColor: brand.white,
  },
  addPressed: { opacity: 0.85 },
  addDisabled: { opacity: 0.6 },
});
