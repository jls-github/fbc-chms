import type { PersonRef } from "@shared/schemas";

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

export const initials = (p: { firstName: string; lastName: string }) =>
  `${p.firstName[0] ?? ""}${p.lastName[0] ?? ""}`.toUpperCase();

/** Parses a YYYY-MM-DD date as a local calendar day (no timezone shift). */
export const parseDay = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};

export const formatDay = (iso: string | null, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) =>
  iso ? parseDay(iso).toLocaleDateString(undefined, opts) : "";

export const formatShortDay = (iso: string) => formatDay(iso, { month: "short", day: "numeric" });

export function age(birthdate: string | null, today = new Date()): number | null {
  if (!birthdate) return null;
  const b = parseDay(birthdate);
  let years = today.getFullYear() - b.getFullYear();
  if (today.getMonth() < b.getMonth() || (today.getMonth() === b.getMonth() && today.getDate() < b.getDate())) years--;
  return years;
}

export const relativeDays = (iso: string) => {
  const days = Math.round((parseDay(iso).getTime() - parseDay(new Date().toLocaleDateString("en-CA")).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
};

export const todayIso = () => new Date().toLocaleDateString("en-CA");

export const sortByName = <T extends Pick<PersonRef, "firstName" | "lastName">>(list: T[]) =>
  [...list].sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));

export const pluralize = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 yrs", or "14 mos" for kids under 2 — how kids' ministry talks about age. */
export function ageLabel(birthdate: string | null, today = new Date()): string | null {
  if (!birthdate) return null;
  const b = parseDay(birthdate);
  let months = (today.getFullYear() - b.getFullYear()) * 12 + today.getMonth() - b.getMonth();
  if (today.getDate() < b.getDate()) months--;
  if (months < 0) return null;
  if (months < 24) return `${months} ${months === 1 ? "mo" : "mos"}`;
  const years = Math.floor(months / 12);
  return `${years} yrs`;
}

export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** "Last week", "3 weeks ago", "5 months ago" for a past YYYY-MM-DD. */
export function sinceLabel(iso: string) {
  const days = Math.round((parseDay(todayIso()).getTime() - parseDay(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days < 7) return days === 1 ? "Yesterday" : `${days} days ago`;
  if (days < 14) return "Last week";
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return formatDay(iso, { month: "short", year: "numeric" });
}

/** "10:30 AM" from an HH:MM church-local time. */
export function formatClock(hhmm: string | null) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Adds minutes to an HH:MM time. */
export function addMinutes(hhmm: string, minutes: number) {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** "6:07" from a length in seconds. */
export const formatLength = (seconds: number | null | undefined) =>
  seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";

/** Seconds from "6:07" or "6" (minutes); null when blank, NaN when unreadable. */
export function parseLength(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{1,3})(?::(\d{1,2}))?$/.exec(t);
  if (!m || (m[2] !== undefined && Number(m[2]) > 59)) return Number.NaN;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}
