/**
 * Opening hours are "HH:MM-HH:MM" in Indian time, and may wrap past midnight
 * ("18:00-02:00"). A restaurant takes orders only when the dataset's is_open
 * flag is true AND the current IST time is inside its hours.
 */
const IST_OFFSET_MINUTES = 330;

export function parseHours(spec: string): { open: number; close: number } | null {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(spec.trim());
  if (!m) return null;
  const open = Number(m[1]) * 60 + Number(m[2]);
  const close = Number(m[3]) * 60 + Number(m[4]);
  return { open, close };
}

export function istMinuteOfDay(now: Date): number {
  return (Math.floor(now.getTime() / 60_000) + IST_OFFSET_MINUTES) % 1440;
}

export function withinHours(spec: string, now: Date): boolean {
  const h = parseHours(spec);
  if (!h) return false; // unparseable hours: fail closed
  const t = istMinuteOfDay(now);
  if (h.open === h.close) return true; // 24h
  return h.open < h.close ? t >= h.open && t < h.close : t >= h.open || t < h.close;
}

export type OpenState = { open: true } | { open: false; reason: "CLOSED_TODAY" | "OUTSIDE_HOURS"; opensAt?: string };

export function openState(r: { isOpen: boolean; openHours: string }, now: Date = new Date()): OpenState {
  if (!r.isOpen) return { open: false, reason: "CLOSED_TODAY" };
  if (!withinHours(r.openHours, now)) return { open: false, reason: "OUTSIDE_HOURS", opensAt: r.openHours.split("-")[0]?.trim() };
  return { open: true };
}
