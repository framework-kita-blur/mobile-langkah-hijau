import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TabScreen } from '@/components/tab-screen';
import { brand } from '@/constants/brand';
import { getPendingTrips, type StoredTrip } from '@/features/tracking/db';
import { ApiError } from '@/lib/api';
import { formatDateLabel, formatDecimal, localDateKey } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { getTrips, syncTrips } from '@/services/data-service';
import { type Trip } from '@/types/trip';

type TripGroup = {
  key: string;
  dateLabel: string;
  trips: Trip[];
};

function durationMinutes(startTime: string, endTime: string): number {
  const durationMs = Date.parse(endTime) - Date.parse(startTime);
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return Math.round(durationMs / 60_000);
}

function fromStoredTrip(stored: StoredTrip): Trip {
  return {
    id: stored.activityId,
    startTime: stored.startTime,
    endTime: stored.endTime,
    distanceKm: stored.mileageKm,
    durationMin: durationMinutes(stored.startTime, stored.endTime),
    emissionKg: stored.producedEmissionKg,
    label: stored.geofenceLabel,
  };
}

function mergeTrips(local: Trip[], server: Trip[]): Trip[] {
  const byId = new Map<string, Trip>();
  for (const trip of [...local, ...server]) {
    if (!byId.has(trip.id)) byId.set(trip.id, trip);
  }
  return [...byId.values()].sort(
    (a, b) => Date.parse(b.startTime) - Date.parse(a.startTime),
  );
}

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
  return reason instanceof ApiError ? reason.message : fallback;
}

export default function TripScreen() {
  const { user } = useAuth();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);
    setNotice(null);

    const [localResult, serverResult] = await Promise.allSettled([
      user ? getPendingTrips(user.id) : Promise.resolve([] as StoredTrip[]),
      getTrips(),
    ]);

    if (currentRequest !== requestId.current) return;

    const local = localResult.status === 'fulfilled' ? localResult.value.map(fromStoredTrip) : [];
    const server = serverResult.status === 'fulfilled' ? serverResult.value : [];
    const merged = mergeTrips(local, server);

    setTrips(merged);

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

    setLoading(false);
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestId.current += 1;
      };
    }, [load]),
  );

  const groups = useMemo(() => groupByDate(trips), [trips]);

  const onSync = async () => {
    setSyncing(true);
    // TODO: sinkronisasi nyata ke backend belum dikerjakan. Data SQLite sudah
    // berstatus pending dan menunggu fase sinkronisasi.
    await syncTrips();
    setSyncing(false);
  };

  return (
    <TabScreen>
      <Button label="Sinkronkan Data" height={40} fontSize={15} loading={syncing} onPress={onSync} />

      {notice ? (
        <AppText size={12} color={brand.warning}>
          {notice}
        </AppText>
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
            {group.trips.map((trip) => (
              <View key={trip.id} style={styles.trip}>
                <View style={styles.details}>
                  <AppText size={13}>Jarak Tempuh: {formatDecimal(trip.distanceKm)} KM</AppText>
                  <AppText size={13}>Lama Perjalanan: {trip.durationMin} Menit</AppText>
                  <AppText size={13}>Emisi Karbon: {formatDecimal(trip.emissionKg)} Kg CO2</AppText>
                </View>
                <View style={styles.badge}>
                  <AppText weight="semibold" size={11} color={brand.white}>
                    {trip.label}
                  </AppText>
                </View>
              </View>
            ))}
          </Card>
        ))
      )}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  state: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  stateCard: { padding: 16, gap: 12 },
  center: { textAlign: 'center' },
  group: { padding: 12, gap: 12 },
  trip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: brand.cream,
    borderRadius: 8,
    padding: 12,
  },
  details: { gap: 2 },
  badge: { backgroundColor: brand.primary, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 4 },
});
