import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { AuthScreen } from '@/components/auth-screen';
import { Button } from '@/components/button';
import { TextField } from '@/components/text-field';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

export default function RegisterScreen() {
  const router = useRouter();
  const { signUp } = useAuth();
  const [fullName, setFullName] = useState('');
  const [npm, setNpm] = useState('');
  const [faculty, setFaculty] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async () => {
    if (!fullName.trim() || !email.trim() || !password || !npm.trim() || !faculty.trim()) {
      Alert.alert('Data belum lengkap', 'Lengkapi semua isian terlebih dahulu.');
      return;
    }
    if (fullName.trim().length < 3) {
      Alert.alert('Nama terlalu pendek', 'Nama minimal 3 karakter.');
      return;
    }
    if (!/^\d{12}$/.test(npm.trim())) {
      Alert.alert('NPM tidak valid', 'NPM harus terdiri dari tepat 12 digit angka.');
      return;
    }
    if (faculty.trim().length < 2) {
      Alert.alert('Fakultas terlalu pendek', 'Nama fakultas minimal 2 karakter.');
      return;
    }
    if (password.length < 8) {
      Alert.alert('Kata sandi terlalu pendek', 'Kata sandi minimal 8 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Kata sandi tidak sama', 'Konfirmasi kata sandi harus sama dengan kata sandi.');
      return;
    }

    setLoading(true);
    try {
      await signUp(fullName.trim(), email.trim(), password, npm.trim(), faculty.trim());
    } catch (error) {
      Alert.alert(
        'Gagal mendaftar',
        error instanceof ApiError ? error.message : 'Terjadi kesalahan. Coba lagi.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthScreen title="Daftarkan Dirimu Sekarang!">
      <View style={styles.fields}>
        <TextField
          label="Nama Lengkap"
          placeholder="Masukkan Nama Lengkap"
          value={fullName}
          onChangeText={setFullName}
          autoCapitalize="words"
        />
        <TextField
          label="NPM"
          placeholder="Masukkan NPM"
          value={npm}
          onChangeText={setNpm}
          keyboardType="number-pad"
          maxLength={12}
        />
        <TextField
          label="Fakultas"
          placeholder="Masukkan Fakultas"
          value={faculty}
          onChangeText={setFaculty}
          autoCapitalize="words"
        />
        <TextField
          label="Email"
          placeholder="Masukkan Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoComplete="email"
        />
        <TextField
          label="Kata Sandi"
          placeholder="Masukkan Kata Sandi"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
        />
        <TextField
          label="Konfirmasi Kata Sandi"
          placeholder="Masukkan Ulang Kata Sandi"
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          secureTextEntry
        />
      </View>
      <View style={styles.actions}>
        <Button label="Daftar" loading={loading} onPress={onSubmit} />
        <Button label="Masuk" variant="soft" onPress={() => router.replace('/login')} />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 12 },
  actions: { gap: 12 },
});
