const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toDhakaDate(utcIso: string): Date | null {
  const ms = Date.parse(utcIso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + DHAKA_OFFSET_MS);
}

/**
 * Formats a UTC ISO timestamp in Dhaka time (UTC+6) with date, e.g. "2 Dec, 00:00 Dhaka".
 */
export function formatDhakaDateTime(utcIso?: string | null): string {
  if (!utcIso) return "Unknown time";
  const d = toDhakaDate(utcIso);
  if (!d) return "Unknown time";
  const day = d.getUTCDate();
  const month = MONTHS[d.getUTCMonth()];
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  return `${day} ${month}, ${hh}:${mm} Dhaka`;
}

/**
 * Formats only the time in Dhaka (UTC+6), e.g. "20:32".
 */
export function formatDhakaTimeOnly(utcIso?: string | null): string {
  if (!utcIso) return "--:--";
  const d = toDhakaDate(utcIso);
  if (!d) return "--:--";
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/**
 * Formats UTC ISO for hover tooltips, e.g. "2025-12-01 14:32 UTC".
 */
export function formatUtcTooltip(utcIso?: string | null): string {
  if (!utcIso) return "UTC time unavailable";
  const ms = Date.parse(utcIso);
  if (Number.isNaN(ms)) return "UTC time unavailable";
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const min = pad2(d.getUTCMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

/**
 * Computes a relative label such as "4 h ago" strictly against the simulated clock.
 */
export function formatRelativeToSimClock(
  utcIso?: string | null,
  simClockUtc?: string | null
): string {
  if (!utcIso || !simClockUtc) return "";
  const target = Date.parse(utcIso);
  const now = Date.parse(simClockUtc);
  if (Number.isNaN(target) || Number.isNaN(now)) return "";
  const diffMin = Math.round((now - target) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 48) return `${diffHours} h ago`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays} d ago`;
}


const consoleTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const plotDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short" });

export function formatConsoleTime(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? consoleTime.format(ms) : "Unknown time";
}

export function formatPlotDate(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? plotDate.format(ms) : "";
}
