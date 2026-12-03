import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TabScreen } from '@/components/tab-screen';
import { brand } from '@/constants/brand';
import { finalizeActiveSessionNow } from '@/features/tracking/background-task';
import { getTrips as getLocalTrips, loadSession, type StoredTrip } from '@/features/tracking/db';
import type { SessionState } from '@/features/tracking/session-engine';
import { ApiError } from '@/lib/api';
import { formatDateLabel, formatDecimal, formatEmissionCategory, localDateKey } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { fromStoredTrip, getTrips, mergeTrips } from '@/services/data-service';
import { syncPendingTrips } from '@/services/sync-service';
import { type Trip } from '@/types/trip';

type TripGroup = {
  key: string;
  dateLabel: string;
  trips: Trip[];
};

function groupByDate(trips: Trip[]): TripGroup[] {
  const groups = new Map<string, TripGroup>();
  for (const trip of trips) {
    const key = localDateKey(trip.startTime);
    const group = groups.get(key);
    if (group) {
      group.trips.push(trip);
    } else {
      groups.set(key, {
        key,
        dateLabel: formatDateLabel(trip.startTime),
        trips: [trip],
      });
    }
  }
  return [...groups.values()];
}

function errorMessage(reason: unknown, fallback: string): string {
  if (reason instanceof ApiError) return reason.message;
  if (reason instanceof Error && reason.message) return reason.message;
  return fallback;
}

export default function TripScreen() {
  const { user } = useAuth();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [activeSession, setActiveSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const requestId = useRef(0);
  const hasLoadedOnce = useRef(false);

  const load = useCallback(
    async ({ showSpinner = true }: { showSpinner?: boolean } = {}) => {
      const currentRequest = ++requestId.current;
      if (showSpinner) setLoading(true);
      setError(null);
      setNotice(null);

      const [localResult, serverResult, sessionResult] = await Promise.allSettled([
        user ? getLocalTrips(user.id) : Promise.resolve([] as StoredTrip[]),
        getTrips(),
        user ? loadSession(user.id) : Promise.resolve(null),
      ]);

      if (currentRequest !== requestId.current) return;

      setActiveSession(sessionResult.status === 'fulfilled' ? sessionResult.value : null);

      const localRows = localResult.status === 'fulfilled' ? localResult.value : [];
      const nextPendingIds = new Set(
        localRows.filter((row) => row.syncStatus === 'pending').map((row) => row.activityId),
      );
      const local = localRows.map(fromStoredTrip);
      const server = serverResult.status === 'fulfilled' ? serverResult.value : [];
      const merged = mergeTrips(local, server);

      setTrips(merged);
      setPendingIds(nextPendingIds);

      const localError =
        localResult.status === 'rejected'
          ? errorMessage(localResult.reason, 'Perjalanan lokal tidak dapat dibaca.')
          : null;
      const serverError =
        serverResult.status === 'rejected'
          ? errorMessage(serverResult.reason, 'Gagal memuat riwayat dari server.')
          : null;

      if (merged.length === 0 && (serverError || localError)) {
        setError(serverError ?? localError);
      } else if (merged.length > 0 && (serverError || localError)) {
        setNotice(
          serverError
            ? 'Offline: hanya perjalanan tersimpan di perangkat yang ditampilkan.'
            : 'Sebagian perjalanan lokal tidak dapat dibaca.',
        );
      }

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

  const groups = useMemo(() => groupByDate(trips), [trips]);
  const pendingCount = pendingIds.size;

  const onSync = async () => {
    if (!user || syncing) return;

    setSyncing(true);
    try {
      const result = await syncPendingTrips(user.id);
      if (result.synced > 0) {
        Alert.alert(
          'Sinkronisasi berhasil',
          `${result.synced} perjalanan berhasil dikirim ke server.${
            result.skippedInvalid > 0
              ? ` (${result.skippedInvalid} data lama tidak valid dilewati.)`
              : ''
          }`,
        );
      } else if (result.skippedInvalid > 0) {
        Alert.alert(
          'Sinkronisasi selesai',
          `Tidak ada perjalanan valid baru untuk dikirim (${result.skippedInvalid} data lama tidak valid dilewati).`,
        );
      } else {
        Alert.alert('Sudah tersinkron', 'Semua perjalananmu sudah tersinkron dengan server.');
      }
    } catch (reason) {
      Alert.alert(
        'Sinkronisasi gagal',
        errorMessage(reason, 'Tidak dapat mengirim data perjalanan. Periksa koneksi internetmu.'),
      );
    } finally {
      setSyncing(false);
      await load({ showSpinner: false });
    }
  };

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
    } catch (reason) {
      Alert.alert(
        'Gagal menyelesaikan sesi',
        errorMessage(reason, 'Terjadi kesalahan saat menyelesaikan sesi perjalanan.'),
      );
    } finally {
      setFinalizing(false);
      await load({ showSpinner: false });
    }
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
      <Button
        label={
          pendingCount > 0 ? `Sinkronkan Data (${pendingCount} tertunda)` : 'Sinkronkan Data'
        }
        height={40}
        fontSize={15}
        loading={syncing}
        onPress={onSync}
      />

      {notice ? (
        <AppText size={12} color={brand.warning}>
          {notice}
        </AppText>
      ) : null}

      {activeSession ? (
        <Card variant="tinted" style={styles.activeSessionCard}>
          <AppText weight="semibold" size={14} color={brand.primaryDark}>
            Perjalanan Sedang Dicatat
          </AppText>
          <View style={styles.activeSessionDetails}>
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
            fontSize={13}
            loading={finalizing}
            onPress={() => void onFinalizeSession()}
          />
        </Card>
      ) : null}

      {loading ? (
        <View style={styles.state}>
          <ActivityIndicator color={brand.primary} />
          <AppText size={13} color={brand.gray}>
            Memuat riwayat perjalanan...
          </AppText>
        </View>
      ) : error ? (
        <Card variant="outlined" style={styles.stateCard}>
          <AppText size={13} color={brand.danger} style={styles.center}>
            {error}
          </AppText>
          <Button label="Coba lagi" height={40} fontSize={14} onPress={() => void load()} />
        </Card>
      ) : trips.length === 0 ? (
        <Card variant="outlined" style={styles.stateCard}>
          <AppText size={13} color={brand.gray} style={styles.center}>
            Belum ada perjalanan tercatat.
          </AppText>
        </Card>
      ) : (
        groups.map((group) => (
          <Card key={group.key} variant="outlined" style={styles.group}>
            <AppText weight="semibold" size={14} color={brand.text}>
              {group.dateLabel}
            </AppText>
            {group.trips.map((trip) => {
              const isCampus = trip.label === 'Unpad';
              const isPending = pendingIds.has(trip.id);

              return (
                <View key={trip.id} style={styles.trip}>
                  <View style={styles.details}>
                    <AppText size={13}>Jarak Tempuh: {formatDecimal(trip.distanceKm)} KM</AppText>
                    <AppText size={13}>Lama Perjalanan: {trip.durationMin} Menit</AppText>
                    <AppText size={13}>
                      Emisi Karbon: {formatDecimal(trip.emissionKg)} kg CO2e
                    </AppText>
                    <AppText size={12} color={brand.grayDark}>
                      Kategori: {formatEmissionCategory(trip.emissionCategory)}
                    </AppText>
                  </View>
                  <View style={styles.rightCol}>
                    <View
                      style={[
                        styles.badge,
                        isCampus ? styles.badgeCampus : styles.badgePersonal,
                      ]}>
                      <AppText
                        weight="semibold"
                        size={11}
                        color={isCampus ? brand.white : brand.primary}>
                        {trip.label}
                      </AppText>
                    </View>
                    {isPending ? (
                      <View style={styles.pendingPill}>
                        <AppText weight="medium" size={10} color={brand.grayDark}>
                          Menunggu Sinkron
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>
        ))
      )}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  state: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  stateCard: { padding: 16, gap: 12 },
  activeSessionCard: { padding: 12, gap: 10 },
  activeSessionDetails: { gap: 4 },
  center: { textAlign: 'center' },
  group: { padding: 12, gap: 12 },
  trip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: brand.cream,
    borderRadius: 8,
    padding: 12,
  },
  details: { flex: 1, gap: 2 },
  rightCol: { alignItems: 'flex-end', gap: 6 },
  badge: { borderRadius: 8, paddingHorizontal: 16, paddingVertical: 4 },
  badgeCampus: { backgroundColor: brand.primary },
  badgePersonal: {
    backgroundColor: brand.softGreen,
    borderWidth: 1,
    borderColor: brand.primary,
  },
  pendingPill: {
    backgroundColor: brand.muted,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
