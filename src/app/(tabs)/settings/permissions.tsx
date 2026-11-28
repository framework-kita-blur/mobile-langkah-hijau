import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { BackHeader } from '@/components/back-header';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { brand } from '@/constants/brand';
import {
  buildSessionConfig,
  isTrackingActive,
  startTracking,
  stopTracking,
} from '@/features/tracking/background-task';
import { getActiveCachedVehicle } from '@/features/tracking/db';
import { simulateTrip } from '@/features/tracking/dev-simulation';
import { formatDecimal } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { getActiveGeofenceNames } from '@/services/geofence-service';
import type { Vehicle } from '@/types/vehicle';

type Permission = {
  key: 'push' | 'gps' | 'background';
  label: string;
  icon: ReturnType<typeof renderIcon>;
};

function renderIcon(key: Permission['key']) {
  switch (key) {
    case 'push':
      return <Ionicons name="notifications-outline" size={20} color={brand.primary} />;
    case 'gps':
      return <Ionicons name="location-outline" size={20} color={brand.primary} />;
    case 'background':
      return <MaterialCommunityIcons name="map-marker-path" size={20} color={brand.primary} />;
  }
}

const permissions: Permission[] = [
  { key: 'push', label: 'Notifikasi Push', icon: renderIcon('push') },
  { key: 'gps', label: 'GPS', icon: renderIcon('gps') },
  { key: 'background', label: 'Perekaman Latar Belakang', icon: renderIcon('background') },
];

function alertOpenSettings(title: string, message: string) {
  Alert.alert(title, message, [
    { text: 'Batal', style: 'cancel' },
    { text: 'Buka Pengaturan', onPress: () => void Linking.openSettings() },
  ]);
}

export default function PermissionsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [foregroundGranted, setForegroundGranted] = useState(false);
  const [backgroundGranted, setBackgroundGranted] = useState(false);
  const [trackingActive, setTrackingActive] = useState(false);
  const [activeVehicle, setActiveVehicle] = useState<Vehicle | null>(null);
  const [geofenceNames, setGeofenceNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const alertVehicleRequired = useCallback(() => {
    Alert.alert(
      'Kendaraan belum diatur',
      'Tambahkan dan aktifkan minimal satu kendaraan terlebih dahulu sebelum mengaktifkan perekaman latar belakang.',
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Buka Kendaraan', onPress: () => router.navigate('/vehicle') },
      ],
    );
  }, [router]);

  const refresh = useCallback(async () => {
    const [vehicleResult, geofenceResult, trackingResult, permResult] = await Promise.allSettled([
      user ? getActiveCachedVehicle(user.id) : Promise.resolve(null),
      getActiveGeofenceNames(),
      isTrackingActive(),
      Platform.OS === 'web'
        ? Promise.resolve(null)
        : Promise.all([
            Location.getForegroundPermissionsAsync(),
            Location.getBackgroundPermissionsAsync(),
          ]),
    ]);

    if (vehicleResult.status === 'fulfilled') {
      setActiveVehicle(vehicleResult.value);
    }
    if (geofenceResult.status === 'fulfilled') {
      setGeofenceNames(geofenceResult.value);
    }
    if (trackingResult.status === 'fulfilled') {
      setTrackingActive(trackingResult.value);
    }
    if (permResult.status === 'fulfilled' && permResult.value) {
      const [foreground, background] = permResult.value;
      setForegroundGranted(foreground.status === 'granted');
      setBackgroundGranted(background.status === 'granted');
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const onToggleGps = async (value: boolean) => {
    if (busy) return;

    if (!value) {
      alertOpenSettings(
        'Matikan lewat pengaturan',
        'Izin lokasi tidak bisa dicabut dari aplikasi. Buka pengaturan Android untuk mengubahnya.',
      );
      return;
    }

    setBusy(true);
    try {
      const response = await Location.requestForegroundPermissionsAsync();
      setForegroundGranted(response.status === 'granted');
      if (response.status !== 'granted' && !response.canAskAgain) {
        alertOpenSettings(
          'Izin lokasi ditolak',
          'Aktifkan izin lokasi untuk Langkah Hijau lewat pengaturan Android.',
        );
      }
    } catch {
      Alert.alert('Gagal meminta izin', 'Terjadi kesalahan saat meminta izin lokasi.');
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const onToggleBackground = async (value: boolean) => {
    if (busy || !user) return;

    if (!value) {
      setBusy(true);
      try {
        await stopTracking();
      } finally {
        await refresh();
        setBusy(false);
      }
      return;
    }

    if (!activeVehicle) {
      alertVehicleRequired();
      return;
    }

    if (!foregroundGranted) {
      Alert.alert(
        'Aktifkan GPS dulu',
        'Izin lokasi dasar harus diberikan sebelum merekam di latar belakang.',
      );
      return;
    }

    setBusy(true);
    try {
      const response = await Location.requestBackgroundPermissionsAsync();
      setBackgroundGranted(response.status === 'granted');

      if (response.status !== 'granted') {
        if (!response.canAskAgain) {
          alertOpenSettings(
            'Izin latar belakang ditolak',
            'Pilih "Izinkan sepanjang waktu" untuk Langkah Hijau di pengaturan Android.',
          );
        }
        return;
      }

      await startTracking(user.id);
    } catch (error) {
      Alert.alert(
        'Gagal memulai perekaman',
        error instanceof Error ? error.message : 'Terjadi kesalahan. Coba lagi.',
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const onSimulate = async () => {
    if (busy || !user) return;

    if (!activeVehicle) {
      alertVehicleRequired();
      return;
    }

    setBusy(true);
    try {
      const config = await buildSessionConfig(user.id);
      const finished = await simulateTrip(user.id, config);
      if (!finished) {
        Alert.alert('Simulasi gagal', 'Tidak ada perjalanan yang memenuhi jarak minimum.');
        return;
      }

      Alert.alert(
        'Simulasi selesai',
        `Satu perjalanan tersimpan: ${formatDecimal(finished.distanceKm)} km, ` +
          `${formatDecimal(finished.emissionKg)} kg CO2, label ${finished.label}.`,
      );
    } catch (error) {
      Alert.alert(
        'Simulasi gagal',
        error instanceof Error ? error.message : 'Terjadi kesalahan saat menyimpan perjalanan.',
      );
    } finally {
      setBusy(false);
    }
  };

  const valueFor = (key: Permission['key']) => {
    if (key === 'gps') return foregroundGranted;
    if (key === 'background') return trackingActive && backgroundGranted;
    return false;
  };

  const onChangeFor = (key: Permission['key']) => {
    if (key === 'gps') return onToggleGps;
    if (key === 'background') return onToggleBackground;
    return () =>
      Alert.alert(
        'Notifikasi Push',
        'Fitur notifikasi belum tersedia. Izin ini belum diminta oleh aplikasi.',
      );
  };

  return (
    <View style={styles.container}>
      <BackHeader title="Izin Aplikasi" />
      <View style={styles.content}>
        <Card>
          {permissions.map((item, index) => (
            <View key={item.key} style={[styles.row, index > 0 && styles.divider]}>
              {item.icon}
              <AppText weight="medium" size={14} color={brand.black} style={styles.label}>
                {item.label}
              </AppText>
              <Switch
                value={valueFor(item.key)}
                disabled={busy}
                onValueChange={onChangeFor(item.key)}
                trackColor={{ false: brand.switchOff, true: brand.lime }}
                thumbColor={brand.white}
              />
            </View>
          ))}
        </Card>

        <Card style={styles.statusCard}>
          <AppText size={13} color={activeVehicle ? brand.text : brand.warning}>
            Kendaraan aktif: {activeVehicle ? activeVehicle.name : 'Belum ada (wajib diisi)'}
          </AppText>
          <AppText size={13} color={brand.grayDark}>
            Area geofence: {geofenceNames.length > 0 ? geofenceNames.join(', ') : '-'}
          </AppText>
        </Card>

        {__DEV__ ? (
          <Card style={styles.dev}>
            <AppText weight="semibold" size={14} color={brand.primaryDark}>
              Pengembangan
            </AppText>
            <AppText size={12} color={brand.gray}>
              Simulasi memakai mesin sesi yang sama dengan pelacak asli. Data akan muncul di tab
              Trip.
            </AppText>
            <Button
              label="Simulasikan perjalanan"
              height={40}
              fontSize={14}
              loading={busy}
              onPress={onSimulate}
            />
          </Card>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: brand.cream },
  content: { padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 60, paddingHorizontal: 16 },
  divider: { borderTopWidth: 1, borderTopColor: brand.border },
  label: { flex: 1 },
  statusCard: { padding: 14, gap: 6 },
  dev: { padding: 16, gap: 8 },
});
