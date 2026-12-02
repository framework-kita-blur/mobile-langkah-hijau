import { Poppins_400Regular } from '@expo-google-fonts/poppins/400Regular';
import { Poppins_500Medium } from '@expo-google-fonts/poppins/500Medium';
import { Poppins_600SemiBold } from '@expo-google-fonts/poppins/600SemiBold';
import { Poppins_700Bold } from '@expo-google-fonts/poppins/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { brand } from '@/constants/brand';
import { ensureTrackingRunning, expireStaleSession } from '@/features/tracking/background-task';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { autoSyncPendingTrips } from '@/services/sync-service';

SplashScreen.preventAutoHideAsync();

const FOREGROUND_SYNC_INTERVAL_MS = 5 * 60 * 1000;

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
  });

  return (
    <AuthProvider>
      <RootNavigator fontsReady={fontsLoaded || !!fontError} />
    </AuthProvider>
  );
}

function RootNavigator({ fontsReady }: { fontsReady: boolean }) {
  const { user, isSignedIn, isLoading } = useAuth();

  useEffect(() => {
    if (!user) return;

    const runMaintenance = (shouldEnsureTracking: boolean) => {
      void (async () => {
        try {
          await expireStaleSession();
        } catch {
          // Jangan blokir sinkronisasi bila penutupan sesi usang gagal.
        }
        if (shouldEnsureTracking) {
          try {
            await ensureTrackingRunning(user.id);
          } catch {
            // Jangan blokir pemeliharaan bila pemulihan pelacakan gagal.
          }
        }
        await autoSyncPendingTrips(user.id);
      })();
    };

    runMaintenance(true);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') runMaintenance(true);
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') runMaintenance(false);
    }, FOREGROUND_SYNC_INTERVAL_MS);

    return () => {
      subscription.remove();
      clearInterval(interval);
    };
  }, [user]);

  useEffect(() => {
    if (fontsReady && !isLoading) SplashScreen.hideAsync();
  }, [fontsReady, isLoading]);

  if (!fontsReady || isLoading) return null;

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: brand.cream } }}>
        <Stack.Protected guard={!isSignedIn} redirectTo="/home">
          <Stack.Screen name="index" />
          <Stack.Screen name="login" />
          <Stack.Screen name="register" />
        </Stack.Protected>
        <Stack.Protected guard={isSignedIn} redirectTo="/login">
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
