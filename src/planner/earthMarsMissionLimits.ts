const DAY_SECONDS = 86_400;
const JULIAN_YEAR_SECONDS = 365.25 * DAY_SECONDS;

/** Shared validity envelope for the v0.2 Earth-to-Mars planning strategy. */
export const EARTH_MARS_MISSION_LIMITS = Object.freeze({
  minDepartureEpochTtSeconds: -100 * JULIAN_YEAR_SECONDS,
  maxDepartureEpochTtSeconds: 100 * JULIAN_YEAR_SECONDS,
  minTimeOfFlightSeconds: 60 * DAY_SECONDS,
  maxTimeOfFlightSeconds: 500 * DAY_SECONDS,
  minEarthParkingAltitudeMeters: 160_000,
  maxEarthParkingAltitudeMeters: 2_000_000,
  minMarsParkingAltitudeMeters: 100_000,
  maxMarsParkingAltitudeMeters: 2_000_000,
  minSampleCount: 2,
  maxSampleCount: 1_001
});
