import { describe, expect, it } from "vitest";
import {
  getTaiMinusUtcForUtcUnixSeconds,
  ttSecondsSinceJ2000ToUtcDate,
  utcDateToTtSecondsSinceJ2000
} from "../src/time/timeScales.js";

describe("time scales", () => {
  it("returns expected TAI-UTC around 2017 leap second boundary", () => {
    const justBefore = Date.parse("2016-12-31T23:59:59Z") / 1000;
    const justAfter = Date.parse("2017-01-01T00:00:00Z") / 1000;

    expect(getTaiMinusUtcForUtcUnixSeconds(justBefore)).toBe(36);
    expect(getTaiMinusUtcForUtcUnixSeconds(justAfter)).toBe(37);
  });

  it("round-trips UTC date through TT seconds since J2000", () => {
    const inputUtc = new Date("2026-04-16T00:00:00Z");
    const ttSeconds = utcDateToTtSecondsSinceJ2000(inputUtc);
    const outputUtc = ttSecondsSinceJ2000ToUtcDate(ttSeconds);

    const errorMilliseconds = Math.abs(outputUtc.getTime() - inputUtc.getTime());
    expect(errorMilliseconds).toBeLessThan(5);
  });
});
