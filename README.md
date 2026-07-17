# Sparks

Sparks is a TypeScript solar-system trajectory sandbox. It combines a deterministic propagation core, maneuver-planning utilities, pluggable ephemeris sources, and a Three.js browser client. The project is intended for engineering experiments and visualization; it is not a mission-certified flight-dynamics system.

## What is implemented

- UTC, TAI, TT, and approximate TDB time conversion
- Analytical J2000 planetary ephemerides for an offline baseline
- Prioritized ephemeris resolution through JPL Horizons, sampled SPICE tables, and analytical fallback
- N-body point-mass gravity, optional J2, instantaneous impulses, prescribed acceleration, and finite thrust
- Adaptive Dormand–Prince 5(4) integration with explicit validation and failure modes
- Coplanar circular Hohmann assessment, including launch-phase validation
- Universal-variable Lambert planning that fails when it cannot meet the configured residual tolerance
- A Web Worker trajectory predictor and an interactive Three.js visualization

The public physics contract is documented in [docs/physics-conventions.md](docs/physics-conventions.md).

## Quick start

Node.js `^20.19.0` or `>=22.13.0` is required.

```bash
npm install
npm run check
npm run example
npm run web:dev
```

`npm run check` runs all TypeScript checks, linting, formatting verification, coverage-gated tests, Python preprocessing tests, the library build, and the browser build.

## Ephemeris workflows

```bash
# Fetch a network snapshot from JPL Horizons.
npm run ephemeris:fetch -- --utc=2026-04-16T00:00:00Z --bodies=earth,mars,jupiter

# Generate a table from verified HTTPS SPICE kernels; use the bundled sample if unavailable.
npm run spice:preprocess

# Exercise the fallback path without spiceypy or network access.
npm run spice:preprocess:offline

# Require real kernels and fail instead of using the sample.
npm run spice:preprocess:strict
```

The sampled-table provider interpolates only inside its declared coverage and returns no state outside it, allowing the next pipeline source to run. Tables are validated as Sun-observed, ecliptic J2000, TT-tagged planetary-system-barycenter data and converted from kilometres to SI units when read.

The asynchronous `EphemerisPipeline` is suited to network-backed resolution. A validated `SpiceTableProvider` also exposes `createBodyStateProvider()` for the simulator's synchronous propagation loop.

## Browser client

```bash
npm run web:dev
npm run web:build
npm run web:preview
```

Trajectory propagation runs in a Worker. The main thread samples completed trajectories for rendering maneuver nodes rather than propagating months of dynamics during interaction. Lambert plans become editable impulse nodes and display a propagated Mars-arrival miss distance. The Hohmann control is deliberately an opportunity assessment: it checks circularity, coplanarity, and phase, reports a candidate window, and does not inject an invalid low-Earth-orbit-to-heliocentric burn sequence.

## Accuracy boundaries

- The built-in analytical ephemeris is a low-order bootstrap, not precision navigation data.
- SPICE tables use linear interpolation; accuracy depends on the source kernels and sample cadence.
- The default Sun-centered dynamics frame includes translational indirect acceleration but is not a rotating frame.
- J2 axes are fixed J2000 directions unless a custom provider supplies its own matching axes.
- The mass model tracks total mass and does not separately model dry mass.
- Hohmann planning assumes circular, coplanar, same-direction two-body orbits.
- Lambert planning is a zero-revolution two-body transfer model; a converged Lambert residual does not by itself guarantee an N-body intercept.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the required verification workflow.
