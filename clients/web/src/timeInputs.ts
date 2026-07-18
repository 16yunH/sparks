import { ttSecondsSinceJ2000ToUtcDate, utcDateToTtSecondsSinceJ2000 } from "../../../src/time/timeScales.js";

export function toDatetimeLocalValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  const localIso = new Date(date.getTime() - offsetMs).toISOString().slice(0, 23);
  const withoutTrailingFractionZeros = localIso.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.000$/, "");
  return withoutTrailingFractionZeros.endsWith(":00")
    ? withoutTrailingFractionZeros.slice(0, -3)
    : withoutTrailingFractionZeros;
}

/** Preserves the exact TT value when a millisecond-resolution UI field was not edited. */
export function resolveTtSecondsFromDatetimeLocalInput(
  inputValue: string,
  currentTtSecondsSinceJ2000: number,
  label: string
): number {
  const renderedCurrentValue = toDatetimeLocalValue(ttSecondsSinceJ2000ToUtcDate(currentTtSecondsSinceJ2000));
  if (inputValue === renderedCurrentValue) {
    return currentTtSecondsSinceJ2000;
  }
  const date = new Date(inputValue);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${label} 无效`);
  }
  return utcDateToTtSecondsSinceJ2000(date);
}
