# SPICE Offline Preprocess

This workflow converts official NAIF SPICE kernels into table snapshots consumed by `SpiceTableProvider`.

## 1) Install Python dependency

```bash
pip install -r tools/ephemeris/spice/requirements.txt
```

## 2) Download kernels

Two choices:

- Auto download by keeping `kernelUrls` in config and using the default npm command.
- Manual download from NAIF and place files at configured paths.

Download safety rules:

- Only HTTPS URLs are accepted, including the final URL after redirects.
- `maxKernelDownloadBytes` limits both the declared and actually received size. The hard maximum accepted by the CLI is 2 GiB.
- Optional `kernelSha256` entries map a configured kernel path to a 64-character SHA-256 digest. The digest is checked after download and again before a local kernel is loaded.
- Downloads are written to a temporary file and moved into place only after all checks pass.

Recommended kernels:

- `naif0012.tls` (leap seconds)
- `de440s.bsp` (planetary ephemeris)

## 3) Edit config

Copy and edit `tools/ephemeris/spice/config.example.json` if needed:

- Default config already uses relative paths under `data/ephemeris/spice/kernels/`.
- Adjust `sampling` window and step.
- Planet body IDs intentionally map to planetary-system barycenters, matching Horizons commands 1 through 8 and standard JPL DE kernel targets. Natural-satellite IDs map to their body centers.
- The current pipeline contract is fixed to `ECLIPJ2000`, observer `SUN`, no aberration correction, and TT table timestamps. Incompatible settings are rejected instead of being silently mixed.

## 4) Generate table

```bash
npm run spice:preprocess
```

This command uses `--download-missing`, so missing kernels will be downloaded automatically when URLs are present in `kernelUrls`.

If the network cannot reach NAIF, it falls back to `data/ephemeris/spice/sample-spice-table.json` and still generates output, with fallback metadata embedded in the output JSON.

Alternative commands:

- `npm run spice:preprocess:offline`
  - Skips download attempts and directly uses fallback sample.
- `npm run spice:preprocess:strict`
  - Fails if real kernels are missing (no fallback).

Output file:

- `data/ephemeris/spice/generated-spice-table.json`

This output can be loaded with `loadSpiceTableDatasetFromFile` and used by `SpiceTableProvider`.

SPICE returns state epochs in ET/TDB. The preprocessor converts each epoch to TDT (SPICE's name for TT) before writing `ttSecondsSinceJ2000`. Output metadata records `frame`, `observer`, `timeScale`, and `planetaryTargetType`; the TypeScript loader validates all four.

For the synchronous simulator boundary, create a strict adapter from a loaded provider:

```ts
const provider = new SpiceTableProvider(dataset);
const bodyStateProvider = provider.createBodyStateProvider();
```

The adapter interpolates synchronously only inside complete table coverage. It throws with the uncovered body and TT epoch if any requested state is unavailable.
