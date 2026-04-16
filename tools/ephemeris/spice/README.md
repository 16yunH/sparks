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

Recommended kernels:

- `naif0012.tls` (leap seconds)
- `de440s.bsp` (planetary ephemeris)

## 3) Edit config

Copy and edit `tools/ephemeris/spice/config.example.json` if needed:

- Default config already uses relative paths under `data/ephemeris/spice/kernels/`.
- Adjust `sampling` window and step.
- Adjust `bodies` mapping if needed.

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