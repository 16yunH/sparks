import {
  AnalyticalEphemerisProvider,
  EphemerisPipeline,
  HorizonsApiProvider,
  ttSecondsSinceJ2000ToUtcDate,
  utcDateToTtSecondsSinceJ2000,
  type BodyId
} from "../src/index.js";

const epoch = new Date("2026-04-16T00:00:00Z");
const ttSecondsSinceJ2000 = utcDateToTtSecondsSinceJ2000(epoch);

const bodies = ["earth", "mars", "jupiter"] as const satisfies readonly BodyId[];
const pipeline = new EphemerisPipeline({
  sources: [
    new HorizonsApiProvider({
      requestTimeoutMs: 10_000
    }),
    new AnalyticalEphemerisProvider()
  ]
});

async function main() {
  const resolved = await pipeline.getBodyStatesAtTt(ttSecondsSinceJ2000, bodies);

  console.log("Ephemeris pipeline example");
  console.log("Epoch UTC:", epoch.toISOString());
  for (const bodyId of bodies) {
    const bodyState = resolved.states[bodyId];
    const source = resolved.sourceByBody[bodyId];
    console.log(
      `${bodyId.padEnd(8)} source=${source.padEnd(18)} x=${(bodyState.position.x / 1000).toFixed(2)} km y=${(
        bodyState.position.y / 1000
      ).toFixed(2)} km`
    );
  }

  const roundTripUtc = ttSecondsSinceJ2000ToUtcDate(ttSecondsSinceJ2000);
  console.log("Round-trip UTC:", roundTripUtc.toISOString());
}

await main();
