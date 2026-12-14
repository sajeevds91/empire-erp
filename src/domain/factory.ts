/*
 * The factory floor's day. A machine runs a day shift and, when the plan
 * needs more than half its hours, a night shift too. Each shift it runs
 * needs the machine's crew.
 */

export function shiftsFor(hoursToday: number, hoursPerDay: number): 0 | 1 | 2 {
  if (!(hoursToday > 0)) return 0;
  return hoursToday <= hoursPerDay / 2 + 1e-9 ? 1 : 2;
}

export function crewFor(m: { crewSize: number; hoursToday: number; hoursPerDay: number }) {
  const shifts = shiftsFor(m.hoursToday, m.hoursPerDay);
  return { shifts, perShift: m.crewSize, total: shifts * m.crewSize };
}

export const MAX_CREW = 30;
