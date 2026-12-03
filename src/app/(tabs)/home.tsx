import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Location from 'expo-location';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TabScreen } from '@/components/tab-screen';
import { brand } from '@/constants/brand';
import {
  finalizeActiveSessionNow,
  isTrackingActive,
} from '@/features/tracking/background-task';
import {
  getTrips as getLocalTrips,
  loadSession,
  loadTrackingConfig,
  type StoredTrip,
} from '@/features/tracking/db';
import type { SessionState } from '@/features/tracking/session-engine';
import { formatDateLabel, formatDecimal, formatEmissionCategory } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import {
  computeOfflineMonthlySummary,
  fromStoredTrip,
  getMonthlySummary,
  getTrips,
  mergeMonthlySummaryWithPending,
  mergeTrips,
} from '@/services/data-service';
import { getVehiclesOfflineFirst } from '@/services/vehicle-service';
import { type MonthlySummary, type Trip } from '@/types/trip';
import type { Vehicle } from '@/types/vehicle';

function StatCard({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <Card variant="outlined" style={styles.stat}>
      <AppText size={13} color={brand.gray}>
        {label}
      </AppText>
      <AppText weight="bold" size={22} color={brand.primary}>
        {formatDecimal(value)}
        <AppText weight="semibold" size={16} color={brand.primary}>
          {' '}
          {unit}
        </AppText>
      </AppText>
    </Card>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [summary, setSummary] = useState<MonthlySummary | null>(null);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [permissionRevoked, setPermissionRevoked] = useState(false);
  const [trackingActive, setTrackingActive] = useState(false);
  const [activeSession, setActiveSession] = useState<SessionState | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);
  const hasLoadedOnce = useRef(false);

  const load = useCallback(
    async ({ showSpinner = true }: { showSpinner?: boolean } = {}) => {
      const currentRequest = ++requestId.current;
      if (showSpinner) setLoading(true);

      const userId = user?.id ?? null;

      const [
        summaryResult,
        serverTripsResult,
        localTripsResult,
        vehiclesResult,
        permissionResult,
        trackingResult,
        sessionResult,
      ] = await Promise.allSettled([
        getMonthlySummary(),
        getTrips(),
        userId ? getLocalTrips(userId) : Promise.resolve([] as StoredTrip[]),
        userId
          ? getVehiclesOfflineFirst(userId)
          : Promise.resolve({
              vehicles: [] as Vehicle[],
              fromCache: false,
              error: null as string | null,
            }),
        Promise.all([
          loadTrackingConfig(),
          Platform.OS === 'web'
            ? Promise.resolve(null)
            : Location.getBackgroundPermissionsAsync(),
        ]),
        isTrackingActive(),
        userId ? loadSession(userId) : Promise.resolve(null),
      ]);

      if (currentRequest !== requestId.current) return;

      const allLocal = localTripsResult.status === 'fulfilled' ? localTripsResult.value : [];
      const localTrips = allLocal.map(fromStoredTrip);
      const pendingTrips = allLocal.filter((trip) => trip.syncStatus === 'pending');
      const serverTrips = serverTripsResult.status === 'fulfilled' ? serverTripsResult.value : [];
      const mergedTrips = mergeTrips(localTrips, serverTrips);

      setTrips(mergedTrips);
      setPendingCount(pendingTrips.length);

      if (summaryResult.status === 'fulfilled') {
        const serverIds = new Set(serverTrips.map((trip) => trip.id));
        setSummary(
          mergeMonthlySummaryWithPending(
            summaryResult.value,
            pendingTrips.map(fromStoredTrip),
            serverIds,
          ),
        );
        setOfflineNotice(null);
      } else {
        setSummary(computeOfflineMonthlySummary(localTrips));
        setOfflineNotice('Offline: menampilkan ringkasan berdasarkan data lokal di perangkat.');
      }

      if (vehiclesResult.status === 'fulfilled') {
        const { vehicles: nextVehicles, fromCache, error: vehicleError } = vehiclesResult.value;
        setVehicles(nextVehicles);
        setVehiclesLoaded(Boolean(userId) && (!fromCache || !vehicleError || nextVehicles.length > 0));
      } else {
        setVehicles([]);
        setVehiclesLoaded(false);
      }

      if (permissionResult.status === 'fulfilled') {
        const [trackingConfig, bgPermission] = permissionResult.value;
        setPermissionRevoked(
          Boolean(
            userId &&
              trackingConfig?.userId === userId &&
              Platform.OS !== 'web' &&
              bgPermission?.status !== 'granted',
          ),
        );
      } else {
        setPermissionRevoked(false);
      }

      setTrackingActive(trackingResult.status === 'fulfilled' ? trackingResult.value : false);
      setActiveSession(sessionResult.status === 'fulfilled' ? sessionResult.value : null);

      hasLoadedOnce.current = true;
      setLoading(false);
      setRefreshing(false);
    },
    [user],
  );

  useFocusEffect(
    useCallback(() => {
      void load({ showSpinner: !hasLoadedOnce.current });
      return () => {
        requestId.current += 1;
      };
    }, [load]),
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void load({ showSpinner: false });
  }, [load]);

  const onFinalizeSession = async () => {
    if (!user || finalizing) return;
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
      await load({ showSpinner: false });
    }
  };

  const activeVehicle = vehicles.find((vehicle) => vehicle.isActive) ?? null;
  const hasNoVehicles = vehiclesLoaded && vehicles.length === 0;
  const recentTrips = trips.slice(0, 3);

  const changeText = (() => {
    if (!summary) return { text: '', color: brand.gray };
    if (summary.changePercent === 0) {
      return {
        text:
          summary.emissionKg === 0
            ? 'Belum ada data bulan sebelumnya'
            : 'Tidak ada perubahan dibanding bulan sebelumnya',
        color: brand.gray,
      };
    }
    const isHigher = summary.changePercent > 0;
    return {
      text: `${formatDecimal(Math.abs(summary.changePercent))}% ${
        isHigher ? 'lebih tinggi' : 'lebih rendah'
      } dari bulan sebelumnya`,
      color: isHigher ? brand.warning : brand.primary,
    };
  })();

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
      {loading ? (
        <View style={styles.state}>
          <ActivityIndicator color={brand.primary} />
          <AppText size={13} color={brand.gray}>
            Memuat ringkasan emisi...
          </AppText>
        </View>
      ) : summary ? (
        <>
          {offlineNotice ? (
            <AppText size={12} color={brand.warning}>
              {offlineNotice}
            </AppText>
          ) : null}

          {hasNoVehicles ? (
            <Card variant="tinted" style={styles.bannerCard}>
              <AppText size={13} color={brand.primaryDark}>
                Lengkapi profil kendaraan terlebih dahulu agar pelacakan perjalanan otomatis dan
                perhitungan emisi karbon dapat berjalan.
              </AppText>
              <Button
                label="Tambah Kendaraan"
                height={38}
                onPress={() => router.navigate('/vehicle')}
              />
            </Card>
          ) : null}

          {permissionRevoked ? (
            <Card variant="outlined" style={[styles.bannerCard, styles.warningCard]}>
              <AppText size={13} color={brand.warning}>
                Izin lokasi latar belakang tidak aktif. Aktifkan kembali agar perjalananmu tetap
                tercatat otomatis.
              </AppText>
              <Button
                label="Atur Izin"
                variant="outline"
                height={36}
                onPress={() => router.push('/settings/permissions')}
              />
            </Card>
          ) : null}

          {activeVehicle && !permissionRevoked && !trackingActive && Platform.OS !== 'web' ? (
            <Card variant="outlined" style={[styles.bannerCard, styles.warningCard]}>
              <AppText size={13} color={brand.warning}>
                Pelacakan perjalanan latar belakang belum aktif. Aktifkan di Izin Aplikasi agar
                perjalananmu tercatat otomatis.
              </AppText>
              <Button
                label="Atur Izin"
                variant="outline"
                height={36}
                onPress={() => router.push('/settings/permissions')}
              />
            </Card>
          ) : null}

          {activeSession ? (
            <Card variant="tinted" style={styles.bannerCard}>
              <AppText weight="semibold" size={14} color={brand.primaryDark}>
                Perjalanan Sedang Dicatat
              </AppText>
              <View style={styles.sessionDetails}>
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
              </View>
              <Button
                label="Selesaikan Sekarang"
                height={38}
                loading={finalizing}
                onPress={() => void onFinalizeSession()}
              />
            </Card>
          ) : null}

          {pendingCount > 0 ? (
            <Card variant="plain" style={styles.pendingCard}>
              <AppText size={12} color={brand.grayDark} style={styles.pendingText}>
                {pendingCount} perjalanan belum disinkronkan ke server.
              </AppText>
              <Button
                label="Sinkronkan"
                variant="soft"
                height={32}
                fontSize={12}
                onPress={() => router.navigate('/trip')}
              />
            </Card>
          ) : null}

          <Card variant="tinted" style={styles.summary}>
            <AppText weight="semibold" size={14} color={brand.primary}>
              Emisi Karbon Bulan Ini
            </AppText>
            <AppText weight="bold" size={36} color={brand.primary}>
              {formatDecimal(summary.emissionKg)}
              <AppText weight="semibold" size={18} color={brand.primary}>
                {' '}
                kg CO2e
              </AppText>
            </AppText>
            <AppText weight="medium" size={12} color={changeText.color}>
              {changeText.text}
            </AppText>
          </Card>

          <View style={styles.row}>
            <StatCard label="Commuting" value={summary.commutingKg} unit="kg CO2e" />
            <StatCard label="Pribadi" value={summary.personalKg} unit="kg CO2e" />
          </View>
          <View style={styles.row}>
            <StatCard label="Total Jarak Tempuh" value={summary.totalDistanceKm} unit="km" />
            <Pressable
              accessibilityRole="button"
              style={styles.statPressable}
              onPress={() => router.navigate('/vehicle')}>
              <Card variant="outlined" style={styles.stat}>
                <AppText size={13} color={brand.gray}>
                  Kendaraan Dipilih
                </AppText>
                <View style={styles.vehicle}>
                  <MaterialCommunityIcons
                    name={activeVehicle?.type === 'Car' ? 'car' : 'motorbike'}
                    size={26}
                    color={brand.primary}
                  />
                  <AppText
                    weight="bold"
                    size={16}
                    color={brand.primary}
                    numberOfLines={1}
                    style={styles.vehicleName}>
                    {activeVehicle?.name ?? 'Belum dipilih'}
                  </AppText>
                </View>
              </Card>
            </Pressable>
          </View>

          <Card variant="outlined" style={styles.recent}>
            <AppText weight="semibold" size={14} color={brand.primary}>
              Aktivitas Perjalanan Terakhir
            </AppText>
            {recentTrips.length === 0 ? (
              <AppText size={13} color={brand.gray} style={styles.emptyRecent}>
                Belum ada perjalanan tercatat.
              </AppText>
            ) : (
              <View>
                {recentTrips.map((trip, index) => (
                  <View key={trip.id} style={[styles.recentRow, index > 0 && styles.recentDivider]}>
                    <AppText size={13} color={brand.gray}>
                      {formatDateLabel(trip.startTime)}
                    </AppText>
                    <AppText weight="bold" size={13} color={brand.primary}>
                      {formatDecimal(trip.emissionKg)} kg CO2e
                    </AppText>
                  </View>
                ))}
              </View>
            )}
            <Button label="Lihat Semua" height={40} onPress={() => router.navigate('/trip')} />
          </Card>
        </>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  state: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  bannerCard: { padding: 12, gap: 10 },
  warningCard: { borderColor: brand.warning },
  sessionDetails: { gap: 4 },
  pendingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  pendingText: { flex: 1 },
  summary: { alignItems: 'center', gap: 8, paddingVertical: 20, paddingHorizontal: 16 },
  row: { flexDirection: 'row', gap: 12 },
  statPressable: { flex: 1 },
  stat: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 16,
    paddingHorizontal: 8,
    minHeight: 92,
  },
  vehicle: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  vehicleName: { flexShrink: 1 },
  recent: { padding: 12, gap: 8 },
  emptyRecent: { paddingVertical: 12, textAlign: 'center' },
  recentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 8,
  },
  recentDivider: { borderTopWidth: 1, borderTopColor: brand.border },
});
