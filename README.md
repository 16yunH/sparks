# Sparks Simulation Core (Bootstrap)

This repository starts the implementation of a high-fidelity solar-system spacecraft simulation sandbox.

## Current implementation scope

- Time-scale conversion utilities (UTC/TAI/TT/TDB)
- Celestial constants for the Sun, planets, and major moons
- Kepler-based ephemeris bootstrap (J2000-based elements)
- N-body gravity + optional thrust command model
- Adaptive Dormand-Prince 5(4) integrator
- Real-time trajectory predictor API

## Quick start

```bash
npm install
npm test
npm run example
```

## Notes

- Physics units are SI (meters, seconds, kilograms, Newtons).
- This is the first implementation slice and uses analytical orbital elements for bootstrap.
- A SPICE-based ephemeris backend is planned next for higher fidelity.