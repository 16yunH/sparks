const JULIAN_DATE_UNIX_EPOCH = 2440587.5;
const SECONDS_PER_DAY = 86400;
const TT_MINUS_TAI_SECONDS = 32.184;

export const J2000_JULIAN_DATE = 2451545.0;

interface LeapSecondEntry {
  effectiveUtcUnixSeconds: number;
  taiMinusUtcSeconds: number;
}

const LEAP_SECONDS: LeapSecondEntry[] = [
  { effectiveUtcUnixSeconds: Date.parse("1972-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 10 },
  { effectiveUtcUnixSeconds: Date.parse("1972-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 11 },
  { effectiveUtcUnixSeconds: Date.parse("1973-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 12 },
  { effectiveUtcUnixSeconds: Date.parse("1974-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 13 },
  { effectiveUtcUnixSeconds: Date.parse("1975-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 14 },
  { effectiveUtcUnixSeconds: Date.parse("1976-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 15 },
  { effectiveUtcUnixSeconds: Date.parse("1977-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 16 },
  { effectiveUtcUnixSeconds: Date.parse("1978-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 17 },
  { effectiveUtcUnixSeconds: Date.parse("1979-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 18 },
  { effectiveUtcUnixSeconds: Date.parse("1980-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 19 },
  { effectiveUtcUnixSeconds: Date.parse("1981-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 20 },
  { effectiveUtcUnixSeconds: Date.parse("1982-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 21 },
  { effectiveUtcUnixSeconds: Date.parse("1983-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 22 },
  { effectiveUtcUnixSeconds: Date.parse("1985-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 23 },
  { effectiveUtcUnixSeconds: Date.parse("1988-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 24 },
  { effectiveUtcUnixSeconds: Date.parse("1990-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 25 },
  { effectiveUtcUnixSeconds: Date.parse("1991-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 26 },
  { effectiveUtcUnixSeconds: Date.parse("1992-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 27 },
  { effectiveUtcUnixSeconds: Date.parse("1993-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 28 },
  { effectiveUtcUnixSeconds: Date.parse("1994-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 29 },
  { effectiveUtcUnixSeconds: Date.parse("1996-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 30 },
  { effectiveUtcUnixSeconds: Date.parse("1997-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 31 },
  { effectiveUtcUnixSeconds: Date.parse("1999-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 32 },
  { effectiveUtcUnixSeconds: Date.parse("2006-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 33 },
  { effectiveUtcUnixSeconds: Date.parse("2009-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 34 },
  { effectiveUtcUnixSeconds: Date.parse("2012-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 35 },
  { effectiveUtcUnixSeconds: Date.parse("2015-07-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 36 },
  { effectiveUtcUnixSeconds: Date.parse("2017-01-01T00:00:00Z") / 1000, taiMinusUtcSeconds: 37 }
];

export function getTaiMinusUtcForUtcUnixSeconds(utcUnixSeconds: number): number {
  for (let index = LEAP_SECONDS.length - 1; index >= 0; index -= 1) {
    const entry = LEAP_SECONDS[index];
    if (utcUnixSeconds >= entry.effectiveUtcUnixSeconds) {
      return entry.taiMinusUtcSeconds;
    }
  }

  return LEAP_SECONDS[0].taiMinusUtcSeconds;
}

export function utcToTaiUnixSeconds(utcUnixSeconds: number): number {
  return utcUnixSeconds + getTaiMinusUtcForUtcUnixSeconds(utcUnixSeconds);
}

export function taiToUtcUnixSeconds(taiUnixSeconds: number): number {
  let utcGuess = taiUnixSeconds - LEAP_SECONDS[LEAP_SECONDS.length - 1].taiMinusUtcSeconds;

  for (let iteration = 0; iteration < 3; iteration += 1) {
    utcGuess = taiUnixSeconds - getTaiMinusUtcForUtcUnixSeconds(utcGuess);
  }

  return utcGuess;
}

export function taiToTtUnixSeconds(taiUnixSeconds: number): number {
  return taiUnixSeconds + TT_MINUS_TAI_SECONDS;
}

export function ttToTaiUnixSeconds(ttUnixSeconds: number): number {
  return ttUnixSeconds - TT_MINUS_TAI_SECONDS;
}

function tdbMinusTtApproxSeconds(ttUnixSeconds: number): number {
  const julianDateTt = unixSecondsToJulianDate(ttUnixSeconds);
  const meanAnomalyDegrees = 357.53 + 0.9856003 * (julianDateTt - J2000_JULIAN_DATE);
  const meanAnomalyRadians = (meanAnomalyDegrees * Math.PI) / 180;
  return 0.001657 * Math.sin(meanAnomalyRadians) + 0.00001385 * Math.sin(2 * meanAnomalyRadians);
}

export function ttToTdbUnixSeconds(ttUnixSeconds: number): number {
  return ttUnixSeconds + tdbMinusTtApproxSeconds(ttUnixSeconds);
}

export function tdbToTtUnixSeconds(tdbUnixSeconds: number): number {
  let ttGuess = tdbUnixSeconds;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    ttGuess = tdbUnixSeconds - tdbMinusTtApproxSeconds(ttGuess);
  }

  return ttGuess;
}

export function unixSecondsToJulianDate(unixSeconds: number): number {
  return JULIAN_DATE_UNIX_EPOCH + unixSeconds / SECONDS_PER_DAY;
}

export function julianDateToUnixSeconds(julianDate: number): number {
  return (julianDate - JULIAN_DATE_UNIX_EPOCH) * SECONDS_PER_DAY;
}

export function utcDateToTtSecondsSinceJ2000(utcDate: Date): number {
  const utcUnixSeconds = utcDate.getTime() / 1000;
  const taiUnixSeconds = utcToTaiUnixSeconds(utcUnixSeconds);
  const ttUnixSeconds = taiToTtUnixSeconds(taiUnixSeconds);
  return (unixSecondsToJulianDate(ttUnixSeconds) - J2000_JULIAN_DATE) * SECONDS_PER_DAY;
}

export function utcDateToTdbSecondsSinceJ2000(utcDate: Date): number {
  const ttSecondsSinceJ2000 = utcDateToTtSecondsSinceJ2000(utcDate);
  const ttUnixSeconds = julianDateToUnixSeconds(J2000_JULIAN_DATE + ttSecondsSinceJ2000 / SECONDS_PER_DAY);
  const tdbUnixSeconds = ttToTdbUnixSeconds(ttUnixSeconds);
  return (unixSecondsToJulianDate(tdbUnixSeconds) - J2000_JULIAN_DATE) * SECONDS_PER_DAY;
}

export function ttSecondsSinceJ2000ToUtcDate(ttSecondsSinceJ2000: number): Date {
  const ttJulianDate = J2000_JULIAN_DATE + ttSecondsSinceJ2000 / SECONDS_PER_DAY;
  const ttUnixSeconds = julianDateToUnixSeconds(ttJulianDate);
  const taiUnixSeconds = ttToTaiUnixSeconds(ttUnixSeconds);
  const utcUnixSeconds = taiToUtcUnixSeconds(taiUnixSeconds);
  return new Date(utcUnixSeconds * 1000);
}
