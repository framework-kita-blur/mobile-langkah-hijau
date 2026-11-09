import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TabScreen } from '@/components/tab-screen';
import { brand } from '@/constants/brand';
import { ApiError } from '@/lib/api';
import { formatDateLabel, formatDecimal } from '@/lib/format';
import { getMonthlySummary, getTrips, getVehicles } from '@/services/data-service';
import { type MonthlySummary, type Trip } from '@/types/trip';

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
  const [summary, setSummary] = useState<MonthlySummary | null>(null);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);

    try {
      const [nextSummary, nextTrips] = await Promise.all([getMonthlySummary(), getTrips()]);
      if (currentRequest === requestId.current) {
        setSummary(nextSummary);
        setTrips(nextTrips);
      }
    } catch (reason) {
      if (currentRequest === requestId.current) {
        setError(reason instanceof ApiError ? reason.message : 'Gagal memuat ringkasan emisi.');
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        requestId.current += 1;
      };
    }, [load]),
  );

  const activeVehicle = getVehicles().find((vehicle) => vehicle.isActive);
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
    <TabScreen>
      {loading ? (
        <View style={styles.state}>
          <ActivityIndicator color={brand.primary} />
          <AppText size={13} color={brand.gray}>
            Memuat ringkasan emisi...
          </AppText>
        </View>
      ) : error ? (
        <Card variant="outlined" style={styles.stateCard}>
          <AppText size={13} color={brand.danger} style={styles.center}>
            {error}
          </AppText>
          <Button label="Coba lagi" height={40} fontSize={14} onPress={() => void load()} />
        </Card>
      ) : summary ? (
        <>
          <Card variant="tinted" style={styles.summary}>
            <AppText weight="semibold" size={14} color={brand.primary}>
              Emisi Karbon Bulan Ini
            </AppText>
            <AppText weight="bold" size={36} color={brand.primary}>
              {formatDecimal(summary.emissionKg)}
              <AppText weight="semibold" size={18} color={brand.primary}>
                {' '}
                kg CO2
              </AppText>
            </AppText>
            <AppText weight="medium" size={12} color={changeText.color}>
              {changeText.text}
            </AppText>
          </Card>

          <View style={styles.row}>
            <StatCard label="Commuting" value={summary.commutingKg} unit="kg CO2" />
            <StatCard label="Pribadi" value={summary.personalKg} unit="kg CO2" />
          </View>
          <View style={styles.row}>
            <StatCard label="Total Jarak Tempuh" value={summary.totalDistanceKm} unit="km" />
            <Card variant="outlined" style={styles.stat}>
              <AppText size={13} color={brand.gray}>
                Kendaraan Dipilih
              </AppText>
              <View style={styles.vehicle}>
                <MaterialCommunityIcons name="motorbike" size={26} color={brand.primary} />
                <AppText weight="bold" size={16} color={brand.primary}>
                  {activeVehicle?.name ?? '-'}
                </AppText>
              </View>
            </Card>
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
                      {formatDecimal(trip.emissionKg)} kg CO2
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
  stateCard: { padding: 16, gap: 12 },
  center: { textAlign: 'center' },
  summary: { alignItems: 'center', gap: 8, paddingVertical: 20, paddingHorizontal: 16 },
  row: { flexDirection: 'row', gap: 12 },
  stat: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 16, minHeight: 92 },
  vehicle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  recent: { padding: 12, gap: 8 },
  emptyRecent: { paddingVertical: 12, textAlign: 'center' },
  recentRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 44, paddingHorizontal: 8 },
  recentDivider: { borderTopWidth: 1, borderTopColor: brand.border },
});
