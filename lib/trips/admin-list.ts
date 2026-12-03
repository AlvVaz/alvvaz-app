import type { Prisma } from "@prisma/client";

export type TripIndexRow = {
  id: string;
  departureDate: string | null;
  returnDate: string | null;
  createdAt: Date;
};

export type CompletedTripMonthGroup = {
  key: string;
  year: number;
  month: number;
  label: string;
  count: number;
};

const monthFormatter = new Intl.DateTimeFormat("es-MX", {
  month: "long",
  year: "numeric",
});

export function toDateOnly(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Business runs on San Luis Potosí time (Central Mexico, no DST). Using it for
// "today" keeps local, the Vercel server (UTC) and every browser in agreement.
const BUSINESS_TIME_ZONE = "America/Mexico_City";

export function getBusinessToday(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

// A trip counts as completed from noon (business time) on its return day.
// Shifting "now" back 12 hours turns that into a plain date compare: before
// noon this is yesterday, from noon on it is today.
const TRIP_COMPLETION_HOUR = 12;

export function getTripsCompletedThrough(date = new Date()) {
  return getBusinessToday(new Date(date.getTime() - TRIP_COMPLETION_HOUR * 60 * 60 * 1000));
}

// Trip dates are stored as "YYYY-MM-DD" text. Read year/month straight from the
// text: new Date("2026-11-01") is UTC midnight, which is still Oct 31 in any
// timezone behind UTC. createdAt is a real timestamp, so it uses business time.
function getTripYearMonth(trip: {
  departureDate: string | null;
  returnDate: string | null;
  createdAt: Date | string;
}) {
  const base = trip.departureDate || trip.returnDate || trip.createdAt;
  if (!base) return null;

  const dateOnly = typeof base === "string" ? /^(\d{4})-(\d{2})-\d{2}$/.exec(base) : null;
  if (dateOnly) {
    return { year: Number(dateOnly[1]), month: Number(dateOnly[2]) };
  }

  const date = new Date(base);
  if (Number.isNaN(date.getTime())) return null;
  const [year, month] = getBusinessToday(date).split("-");
  return { year: Number(year), month: Number(month) };
}

export function getTripYear(trip: {
  departureDate: string | null;
  returnDate: string | null;
  createdAt: Date | string;
}) {
  return getTripYearMonth(trip)?.year ?? null;
}

export function getTripMonthKey(trip: {
  departureDate: string | null;
  returnDate: string | null;
  createdAt: Date | string;
}) {
  const parts = getTripYearMonth(trip);
  if (!parts) return null;
  const { year, month } = parts;
  return {
    key: `${year}-${String(month).padStart(2, "0")}`,
    year,
    month,
    // Local date on purpose: the formatter reads it back in the same timezone.
    label: monthFormatter.format(new Date(year, month - 1, 1)),
  };
}

export function getTripYearWhere(year: number): Prisma.TripWhereInput {
  const selectedYear = String(year);
  const start = new Date(year, 0, 1);
  const end = new Date(year + 1, 0, 1);
  return {
    OR: [
      { departureDate: { startsWith: selectedYear } },
      { returnDate: { startsWith: selectedYear } },
      { createdAt: { gte: start, lt: end } },
    ],
  };
}

export function getUpcomingTripWhere(
  completedThrough = getTripsCompletedThrough()
): Prisma.TripWhereInput {
  return {
    OR: [{ returnDate: null }, { returnDate: { gt: completedThrough } }],
  };
}

export function getCompletedTripWhere(
  completedThrough = getTripsCompletedThrough()
): Prisma.TripWhereInput {
  return { returnDate: { lte: completedThrough } };
}

export function buildCompletedTripMonthGroups(rows: TripIndexRow[]) {
  const groups = new Map<string, CompletedTripMonthGroup>();

  for (const row of rows) {
    const month = getTripMonthKey(row);
    if (!month) continue;
    const current = groups.get(month.key);
    groups.set(month.key, {
      ...month,
      count: (current?.count ?? 0) + 1,
    });
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return b.month - a.month;
  });
}
