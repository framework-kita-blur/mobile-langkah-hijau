import type { ConfigContext, ExpoConfig } from 'expo/config';

// Build produksi (EAS profile "production") tidak boleh memakai HTTP polos.
const isProduction =
  process.env.EAS_BUILD_PROFILE === 'production' || process.env.APP_ENV === 'production';
const isDevelopment = process.env.EAS_BUILD_PROFILE === 'development';

type Plugin = NonNullable<ExpoConfig['plugins']>[number];

export default ({ config }: ConfigContext): ExpoConfig => {
  const plugins: Plugin[] = [
    ...(config.plugins ?? []),
    'expo-secure-store',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Langkah Hijau membutuhkan akses lokasi untuk mencatat jarak perjalananmu.',
        locationAlwaysAndWhenInUsePermission:
          'Langkah Hijau membutuhkan akses lokasi sepanjang waktu agar perjalanan tetap tercatat saat aplikasi di latar belakang.',
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        isIosBackgroundLocationEnabled: true,
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          usesCleartextTraffic: !isProduction,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          enableBundleCompression: true,
          useLegacyPackaging: true,
          gifEnabled: false,
          webpEnabled: false,
          // Hapus ABI emulator (x86/x86_64) pada build APK/AAB rilis agar ukuran jauh lebih kecil.
          ...(isDevelopment ? {} : { buildArchs: ['arm64-v8a', 'armeabi-v7a'] }),
        },
      },
    ],
  ];

  return { ...config, plugins } as ExpoConfig;
};
