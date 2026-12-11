import type { PaymentMethod } from '@/types/database';

export const IST_TIMEZONE = 'Asia/Kolkata';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrCompactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatINR(amount: number | string | null | undefined, compact = false): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  return compact ? inrCompactFormatter.format(num) : inrFormatter.format(num);
}

/**
 * Compact INR formatting for tight chart Y-axis ticks (e.g. ₹1.2L, ₹45k).
 */
export function formatCompactINR(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return '₹0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${sign}₹${Math.round(abs)}`;
}

export function truncateChartLabel(value: string | null | undefined, maxLen = 14): string {
  const s = String(value ?? '').trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

/**
 * Formats an amount for PDF/tabular ASCII-safe rendering when embedded fonts lack ₹ glyph.
 */
export function formatINRPlain(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return 'INR 0.00';
  return `INR ${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num)}`;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata for a given Date.
 */
export function toISTDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatISTDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  // Handle YYYY-MM-DD safely without timezone shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, d));
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'UTC',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(utcDate);
  }
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(dateStr));
}

export function formatISTDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(dateStr));
}

export function formatISTTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(dateStr));
}

export function formatWorkedMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes < 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(R * c);
}

export interface BrowserGpsReading {
  lat: number;
  lng: number;
  accuracy: number;
  capturedAt: number;
}

/** Capture browser GPS with automatic standard-accuracy fallback on timeout/unavailable. */
export async function requestBrowserLocation(): Promise<BrowserGpsReading> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('GPS location is not supported on this browser or device.');
  }

  const getPosition = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });

  try {
    const pos = await getPosition({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      capturedAt: Date.now(),
    };
  } catch (err) {
    const code = (err as { code?: number } | null)?.code;
    // Code 2 = POSITION_UNAVAILABLE, Code 3 = TIMEOUT — fallback to network/Wi-Fi geolocation
    if (code === 2 || code === 3) {
      try {
        const fallbackPos = await getPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 30000,
        });
        return {
          lat: fallbackPos.coords.latitude,
          lng: fallbackPos.coords.longitude,
          accuracy: fallbackPos.coords.accuracy,
          capturedAt: Date.now(),
        };
      } catch (fallbackErr) {
        const msg = (fallbackErr as { message?: string } | null)?.message;
        throw new Error(msg || 'Unable to acquire GPS location. Please move to an open area and try again.');
      }
    }
    const msg = (err as { message?: string } | null)?.message;
    throw new Error(msg || 'Location permission denied. Enable GPS to continue.');
  }
}

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'thisWeek'
  | 'last7'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'thisFinancialYear'
  | 'lastFinancialYear'
  | 'custom';

export function getFinancialYearStartYear(referenceDate: Date = new Date()): number {
  const today = toISTDateString(referenceDate);
  const [y, m] = today.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}

export function formatFinancialYearShortLabel(fyStartYear: number): string {
  const nextSuffix = String((fyStartYear + 1) % 100).padStart(2, '0');
  return `FY ${fyStartYear}-${nextSuffix}`;
}

export function formatFinancialYearLabel(fyStartYear: number): string {
  return `${formatFinancialYearShortLabel(fyStartYear)} (Apr ${fyStartYear} – Mar ${fyStartYear + 1})`;
}

export function getFinancialYearRange(
  fyStartYear: number,
  referenceDate: Date = new Date(),
  capAtToday = false,
): { startDate: string; endDate: string; label: string; shortLabel: string } {
  const startDate = `${String(fyStartYear).padStart(4, '0')}-04-01`;
  const fyEnd = `${String(fyStartYear + 1).padStart(4, '0')}-03-31`;
  const today = toISTDateString(referenceDate);
  const endDate = capAtToday && today >= startDate && today < fyEnd ? today : fyEnd;

  return {
    startDate,
    endDate,
    label: formatFinancialYearLabel(fyStartYear),
    shortLabel: formatFinancialYearShortLabel(fyStartYear),
  };
}

export function getRecentFinancialYears(
  count = 5,
  referenceDate: Date = new Date(),
): Array<{
  startYear: number;
  label: string;
  shortLabel: string;
  startDate: string;
  endDate: string;
}> {
  const currentStartYear = getFinancialYearStartYear(referenceDate);
  return Array.from({ length: count }, (_, idx) => {
    const startYear = currentStartYear - idx;
    const range = getFinancialYearRange(startYear, referenceDate, idx === 0);
    return { startYear, ...range };
  });
}

export interface FinancialQuarterSummary {
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  label: string;
  income: number;
  expenses: number;
  profit: number;
  count: number;
}

export function buildFinancialYearQuarters(
  fyStartYear: number,
  monthly: Array<{
    month: string;
    income: number;
    expenses: number;
    profit: number;
    count: number;
  }>,
): FinancialQuarterSummary[] {
  const quarters: FinancialQuarterSummary[] = [
    { quarter: 'Q1', label: `Q1 (Apr–Jun ${fyStartYear})`, income: 0, expenses: 0, profit: 0, count: 0 },
    { quarter: 'Q2', label: `Q2 (Jul–Sep ${fyStartYear})`, income: 0, expenses: 0, profit: 0, count: 0 },
    { quarter: 'Q3', label: `Q3 (Oct–Dec ${fyStartYear})`, income: 0, expenses: 0, profit: 0, count: 0 },
    { quarter: 'Q4', label: `Q4 (Jan–Mar ${fyStartYear + 1})`, income: 0, expenses: 0, profit: 0, count: 0 },
  ];

  for (const row of monthly) {
    const [yrStr, moStr] = row.month.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    let qIdx = -1;
    if (yr === fyStartYear && mo >= 4 && mo <= 6) qIdx = 0;
    else if (yr === fyStartYear && mo >= 7 && mo <= 9) qIdx = 1;
    else if (yr === fyStartYear && mo >= 10 && mo <= 12) qIdx = 2;
    else if (yr === fyStartYear + 1 && mo >= 1 && mo <= 3) qIdx = 3;

    if (qIdx >= 0) {
      const target = quarters[qIdx];
      target.income = Number((target.income + Number(row.income || 0)).toFixed(2));
      target.expenses = Number((target.expenses + Number(row.expenses || 0)).toFixed(2));
      target.profit = Number((target.profit + Number(row.profit || 0)).toFixed(2));
      target.count += Number(row.count || 0);
    }
  }

  return quarters;
}

function shiftISTDate(baseDateStr: string, deltaDays: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getPresetDateRange(
  preset: DatePreset,
  referenceDate: Date = new Date(),
): { startDate: string; endDate: string } {
  const today = toISTDateString(referenceDate);
  const [y, m] = today.split('-').map(Number);

  switch (preset) {
    case 'today':
      return { startDate: today, endDate: today };
    case 'yesterday': {
      const yest = shiftISTDate(today, -1);
      return { startDate: yest, endDate: yest };
    }
    case 'thisWeek': {
      const [ty, tm, td] = today.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(ty, tm - 1, td)).getUTCDay(); // 0=Sun..6=Sat
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      return { startDate: shiftISTDate(today, mondayOffset), endDate: today };
    }
    case 'last7':
      return { startDate: shiftISTDate(today, -6), endDate: today };
    case 'thisMonth': {
      const start = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
      return { startDate: start, endDate: today };
    }
    case 'lastMonth': {
      const prevMonthEnd = new Date(Date.UTC(y, m - 1, 0));
      const py = prevMonthEnd.getUTCFullYear();
      const pm = prevMonthEnd.getUTCMonth() + 1;
      const start = `${String(py).padStart(4, '0')}-${String(pm).padStart(2, '0')}-01`;
      const end = prevMonthEnd.toISOString().slice(0, 10);
      return { startDate: start, endDate: end };
    }
    case 'thisYear':
      return { startDate: `${String(y).padStart(4, '0')}-01-01`, endDate: today };
    case 'thisFinancialYear': {
      const fyStart = getFinancialYearStartYear(referenceDate);
      const { startDate, endDate } = getFinancialYearRange(fyStart, referenceDate, true);
      return { startDate, endDate };
    }
    case 'lastFinancialYear': {
      const prevFyStart = getFinancialYearStartYear(referenceDate) - 1;
      const { startDate, endDate } = getFinancialYearRange(prevFyStart, referenceDate, false);
      return { startDate, endDate };
    }
    case 'custom':
    default:
      return { startDate: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`, endDate: today };
  }
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank Transfer',
  OTHER: 'Other',
};

export function formatPaymentMethod(method: string): string {
  return PAYMENT_METHOD_LABELS[method as PaymentMethod] ?? method;
}

export function calculateCashClosing(
  openingCashBalance: number,
  totalCashIncome: number,
  totalCashExpenses: number,
  actualCashAvailable: number,
) {
  const expectedClosingCash = Number(
    (openingCashBalance + totalCashIncome - totalCashExpenses).toFixed(2),
  );
  const cashDifference = Number((actualCashAvailable - expectedClosingCash).toFixed(2));
  const varianceStatus: 'MATCHED' | 'SHORTAGE' | 'EXCESS' =
    Math.abs(cashDifference) < 0.01 ? 'MATCHED' : cashDifference < 0 ? 'SHORTAGE' : 'EXCESS';

  return {
    expectedClosingCash,
    cashDifference,
    varianceStatus,
  };
}

/**
 * Normalizes a phone number into a canonical lookup key (strips non-digits,
 * drops leading '91' on 12-digit numbers and leading '0' on 11-digit numbers).
 * Returns null if fewer than 10 digits remain.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length < 10) return null;
  return digits;
}
