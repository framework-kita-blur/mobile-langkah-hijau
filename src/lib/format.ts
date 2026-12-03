const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Label tanggal lokal, mis. "Selasa, 20 Okt 2026". */
export function formatDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** Kunci pengelompokan berdasarkan tanggal lokal perangkat. */
export function localDateKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Angka untuk tampilan, maksimal dua desimal dan tanpa nol di belakang. */
export function formatDecimal(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(maxDecimals).replace(/\.?0+$/, '');
}

/** Format kategori emisi untuk UI, mis. "Scope_3" -> "Scope 3". */
export function formatEmissionCategory(category: string | null | undefined): string {
  const trimmed = category?.trim();
  if (!trimmed) return 'Scope 3';
  return trimmed.replace(/_/g, ' ');
}
