# Sparks Simulation Core (Bootstrap)

This repository starts the implementation of a high-fidelity solar-system spacecraft simulation sandbox.

## Current implementation scope

- Time-scale conversion utilities (UTC/TAI/TT/TDB)
- Celestial constants for the Sun, planets, and major moons
- Kepler-based ephemeris bootstrap (J2000-based elements)
- Real ephemeris data pipeline (Horizons online provider + SPICE table provider + analytical fallback)
- N-body gravity + optional thrust command model
- Adaptive Dormand-Prince 5(4) integrator
- Maneuver planner (coplanar Hohmann + Lambert universal-variable transfer)
- Real-time trajectory predictor API
- Web visualization shell (Three.js 3D view, timeline/warp/control panel)
- Maneuver node visualization and drag editing in 3D viewport
- Trajectory prediction offloaded to Web Worker

## Quick start

```bash
npm install
npm test
npm run example
npm run example:ephemeris
npm run spice:preprocess
npm run spice:preprocess:offline
npm run web:dev
```

## Useful scripts

- `npm run ephemeris:fetch -- --utc=2026-04-16T00:00:00Z --bodies=earth,mars,jupiter`
	- Fetch a real-state snapshot from JPL Horizons into `data/ephemeris/horizons/`.
- `npm run spice:preprocess`
	- Run offline SPICE-kernel preprocessing and emit `data/ephemeris/spice/generated-spice-table.json` (auto-downloads missing kernels; if NAIF is unreachable, falls back to sample table with explicit metadata).
- `npm run spice:preprocess:offline`
	- Skip kernel downloads and immediately generate output from fallback sample (fast path for restricted networks).
- `npm run spice:preprocess:strict`
	- Require real kernels (no fallback); useful when validating scientific-fidelity data pipeline.
- `npm run web:dev`
	- Launch the web shell (3D view, timeline, warp, manual burn, Lambert/Hohmann planning, drag-edit maneuver nodes).
- `npm run web:build`
	- Produce static web artifacts into `dist-web/`.

## Data pipeline notes

- Horizons provider: pulls real vectors from JPL API when network is available.
- SPICE table provider: consumes pre-exported state tables (sample in `data/ephemeris/spice/`).
- Ephemeris pipeline resolves bodies by priority order and falls back safely.
- SPICE offline preprocess workflow is under `tools/ephemeris/spice/`.

## Notes

- Physics units are SI (meters, seconds, kilograms, Newtons).
- This is an implementation slice that now includes real-data pipeline interfaces.
- In restricted-network environments, Horizons requests can fail and the fallback source will be used.
- Web bundle is split into runtime and vendor chunks to improve initial load behavior.