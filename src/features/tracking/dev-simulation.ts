import { saveTrip } from './db';
import {
  checkExpiry,
  processPoint,
  SESSION_END_MS,
  type FinishedTrip,
  type SessionConfig,
  type SessionState,
  type TrackPoint,
} from './session-engine';

const POINT_COUNT = 30;
const INTERVAL_MS = 20_000;
const SPEED_MPS = 30 / 3.6;

/**
 * Hanya dipakai tombol pengembangan. Titik sintetis melewati `processPoint`
 * yang sama dengan tracker nyata, lalu sesi dipaksa tutup setelah 2 jam.
 */
export async function simulateTrip(
  userId: string,
  config: SessionConfig,
): Promise<FinishedTrip | null> {
  const firstTimestamp = Date.now() - POINT_COUNT * INTERVAL_MS;
  let state: SessionState | null = null;

  for (let index = 0; index < POINT_COUNT; index += 1) {
    const progress = index / (POINT_COUNT - 1);
    const point: TrackPoint = {
      lat: -6.938 + progress * 0.014,
      lng: 107.765 + progress * 0.007,
      speedMps: SPEED_MPS,
      accuracy: 5,
      timestamp: firstTimestamp + index * INTERVAL_MS,
    };

    const result = processPoint(state, point, point.timestamp, config);
    state = result.state;
    if (result.finished) await saveTrip(result.finished);
  }

  if (!state) return null;

  const expired = checkExpiry(state, state.lastMovingAt + SESSION_END_MS);
  if (!expired.finished) return null;

  await saveTrip(expired.finished);
  return expired.finished;
}
