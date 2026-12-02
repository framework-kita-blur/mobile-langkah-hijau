import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { BackHeader } from '@/components/back-header';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TextField } from '@/components/text-field';
import { brand } from '@/constants/brand';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { changePassword } from '@/services/auth-service';

export default function ProfileScreen() {
  const { user } = useAuth();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const onSavePassword = async () => {
    if (!oldPassword || !newPassword) {
      Alert.alert('Data belum lengkap', 'Isi kata sandi lama dan kata sandi baru.');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert('Kata sandi terlalu pendek', 'Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword === oldPassword) {
      Alert.alert(
        'Kata sandi tidak berubah',
        'Kata sandi baru harus berbeda dari kata sandi lama.',
      );
      return;
    }

    setSaving(true);
    try {
      await changePassword(oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      Alert.alert('Berhasil', 'Kata sandi berhasil diperbarui.');
    } catch (error) {
      Alert.alert(
        'Gagal mengganti kata sandi',
        error instanceof ApiError ? error.message : 'Terjadi kesalahan. Coba lagi.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <BackHeader title="Profil" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.avatar}>
          <Ionicons name="person-outline" size={36} color={brand.gray} />
        </View>

        {/* TODO: backend belum menyediakan endpoint ubah profil. */}
        <Card style={styles.card}>
          <TextField height={40} value={user?.name || '-'} editable={false} />
          <TextField height={40} value={user?.email || '-'} editable={false} />
          <TextField height={40} value={user?.npm || '-'} editable={false} />
          <TextField height={40} value={user?.faculty || '-'} editable={false} />
        </Card>

        <Card style={styles.card}>
          <AppText weight="semibold" size={14} color={brand.primaryDark}>
            Ubah kata sandi
          </AppText>
          <TextField
            height={40}
            placeholder="Kata Sandi Lama"
            value={oldPassword}
            onChangeText={setOldPassword}
            secureTextEntry
          />
          <TextField
            height={40}
            placeholder="Kata Sandi Baru"
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
          />
          <Button label="Simpan Perubahan" height={40} loading={saving} onPress={onSavePassword} />
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: brand.cream },
  content: { padding: 16, gap: 16 },
  avatar: {
    alignSelf: 'center',
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: brand.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { padding: 16, gap: 12 },
});
