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
  finalizeSessionNow,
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

check('akurasi di atas 80 m diabaikan, akurasi 65 m diterima', () => {
  const bad = { ...point(0.002, 21_000), accuracy: 100 };
  const result = processPoint(null, bad, bad.timestamp, baseConfig);
  assert(result.state === null, 'titik tidak akurat (100 m) harus diabaikan');

  const pocket = { ...point(0.002, 21_000), accuracy: 65 };
  const pocketRes = processPoint(null, pocket, pocket.timestamp, baseConfig);
  assert(pocketRes.state !== null, 'titik GPS saku (65 m) harus diterima');
});

check('timestamp mundur diabaikan', () => {
  const first = point(0, 1_000);
  const started = processPoint(null, first, first.timestamp, baseConfig).state;
  const backwards = point(0.002, 500);
  const result = processPoint(started, backwards, 21_000, baseConfig);

  assert(result.state === started, 'state tidak boleh berubah');
});

check('celah lebih dari 30 menit tidak menambah jarak', () => {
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

check('Android speedMps=0 fallback memulai sesi dari previousPoint dengan label & jarak benar', () => {
  const prev = point(0, 1_000, 0);
  const curr = point(0.02, 201_000, 0);

  const step1 = processPoint(null, prev, prev.timestamp, baseConfig, null);
  assert(step1.state === null, 'titik pertama speed 0 tanpa anchor tidak boleh memulai sesi');

  const step2 = processPoint(step1.state, curr, curr.timestamp, baseConfig, prev);
  assert(step2.state !== null, 'sesi harus dimulai dari previousPoint -> curr');
  assert(step2.state.startedAt === prev.timestamp, 'startedAt harus timestamp previousPoint');
  assert(step2.state.startLng === prev.lng, 'startLng harus previousPoint.lng');
  assert(step2.state.distanceKm > 2.0, 'jarak antar previousPoint dan curr harus dihitung');

  const finalized = finalizeSessionNow(step2.state);
  assert(finalized.finished?.label === 'Unpad', 'label harus Unpad karena start di dalam kampus');

  const outsideConfig: SessionConfig = { ...baseConfig, polygon: away };
  const outsidePrev = point(-0.02, 1_000, 0);
  const outsideCurr = point(-0.04, 201_000, 0);
  const outsideStep = processPoint(null, outsideCurr, outsideCurr.timestamp, outsideConfig, outsidePrev);
  const outsideDone = finalizeSessionNow(outsideStep.state);
  assert(outsideDone.finished?.label === 'Pribadi', 'label harus Pribadi saat kedua titik di luar');
});

check('Android speedMps=0 memperpanjang sesi yang sudah aktif saat bergerak', () => {
  const first = point(0, 1_000, 40 / 3.6);
  const second = point(0.002, 21_000, 0);

  const step1 = processPoint(null, first, first.timestamp, baseConfig);
  const step2 = processPoint(step1.state, second, second.timestamp, baseConfig, first);

  assert(step2.state !== null, 'sesi tetap aktif');
  assert(step2.state.lastMovingAt === second.timestamp, 'lastMovingAt harus diperbarui');
  assert(step2.state.distanceKm > 0.2, 'jarak harus bertambah');
});

check('jitter GPS dengan speedMps=0 (< 25 m atau < 3 detik) tidak memulai atau memperpanjang sesi', () => {
  const anchor = point(0, 1_000, 0);
  // Jarak ~11 m (< 25 m) dalam 10 detik
  const smallMove = point(0.0001, 11_000, 0);
  const jitterStart = processPoint(null, smallMove, smallMove.timestamp, baseConfig, anchor);
  assert(jitterStart.state === null, 'perpindahan < 25 m tidak boleh memulai sesi');

  // Jarak ~222 m dalam 2 detik (< 3 detik)
  const tooFastDelta = point(0.002, 3_000, 0);
  const shortElapsedStart = processPoint(
    null,
    tooFastDelta,
    tooFastDelta.timestamp,
    baseConfig,
    anchor,
  );
  assert(shortElapsedStart.state === null, 'selang waktu < 3 detik harus ditolak');

  // Jitter saat sesi sudah aktif
  const activeStart = processPoint(null, point(0, 1_000, 40 / 3.6), 1_000, baseConfig);
  const jitterExtend = processPoint(
    activeStart.state,
    smallMove,
    smallMove.timestamp,
    baseConfig,
    anchor,
  );
  assert(
    jitterExtend.state?.lastMovingAt === 1_000,
    'jitter < 25 m tidak boleh memperpanjang sesi aktif',
  );
});

check('lonjakan teleportasi (> 60 m/s) dengan speedMps=0 ditolak', () => {
  const anchor = point(0, 1_000, 0);
  // 0.01 deg lng ~= 1113 m dalam 10 detik = 111.3 m/s (> 60 m/s)
  const teleport = point(0.01, 11_000, 0);

  const startRes = processPoint(null, teleport, teleport.timestamp, baseConfig, anchor);
  assert(startRes.state === null, 'teleportasi tidak boleh memulai sesi');

  const activeStart = processPoint(null, point(0, 1_000, 40 / 3.6), 1_000, baseConfig);
  const extendRes = processPoint(
    activeStart.state,
    teleport,
    teleport.timestamp,
    baseConfig,
    anchor,
  );
  assert(
    extendRes.state?.lastMovingAt === 1_000 && extendRes.state?.distanceKm === 0,
    'teleportasi tidak boleh memperpanjang sesi aktif',
  );
});

check('finalizeSessionNow mengembalikan trip jika >= 0,1 km dan undefined jika < 0,1 km', () => {
  assert(finalizeSessionNow(null).finished === undefined, 'state null menghasilkan undefined');

  const p1 = point(0, 1_000);
  const p2Long = point(0.002, 21_000);
  const s1 = processPoint(null, p1, p1.timestamp, baseConfig);
  const s2Long = processPoint(s1.state, p2Long, p2Long.timestamp, baseConfig);
  const doneLong = finalizeSessionNow(s2Long.state);
  assert(doneLong.state === null, 'state harus null setelah finalizeSessionNow');
  assert(doneLong.finished !== undefined && doneLong.finished.distanceKm >= 0.1, 'trip valid harus selesai');

  const p2Short = point(0.0002, 21_000);
  const s2Short = processPoint(s1.state, p2Short, p2Short.timestamp, baseConfig);
  const doneShort = finalizeSessionNow(s2Short.state);
  assert(doneShort.state === null, 'state harus null setelah finalizeSessionNow');
  assert(doneShort.finished === undefined, 'trip < 0,1 km harus dibuang');
});

check('jeda berhenti > 5 menit lalu jalan lagi dengan speedMps=0 tidak deadlock (pakai previousPoint)', () => {
  const p0 = point(0, 1_000, 40 / 3.6);
  const p1 = point(0.01, 101_000, 40 / 3.6); // ~1.11 km
  let state = processPoint(null, p0, p0.timestamp, baseConfig).state;
  state = processPoint(state, p1, p1.timestamp, baseConfig, p0).state;

  // Berhenti 6 menit di lampu merah/parkir singkat, titik terakhir sebelum jalan lagi
  const stoppedAnchor = point(0.01, 461_000, 0);
  // 10 detik kemudian sudah bergerak ~111 m (40 km/jam) namun Android mengirim speedMps=0
  const resumed = point(0.011, 471_000, 0);

  const afterStop = processPoint(state, stoppedAnchor, stoppedAnchor.timestamp, baseConfig, p1);
  assert(afterStop.state?.lastMovingAt === p1.timestamp, 'titik diam tidak mengubah lastMovingAt');

  const afterResume = processPoint(
    afterStop.state,
    resumed,
    resumed.timestamp,
    baseConfig,
    stoppedAnchor,
  );
  assert(
    afterResume.state?.lastMovingAt === resumed.timestamp,
    'harus kembali mencatat setelah berhenti > 5 menit',
  );
  assert(
    (afterResume.state?.distanceKm ?? 0) > (state?.distanceKm ?? 0) + 0.1,
    'jarak setelah jalan lagi harus bertambah',
  );
});

check('sesi aktif tetap mencatat jarak saat macet (12 km/jam) namun tidak saat jalan kaki', () => {
  const p0 = point(0, 1_000, 35 / 3.6);
  const p1 = point(0.002, 21_000, 35 / 3.6);
  let state = processPoint(null, p0, p0.timestamp, baseConfig).state;
  state = processPoint(state, p1, p1.timestamp, baseConfig, p0).state;
  const distBefore = state?.distanceKm ?? 0;

  // Jalan pelan macet 12 km/jam (3.33 m/s) selama 30 detik (~100 m)
  const slowTraffic = point(0.003, 51_000, 12 / 3.6);
  const resTraffic = processPoint(state, slowTraffic, slowTraffic.timestamp, baseConfig, p1);
  assert(
    resTraffic.state?.lastMovingAt === slowTraffic.timestamp &&
      (resTraffic.state?.distanceKm ?? 0) > distBefore + 0.08,
    'macet 12 km/jam pada sesi aktif harus menambah jarak',
  );

  // Jalan kaki 3.6 km/jam (1 m/s) tidak menambah jarak atau memperpanjang sesi
  const walking = point(0.0035, 101_000, 1);
  const resWalk = processPoint(resTraffic.state, walking, walking.timestamp, baseConfig, slowTraffic);
  assert(
    resWalk.state?.lastMovingAt === slowTraffic.timestamp,
    'jalan kaki tidak boleh memperpanjang sesi aktif',
  );
});

check('celah Doze 10 menit sejauh 5 km (~30 km/jam) tetap dihitung, teleport > 60 m/s ditolak', () => {
  const p0 = point(0, 1_000, 40 / 3.6);
  const state0 = processPoint(null, p0, p0.timestamp, baseConfig).state;

  // 10 menit (600 dtk) kemudian sudah 0.045 deg (~5.0 km) => ~30 km/jam
  const afterDoze = point(0.045, 601_000, 0);
  const resDoze = processPoint(state0, afterDoze, afterDoze.timestamp, baseConfig, p0);
  assert(
    (resDoze.state?.distanceKm ?? 0) > 4.5 && (resDoze.state?.distanceKm ?? 0) < 5.5,
    'jarak 5 km selama celah 10 menit harus dihitung',
  );

  // Lonjakan teleport 50 km dalam 10 detik (> 60 m/s) walau reported speed valid
  const teleport = point(0.5, 611_000, 40 / 3.6);
  const resTeleport = processPoint(resDoze.state, teleport, teleport.timestamp, baseConfig, afterDoze);
  assert(
    Math.abs((resTeleport.state?.distanceKm ?? 0) - (resDoze.state?.distanceKm ?? 0)) < 1e-9,
    'jarak teleportasi > 60 m/s tidak boleh ditambahkan',
  );
});

check('acceptedPoints hanya mencatat titik valid dan mencakup previousPoint pada fallback speedMps=0', () => {
  const slow = point(0.001, 1_000, 10 / 3.6);
  const slowRes = processPoint(null, slow, slow.timestamp, baseConfig);
  assert((slowRes.acceptedPoints?.length ?? 0) === 0, 'titik lambat tidak boleh masuk acceptedPoints');

  const prev = point(0, 1_000, 0);
  const curr = point(0.02, 201_000, 0);
  const fallbackRes = processPoint(null, curr, curr.timestamp, baseConfig, prev);
  assert(
    fallbackRes.acceptedPoints?.length === 2 &&
      fallbackRes.acceptedPoints[0].timestamp === prev.timestamp &&
      fallbackRes.acceptedPoints[1].timestamp === curr.timestamp,
    'fallback speedMps=0 harus mengembalikan [previousPoint, curr]',
  );

  const next = point(0.022, 221_000, 30 / 3.6);
  const contRes = processPoint(fallbackRes.state, next, next.timestamp, baseConfig, curr);
  assert(
    contRes.acceptedPoints?.length === 1 && contRes.acceptedPoints[0].timestamp === next.timestamp,
    'titik lanjutan valid harus mengembalikan 1 acceptedPoint',
  );
});

console.log(`\n${passed} pemeriksaan lulus.`);
