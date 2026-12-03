import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Location from 'expo-location';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { BackHeader } from '@/components/back-header';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { brand } from '@/constants/brand';
import {
  finalizeActiveSessionNow,
  getTrackingDiagnostics,
  isTrackingActive,
  pauseTracking,
  startTracking,
} from '@/features/tracking/background-task';
import {
  EMPTY_TRACKING_DIAGNOSTICS,
  getActiveCachedVehicle,
  isTrackingPaused,
  loadSession,
  type TrackingDiagnostics,
} from '@/features/tracking/db';
import type { SessionState } from '@/features/tracking/session-engine';
import { formatDecimal, formatEmissionCategory } from '@/lib/format';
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

function formatDiagnosticTime(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return 'Belum ada titik GPS masuk';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Belum ada titik GPS masuk';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export default function PermissionsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [foregroundGranted, setForegroundGranted] = useState(false);
  const [backgroundGranted, setBackgroundGranted] = useState(false);
  const [trackingActive, setTrackingActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [activeVehicle, setActiveVehicle] = useState<Vehicle | null>(null);
  const [geofenceNames, setGeofenceNames] = useState<string[]>([]);
  const [diagnostics, setDiagnostics] = useState<TrackingDiagnostics>(EMPTY_TRACKING_DIAGNOSTICS);
  const [activeSession, setActiveSession] = useState<SessionState | null>(null);
  const [busy, setBusy] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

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
    const [
      vehicleResult,
      geofenceResult,
      trackingResult,
      permResult,
      sessionResult,
      diagnosticsResult,
      pausedResult,
    ] = await Promise.allSettled([
      user ? getActiveCachedVehicle(user.id) : Promise.resolve(null),
      getActiveGeofenceNames(),
      isTrackingActive(),
      Platform.OS === 'web'
        ? Promise.resolve(null)
        : Promise.all([
            Location.getForegroundPermissionsAsync(),
            Location.getBackgroundPermissionsAsync(),
          ]),
      user ? loadSession(user.id) : Promise.resolve(null),
      user
        ? getTrackingDiagnostics(user.id)
        : Promise.resolve({ ...EMPTY_TRACKING_DIAGNOSTICS }),
      user ? isTrackingPaused(user.id) : Promise.resolve(false),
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
    if (sessionResult.status === 'fulfilled') {
      setActiveSession(sessionResult.value);
    }
    if (diagnosticsResult.status === 'fulfilled') {
      setDiagnostics(diagnosticsResult.value);
    }
    if (pausedResult.status === 'fulfilled') {
      setPaused(pausedResult.value);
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
        await pauseTracking(user.id);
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

  const onFinalizeSession = async () => {
    if (!user || finalizing || busy) return;
    setFinalizing(true);
    try {
      const { finished, discardedShort } = await finalizeActiveSessionNow(user.id);
      if (finished) {
        Alert.alert(
          'Perjalanan tersimpan',
          `Jarak ${formatDecimal(finished.distanceKm)} km • Emisi ${formatDecimal(
            finished.emissionKg,
          )} kg CO2e • Kategori ${formatEmissionCategory(finished.emissionCategory)} • Label ${finished.label}`,
        );
      } else if (discardedShort) {
        Alert.alert(
          'Sesi terlalu pendek',
          'Sesi dengan jarak di bawah 0,1 km tidak disimpan ke riwayat perjalanan.',
        );
      }
    } catch (error) {
      Alert.alert(
        'Gagal menyelesaikan sesi',
        error instanceof Error ? error.message : 'Terjadi kesalahan. Coba lagi.',
      );
    } finally {
      setFinalizing(false);
      await refresh();
    }
  };

  const trackingStatus =
    trackingActive && backgroundGranted
      ? { label: 'Aktif merekam', color: brand.primary }
      : paused
        ? { label: 'Dijeda manual', color: brand.grayDark }
        : { label: 'Belum aktif', color: brand.warning };

  return (
    <View style={styles.container}>
      <BackHeader title="Izin Aplikasi" />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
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
          <AppText weight="semibold" size={13} color={trackingStatus.color}>
            Status pelacakan: {trackingStatus.label}
          </AppText>
          <AppText size={13} color={activeVehicle ? brand.text : brand.warning}>
            Kendaraan aktif: {activeVehicle ? activeVehicle.name : 'Belum ada (wajib diisi)'}
          </AppText>
          <AppText size={13} color={brand.grayDark}>
            Area geofence: {geofenceNames.length > 0 ? geofenceNames.join(', ') : '-'}
          </AppText>
          <AppText size={13} color={brand.grayDark}>
            Lokasi GPS terakhir: {formatDiagnosticTime(diagnostics.lastLocationAt)}
          </AppText>
          {diagnostics.pointsReceived > 0 ? (
            <AppText size={12} color={brand.grayDark}>
              Titik diterima: {diagnostics.pointsReceived} • Kecepatan:{' '}
              {diagnostics.lastSpeedKmh !== null
                ? `${formatDecimal(diagnostics.lastSpeedKmh)} km/jam`
                : '-'}{' '}
              • Akurasi:{' '}
              {diagnostics.lastAccuracyM !== null
                ? `${formatDecimal(diagnostics.lastAccuracyM)} m`
                : '-'}
            </AppText>
          ) : null}
          {diagnostics.lastError ? (
            <AppText size={12} color={brand.danger}>
              Catatan terakhir: {diagnostics.lastError}
            </AppText>
          ) : null}
          <Button
            label="Segarkan Status"
            variant="outline"
            height={36}
            fontSize={13}
            style={styles.cardButton}
            onPress={() => void refresh()}
          />
        </Card>

        {activeSession ? (
          <Card variant="tinted" style={styles.statusCard}>
            <AppText weight="semibold" size={14} color={brand.primaryDark}>
              Perjalanan Sedang Dicatat
            </AppText>
            <AppText size={13} color={brand.text}>
              Jarak sementara: {formatDecimal(activeSession.distanceKm)} km
            </AppText>
            <AppText size={13} color={brand.text}>
              Estimasi emisi:{' '}
              {formatDecimal(activeSession.distanceKm * activeSession.emissionFactor)} kg CO2e
            </AppText>
            <AppText size={13} color={brand.text}>
              Kategori emisi: Scope 3
            </AppText>
            <AppText size={13} color={brand.text}>
              Label sementara: {activeSession.insideCampus ? 'Unpad' : 'Pribadi'}
            </AppText>
            <AppText size={12} color={brand.grayDark}>
              Otomatis tersimpan ke riwayat setelah 2 jam berhenti.
            </AppText>
            <Button
              label="Selesaikan Sesi Sekarang"
              height={38}
              fontSize={13}
              loading={finalizing}
              style={styles.cardButton}
              onPress={() => void onFinalizeSession()}
            />
          </Card>
        ) : null}

        <AppText size={12} color={brand.gray} style={styles.tipText}>
          Tips: pastikan GPS/Lokasi perangkat aktif, lakukan pengujian di luar ruangan agar sinyal
          GPS cepat terkunci, dan nonaktifkan pembatasan baterai untuk Langkah Hijau.
        </AppText>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: brand.cream },
  scroll: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 60, paddingHorizontal: 16 },
  divider: { borderTopWidth: 1, borderTopColor: brand.border },
  label: { flex: 1 },
  statusCard: { padding: 14, gap: 6 },
  cardButton: { marginTop: 4 },
  tipText: { lineHeight: 18 },
});
