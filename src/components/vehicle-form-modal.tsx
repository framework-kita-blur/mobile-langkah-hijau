import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { TextField } from '@/components/text-field';
import { brand } from '@/constants/brand';
import { calculateEmissionMultiplier } from '@/features/tracking/emission';
import { formatDecimal } from '@/lib/format';
import {
  FUEL_TYPE_OPTIONS,
  VEHICLE_TYPE_OPTIONS,
  type FuelType,
  type Vehicle,
  type VehicleInput,
  type VehicleType,
} from '@/types/vehicle';

export type VehicleFormModalProps = {
  visible: boolean;
  initialVehicle: Vehicle | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: VehicleInput) => Promise<void> | void;
};

function defaultCcForType(type: VehicleType): string {
  return type === 'Car' ? '1500' : '150';
}

export function VehicleFormModal({
  visible,
  initialVehicle,
  saving,
  onClose,
  onSubmit,
}: VehicleFormModalProps) {
  const handleRequestClose = () => {
    if (saving) return;
    onClose();
  };

  const formKey = initialVehicle
    ? `${initialVehicle.id}:${initialVehicle.name}:${initialVehicle.type}:${initialVehicle.engineCapacity}:${initialVehicle.fuelType}`
    : 'create';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleRequestClose}>
      <View style={styles.backdrop}>
        {visible ? (
          <VehicleFormContent
            key={formKey}
            initialVehicle={initialVehicle}
            saving={saving}
            onClose={handleRequestClose}
            onSubmit={onSubmit}
          />
        ) : null}
      </View>
    </Modal>
  );
}

function VehicleFormContent({
  initialVehicle,
  saving,
  onClose,
  onSubmit,
}: Omit<VehicleFormModalProps, 'visible'>) {
  const insets = useSafeAreaInsets();
  const isEditing = initialVehicle !== null;

  const [name, setName] = useState(() => initialVehicle?.name ?? '');
  const [type, setType] = useState<VehicleType>(() => initialVehicle?.type ?? 'Motorcycle');
  const [engineCapacityText, setEngineCapacityText] = useState(() =>
    initialVehicle ? String(initialVehicle.engineCapacity) : '150',
  );
  const [fuelType, setFuelType] = useState<FuelType>(
    () => initialVehicle?.fuelType ?? 'Gasoline_90',
  );

  const parsedCc = useMemo(() => {
    const trimmed = engineCapacityText.trim();
    if (!/^\d+$/.test(trimmed)) return 0;
    return Number(trimmed);
  }, [engineCapacityText]);

  const previewMultiplier = useMemo(
    () =>
      calculateEmissionMultiplier({
        type,
        engineCapacity: parsedCc > 0 ? parsedCc : type === 'Car' ? 1500 : 150,
        fuelType,
      }),
    [type, parsedCc, fuelType],
  );

  const handleSelectType = (nextType: VehicleType) => {
    setType(nextType);
    if (!isEditing) {
      const trimmed = engineCapacityText.trim();
      if (trimmed === '150' || trimmed === '1500' || trimmed === '') {
        setEngineCapacityText(defaultCcForType(nextType));
      }
    }
  };

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      Alert.alert('Nama kendaraan kosong', 'Masukkan nama kendaraan terlebih dahulu.');
      return;
    }
    if (trimmedName.length > 255) {
      Alert.alert('Nama terlalu panjang', 'Nama kendaraan maksimal 255 karakter.');
      return;
    }

    const trimmedCc = engineCapacityText.trim();
    const cc = /^\d+$/.test(trimmedCc) ? Number(trimmedCc) : Number.NaN;
    if (!Number.isInteger(cc) || cc <= 0 || cc > 10000) {
      Alert.alert(
        'Kapasitas mesin tidak valid',
        'Masukkan kapasitas mesin (CC) berupa bilangan bulat positif antara 1 hingga 10.000.',
      );
      return;
    }

    await onSubmit({
      name: trimmedName,
      type,
      engineCapacity: cc,
      fuelType,
    });
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardView}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={styles.header}>
          <AppText weight="bold" size={16} color={brand.text}>
            {isEditing ? 'Edit Kendaraan' : 'Tambah Kendaraan'}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tutup"
            disabled={saving}
            onPress={onClose}
            style={styles.closeButton}>
            <Ionicons name="close" size={22} color={brand.grayDark} />
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          <TextField
            label="Nama Kendaraan"
            placeholder="Contoh: Honda Beat / Toyota Avanza"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            maxLength={255}
            editable={!saving}
          />

          <View style={styles.fieldGroup}>
            <AppText weight="medium" size={12} color={brand.text}>
              Jenis Kendaraan
            </AppText>
            <View style={styles.segmentRow}>
              {VEHICLE_TYPE_OPTIONS.map((option) => {
                const selected = type === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => handleSelectType(option.value)}
                    style={[
                      styles.segmentItem,
                      selected ? styles.segmentSelected : styles.segmentUnselected,
                    ]}>
                    <MaterialCommunityIcons
                      name={option.value === 'Car' ? 'car' : 'motorbike'}
                      size={20}
                      color={selected ? brand.primary : brand.grayDark}
                    />
                    <AppText
                      weight={selected ? 'semibold' : 'medium'}
                      size={13}
                      color={selected ? brand.primary : brand.text}>
                      {option.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <TextField
              label="Kapasitas Mesin (CC)"
              placeholder={type === 'Car' ? 'Contoh: 1500' : 'Contoh: 150'}
              value={engineCapacityText}
              onChangeText={setEngineCapacityText}
              keyboardType="number-pad"
              maxLength={5}
              editable={!saving}
            />
            {fuelType === 'Electric' ? (
              <AppText size={11} color={brand.gray}>
                Untuk kendaraan listrik, isi kapasitas/setara CC dengan bilangan bulat positif
                (mis. 100 atau 150) sesuai ketentuan server.
              </AppText>
            ) : null}
          </View>

          <View style={styles.fieldGroup}>
            <AppText weight="medium" size={12} color={brand.text}>
              Jenis Bahan Bakar
            </AppText>
            <View style={styles.fuelList}>
              {FUEL_TYPE_OPTIONS.map((option) => {
                const selected = fuelType === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => setFuelType(option.value)}
                    style={[
                      styles.fuelRow,
                      selected ? styles.fuelSelected : styles.fuelUnselected,
                    ]}>
                    <AppText
                      weight={selected ? 'semibold' : 'regular'}
                      size={13}
                      color={selected ? brand.primary : brand.text}
                      style={styles.fuelLabel}>
                      {option.label}
                    </AppText>
                    <Ionicons
                      name={selected ? 'radio-button-on' : 'radio-button-off'}
                      size={18}
                      color={selected ? brand.primary : brand.gray}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <Card variant="tinted" style={styles.previewCard}>
            <AppText weight="medium" size={12} color={brand.primary}>
              Perkiraan Faktor Emisi
            </AppText>
            <AppText weight="bold" size={18} color={brand.primary}>
              {formatDecimal(previewMultiplier, 4)} kg CO2e/km
            </AppText>
          </Card>
        </ScrollView>

        <View style={styles.footer}>
          <Button
            label="Batal"
            variant="outline"
            disabled={saving}
            onPress={onClose}
            style={styles.footerButton}
          />
          <Button
            label="Simpan"
            loading={saving}
            onPress={() => void handleSubmit()}
            style={styles.footerButton}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 10, 0.45)',
    justifyContent: 'flex-end',
  },
  keyboardView: {
    maxHeight: '90%',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: brand.cream,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: brand.border,
    paddingHorizontal: 16,
    paddingTop: 16,
    maxHeight: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  closeButton: {
    padding: 4,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 12,
  },
  fieldGroup: {
    gap: 6,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 10,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  segmentSelected: {
    backgroundColor: brand.softGreen,
    borderColor: brand.primary,
  },
  segmentUnselected: {
    backgroundColor: brand.white,
    borderColor: brand.border,
  },
  fuelList: {
    gap: 8,
  },
  fuelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 42,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  fuelSelected: {
    backgroundColor: brand.softGreen,
    borderColor: brand.primary,
  },
  fuelUnselected: {
    backgroundColor: brand.white,
    borderColor: brand.border,
  },
  fuelLabel: {
    flex: 1,
  },
  previewCard: {
    padding: 12,
    gap: 4,
    alignItems: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: brand.border,
  },
  footerButton: {
    flex: 1,
  },
});
