import { describe, expect, it } from "vitest";
import { resolveTtSecondsFromDatetimeLocalInput, toDatetimeLocalValue } from "../clients/web/src/timeInputs.js";
import { ttSecondsSinceJ2000ToUtcDate, utcDateToTtSecondsSinceJ2000 } from "../src/time/timeScales.js";

describe("mission time inputs", () => {
  it("uses the normalized datetime-local form produced by browsers", () => {
    expect(toDatetimeLocalValue(new Date("2028-12-11T00:00:00.000Z"))).toMatch(/T\d{2}:00$/);
    expect(toDatetimeLocalValue(new Date("2028-12-11T00:00:30.000Z"))).toMatch(/T\d{2}:00:30$/);
    expect(toDatetimeLocalValue(new Date("2028-12-11T00:00:30.500Z"))).toMatch(/T\d{2}:00:30\.5$/);
    expect(toDatetimeLocalValue(new Date("2028-12-11T00:00:30.050Z"))).toMatch(/T\d{2}:00:30\.05$/);
  });

  it("preserves sub-millisecond TT precision when the rendered field is unchanged", () => {
    const exactTt = utcDateToTtSecondsSinceJ2000(new Date("2028-12-11T00:00:30.500Z")) + 0.000_000_4;
    const rendered = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(exactTt));

    expect(resolveTtSecondsFromDatetimeLocalInput(rendered, exactTt, "Epoch")).toBe(exactTt);
  });

  it("converts an edited datetime-local value and rejects malformed input", () => {
    const currentTt = utcDateToTtSecondsSinceJ2000(new Date("2028-12-11T00:00:00.000Z"));
    const editedValue = toDatetimeLocalValue(new Date("2028-12-12T00:00:00.000Z"));

    expect(resolveTtSecondsFromDatetimeLocalInput(editedValue, currentTt, "Epoch")).toBe(
      utcDateToTtSecondsSinceJ2000(new Date("2028-12-12T00:00:00.000Z"))
    );
    expect(() => resolveTtSecondsFromDatetimeLocalInput("not-a-date", currentTt, "Epoch")).toThrow(/Epoch 无效/);
  });
});
