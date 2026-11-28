import { router } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { stopTracking } from '@/features/tracking/background-task';
import { clearTrackingConfig, loadTrackingConfig } from '@/features/tracking/db';
import { setUnauthorizedHandler } from '@/lib/api';
import { getStoredUser, getToken } from '@/lib/token-storage';
import * as authService from '@/services/auth-service';
import { fetchGeofences } from '@/services/geofence-service';
import { autoSyncPendingTrips } from '@/services/sync-service';
import { fetchVehicles } from '@/services/vehicle-service';
import type { User } from '@/types/user';

type AuthContextValue = {
  user: User | null;
  isSignedIn: boolean;
  /** True selama sesi tersimpan dipulihkan saat aplikasi dibuka. */
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (fullName: string, email: string, password: string, npm: string, faculty: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function bootstrapUserData(userId: string): Promise<void> {
  await Promise.allSettled([
    fetchGeofences(),
    fetchVehicles(userId),
    autoSyncPendingTrips(userId),
  ]);
}

async function ensureTrackingCleared(): Promise<void> {
  try {
    await clearTrackingConfig();
  } catch {
    try {
      await clearTrackingConfig();
    } catch {
      // Tetap lanjutkan agar proses autentikasi tidak gagal.
    }
  }
}

async function clearStaleOtherUserTracking(userId: string): Promise<void> {
  try {
    const existingConfig = await loadTrackingConfig();
    if (existingConfig && existingConfig.userId !== userId) {
      await stopTracking();
      await ensureTrackingCleared();
    }
  } catch {
    // Jangan biarkan pemeriksaan konfigurasi lama menggagalkan masuk akun.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const signIn = useCallback(async (email: string, password: string) => {
    const signedInUser = await authService.signIn(email, password);
    await clearStaleOtherUserTracking(signedInUser.id);
    setUser(signedInUser);
    void bootstrapUserData(signedInUser.id);
  }, []);

  const signUp = useCallback(
    async (fullName: string, email: string, password: string, npm: string, faculty: string) => {
      const signedInUser = await authService.signUp(fullName, email, password, npm, faculty);
      await clearStaleOtherUserTracking(signedInUser.id);
      setUser(signedInUser);
      void bootstrapUserData(signedInUser.id);
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await stopTracking();
    } catch {
      // Jangan biarkan penghentian tracking menggagalkan logout.
    }

    await ensureTrackingCleared();

    try {
      await authService.signOut();
    } catch {
      // Tetap keluarkan pengguna walau penyimpanan lokal gagal dibersihkan.
    } finally {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void signOut().finally(() => router.replace('/login'));
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  useEffect(() => {
    let active = true;

    const restoreSession = async () => {
      try {
        const [token, storedUser] = await Promise.all([getToken(), getStoredUser()]);
        if (active && token && storedUser) {
          setUser(storedUser);
          void bootstrapUserData(storedUser.id);
        } else if (active && (token || storedUser)) {
          await authService.signOut();
        }
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, isSignedIn: user !== null, isLoading, signIn, signUp, signOut }),
    [user, isLoading, signIn, signUp, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth harus dipakai di dalam <AuthProvider>.');
  return context;
}
