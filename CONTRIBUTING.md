# Contributing

## Local verification

Use a supported Node.js version and install the locked dependencies:

```bash
npm ci
npm run check
```

During development, the narrower commands are useful:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test:coverage
npm run test:python
npm run build
npm run web:build
```

Run `npx prettier --write "**/*.{ts,json,md,css,html,yml}"` before submitting formatting changes. CI also performs a moderate-severity dependency audit and verifies the offline SPICE fallback.

## Change expectations

- Add a regression test before changing numerical behavior or event semantics.
- Keep all public dynamics values in SI units and all simulation epochs in TT seconds since J2000.
- Reject non-finite or physically invalid inputs at public boundaries; do not silently clamp invalid states or return approximate solver results as converged.
- Document reference frame, observer, time scale, and target type for every ephemeris source.
- Keep the browser main thread free of long propagation work; use the Worker protocol in `clients/web/src/predictionProtocol.ts`.
- Update [docs/physics-conventions.md](docs/physics-conventions.md) when changing frame, event, propulsion, or ephemeris contracts.

Generated outputs under `dist/`, `dist-web/`, `coverage/`, downloaded kernels, and generated ephemeris snapshots are not committed.
