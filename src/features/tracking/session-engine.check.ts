/**
 * Pemeriksaan manual mesin sesi. Jalankan:
 *   npx --yes tsx src/features/tracking/session-engine.check.ts
 * Tidak memakai test runner atau dependency baru.
 */
import type { FuelType, VehicleType } from '@/types/vehicle';

import { calculateEmissionMultiplier } from './emission';
import type { GeoPoint } from './geo';
import {
  checkExpiry,
  GAP_RESET_MS,
  processPoint,
  SESSION_END_MS,
  type SessionConfig,
  type SessionState,
  type TrackPoint,
} from './session-engine';

const campus: GeoPoint[] = [
  { lat: -0.01, lng: -0.01 },
  { lat: -0.01, lng: 0.01 },
  { lat: 0.01, lng: 0.01 },
  { lat: 0.01, lng: -0.01 },
];

const away: GeoPoint[] = [
  { lat: 10, lng: 10 },
  { lat: 10, lng: 11 },
  { lat: 11, lng: 11 },
  { lat: 11, lng: 10 },
];

const baseConfig: SessionConfig = {
  userId: 'user-1',
  vehicleId: 'v1',
  emissionFactor: 0.1,
  polygon: campus,
};

function point(lng: number, timestamp: number, speedMps: number | null = 40 / 3.6): TrackPoint {
  return { lat: 0, lng, speedMps, accuracy: 5, timestamp };
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

let passed = 0;

function check(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`ok - ${name}`);
}

check('titik di bawah 20 km/jam tidak memulai sesi', () => {
  const slow = point(0.001, 1_000, 10 / 3.6);
  const result = processPoint(null, slow, slow.timestamp, baseConfig);
  assert(result.state === null, 'state seharusnya null');
  assert(result.finished === undefined, 'tidak boleh ada trip');
});

check('titik bergerak memulai sesi dan menambah jarak', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);

  assert(step2.state !== null, 'state seharusnya ada');
  assert(step2.state.distanceKm > 0.2, 'jarak seharusnya sekitar 0,22 km');
});

check('akurasi di atas 50 m diabaikan', () => {
  const bad = { ...point(0.002, 21_000), accuracy: 100 };
  const result = processPoint(null, bad, bad.timestamp, baseConfig);
  assert(result.state === null, 'titik tidak akurat harus diabaikan');
});

check('timestamp mundur diabaikan', () => {
  const first = point(0, 1_000);
  const started = processPoint(null, first, first.timestamp, baseConfig).state;
  const backwards = point(0.002, 500);
  const result = processPoint(started, backwards, 21_000, baseConfig);

  assert(result.state === started, 'state tidak boleh berubah');
});

check('celah lebih dari 5 menit tidak menambah jarak', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 1_000 + GAP_RESET_MS + 1);
  const third = point(0.004, 1_000 + GAP_RESET_MS + 21_000);

  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);
  const step3 = processPoint(step2.state, third, third.timestamp, baseConfig);

  assert(step2.state?.distanceKm === 0, 'jarak setelah celah harus 0');
  assert(
    (step3.state?.distanceKm ?? 0) > 0.2 && (step3.state?.distanceKm ?? 0) < 0.25,
    'hanya segmen terakhir yang dihitung',
  );
});

check('kecepatan null dihitung dari jarak dan waktu', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 21_000, null);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);

  assert((step2.state?.distanceKm ?? 0) > 0.2, 'jarak harus bertambah');
});

check('label Unpad bila salah satu titik di poligon', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);
  const expired = checkExpiry(step2.state, second.timestamp + SESSION_END_MS);

  assert(expired.finished?.label === 'Unpad', 'label seharusnya Unpad');
});

check('label Pribadi bila tidak ada titik di poligon', () => {
  const config = { ...baseConfig, polygon: away };
  const first = point(0, 1_000);
  const second = point(0.002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, config);
  const step2 = processPoint(step1.state, second, second.timestamp, config);
  const expired = checkExpiry(step2.state, second.timestamp + SESSION_END_MS);

  assert(expired.finished?.label === 'Pribadi', 'label seharusnya Pribadi');
});

check('sesi tutup tepat setelah 2 jam, waktu selesai = titik bergerak terakhir', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);

  const early = checkExpiry(step2.state, second.timestamp + SESSION_END_MS - 1);
  assert(early.state !== null, 'belum boleh tutup sebelum 2 jam');

  const onTime = checkExpiry(step2.state, second.timestamp + SESSION_END_MS);
  assert(onTime.state === null, 'harus tutup tepat 2 jam');
  assert(onTime.finished?.endedAt === second.timestamp, 'endedAt harus titik terakhir');
});

check('emisi = jarak x faktor', () => {
  const first = point(0, 1_000);
  const second = point(0.002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);
  const expired = checkExpiry(step2.state, second.timestamp + SESSION_END_MS);

  const finished = expired.finished;
  assert(finished !== undefined, 'trip harus terbentuk');
  assert(
    Math.abs((finished?.emissionKg ?? 0) - (finished?.distanceKm ?? 0) * 0.1) < 1e-12,
    'emisi harus jarak x 0,10',
  );
  assert(finished?.emissionCategory === 'Scope_3', 'kategori harus Scope_3');
});

check('sesi di bawah 0,1 km dibuang', () => {
  const first = point(0, 1_000);
  const second = point(0.0002, 21_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig);
  const expired = checkExpiry(step2.state, second.timestamp + SESSION_END_MS);

  assert(expired.finished === undefined, 'trip pendek harus dibuang');
  assert(expired.state === null, 'state harus dibersihkan');
});

check('titik lambat tidak memperpanjang sesi', () => {
  const first = point(0, 1_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const slow = point(0.001, first.timestamp + SESSION_END_MS - 1_000, 1);
  const step2 = processPoint(step1.state, slow, slow.timestamp, baseConfig);

  assert(
    step2.state?.lastMovingAt === first.timestamp,
    'lastMovingAt tidak boleh berubah karena titik lambat',
  );

  const expired = checkExpiry(step2.state, first.timestamp + SESSION_END_MS);
  assert(expired.state === null, 'sesi harus tutup');
});

check('state bisa diserialisasi dan dipulihkan', () => {
  const first = point(0, 1_000);
  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const restored = JSON.parse(JSON.stringify(step1.state)) as SessionState;

  assert(restored.lastMovingAt === first.timestamp, 'state harus pulih');
  assert(restored.distanceKm === 0, 'jarak awal harus 0');
});

check('FR-006: start luar + tengah dalam kampus + end luar => Pribadi', () => {
  const start = point(-0.02, 1_000);
  const mid = point(0, 200_000);
  const end = point(0.02, 400_000);

  const step1 = processPoint(null, start, start.timestamp, baseConfig);
  const step2 = processPoint(step1.state, mid, mid.timestamp, baseConfig);
  const step3 = processPoint(step2.state, end, end.timestamp, baseConfig);
  const expired = checkExpiry(step3.state, end.timestamp + SESSION_END_MS);

  assert(expired.finished !== undefined, 'trip harus terbentuk');
  assert(expired.finished?.label === 'Pribadi', 'label harus Pribadi saat start dan end di luar');
});

check('FR-006: start dalam kampus + end luar => Unpad', () => {
  const start = point(0, 1_000);
  const end = point(0.02, 200_000);

  const step1 = processPoint(null, start, start.timestamp, baseConfig);
  const step2 = processPoint(step1.state, end, end.timestamp, baseConfig);
  const expired = checkExpiry(step2.state, end.timestamp + SESSION_END_MS);

  assert(expired.finished !== undefined, 'trip harus terbentuk');
  assert(expired.finished?.label === 'Unpad', 'label harus Unpad saat start di dalam');
});

check('FR-006: start luar + end dalam kampus => Unpad', () => {
  const start = point(-0.02, 1_000);
  const end = point(0, 200_000);

  const step1 = processPoint(null, start, start.timestamp, baseConfig);
  const step2 = processPoint(step1.state, end, end.timestamp, baseConfig);
  const expired = checkExpiry(step2.state, end.timestamp + SESSION_END_MS);

  assert(expired.finished !== undefined, 'trip harus terbentuk');
  assert(expired.finished?.label === 'Unpad', 'label harus Unpad saat end di dalam');
});

check('multi-polygon: titik di dalam poligon kedua => Unpad', () => {
  const config: SessionConfig = {
    userId: baseConfig.userId,
    vehicleId: baseConfig.vehicleId,
    emissionFactor: baseConfig.emissionFactor,
    polygons: [away, campus],
  };
  const start = point(0, 1_000);
  const end = point(0.002, 21_000);

  const step1 = processPoint(null, start, start.timestamp, config);
  const step2 = processPoint(step1.state, end, end.timestamp, config);
  const expired = checkExpiry(step2.state, end.timestamp + SESSION_END_MS);

  assert(expired.finished !== undefined, 'trip harus terbentuk');
  assert(expired.finished?.label === 'Unpad', 'label harus Unpad untuk poligon kedua');
});

check('FR-011: calculateEmissionMultiplier positif dan konsisten antar tipe, cc, dan bahan bakar', () => {
  const vehicleTypes: VehicleType[] = ['Motorcycle', 'Car'];
  const fuelTypes: FuelType[] = ['Gasoline_90', 'Gasoline_92', 'Diesel', 'Electric'];

  const moto110 = calculateEmissionMultiplier({
    type: 'Motorcycle',
    engineCapacity: 110,
    fuelType: 'Gasoline_90',
  });
  const moto150 = calculateEmissionMultiplier({
    type: 'Motorcycle',
    engineCapacity: 150,
    fuelType: 'Gasoline_90',
  });
  const moto250 = calculateEmissionMultiplier({
    type: 'Motorcycle',
    engineCapacity: 250,
    fuelType: 'Gasoline_90',
  });
  assert(moto110 > 0 && moto110 < moto150 && moto150 < moto250, 'cc tier motor harus naik');

  const car1000 = calculateEmissionMultiplier({
    type: 'Car',
    engineCapacity: 1000,
    fuelType: 'Gasoline_90',
  });
  const car1500 = calculateEmissionMultiplier({
    type: 'Car',
    engineCapacity: 1500,
    fuelType: 'Gasoline_90',
  });
  const car2000 = calculateEmissionMultiplier({
    type: 'Car',
    engineCapacity: 2000,
    fuelType: 'Gasoline_90',
  });
  assert(car1000 > 0 && car1000 < car1500 && car1500 < car2000, 'cc tier mobil harus naik');

  for (const type of vehicleTypes) {
    const cc = type === 'Motorcycle' ? 110 : 1000;
    const electric = calculateEmissionMultiplier({ type, engineCapacity: cc, fuelType: 'Electric' });
    assert(electric > 0, `Electric untuk ${type} harus > 0`);

    for (const fuelType of fuelTypes) {
      const value = calculateEmissionMultiplier({ type, engineCapacity: cc, fuelType });
      assert(Number.isFinite(value) && value > 0, `emisi ${type}/${fuelType} harus positif`);
      if (fuelType !== 'Electric') {
        assert(
          electric < value,
          `Electric (${electric}) harus lebih rendah dari ${fuelType} (${value}) untuk ${type}`,
        );
      }
    }
  }
});

console.log(`\n${passed} pemeriksaan lulus.`);
