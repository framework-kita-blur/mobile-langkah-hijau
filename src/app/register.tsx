import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import { AuthScreen } from '@/components/auth-screen';
import { Button } from '@/components/button';
import { TextField } from '@/components/text-field';
import { brand } from '@/constants/brand';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { UNPAD_FACULTIES } from '@/types/vehicle';

export default function RegisterScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { signUp } = useAuth();
  const [fullName, setFullName] = useState('');
  const [npm, setNpm] = useState('');
  const [faculty, setFaculty] = useState('');
  const [facultyModalVisible, setFacultyModalVisible] = useState(false);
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
        <View style={styles.selectorWrapper}>
          <AppText weight="medium" size={12} color={brand.text}>
            Fakultas
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih Fakultas"
            disabled={loading}
            onPress={() => setFacultyModalVisible(true)}
            style={({ pressed }) => [styles.selector, pressed && styles.selectorPressed]}>
            <AppText
              size={14}
              color={faculty ? brand.black : brand.gray}
              numberOfLines={1}
              style={styles.selectorText}>
              {faculty || 'Pilih Fakultas'}
            </AppText>
            <Ionicons name="chevron-down" size={18} color={brand.gray} />
          </Pressable>
        </View>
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

      <Modal
        visible={facultyModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFacultyModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <View style={styles.modalHeader}>
              <AppText weight="bold" size={16} color={brand.text}>
                Pilih Fakultas
              </AppText>
              <Button
                label="Tutup"
                variant="outline"
                height={36}
                fontSize={13}
                onPress={() => setFacultyModalVisible(false)}
              />
            </View>
            <FlatList
              data={UNPAD_FACULTIES}
              keyExtractor={(item) => item}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.facultyList}
              renderItem={({ item }) => {
                const selected = faculty === item;
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setFaculty(item);
                      setFacultyModalVisible(false);
                    }}
                    style={[
                      styles.facultyOption,
                      selected ? styles.facultyOptionSelected : styles.facultyOptionUnselected,
                    ]}>
                    <AppText
                      weight={selected ? 'semibold' : 'regular'}
                      size={14}
                      color={selected ? brand.primary : brand.text}
                      style={styles.facultyOptionText}>
                      {item}
                    </AppText>
                    {selected ? (
                      <Ionicons name="checkmark" size={20} color={brand.primary} />
                    ) : null}
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 12 },
  actions: { gap: 12 },
  selectorWrapper: { gap: 6 },
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
    borderWidth: 1,
    borderColor: brand.border,
    borderRadius: 8,
    backgroundColor: brand.white,
    paddingHorizontal: 12,
    gap: 8,
  },
  selectorPressed: { opacity: 0.85 },
  selectorText: { flex: 1 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 10, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: brand.cream,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: brand.border,
    paddingHorizontal: 16,
    paddingTop: 16,
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  facultyList: {
    gap: 8,
    paddingBottom: 12,
  },
  facultyOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  facultyOptionSelected: {
    backgroundColor: brand.softGreen,
    borderColor: brand.primary,
  },
  facultyOptionUnselected: {
    backgroundColor: brand.white,
    borderColor: brand.border,
  },
  facultyOptionText: {
    flex: 1,
  },
});
