# SPICE Offline Preprocess

This workflow converts official NAIF SPICE kernels into table snapshots consumed by `SpiceTableProvider`.

## 1) Install Python dependency

```bash
pip install -r tools/ephemeris/spice/requirements.txt
```

## 2) Download kernels

Get kernels from NAIF, for example:

- `naif0012.tls` (leap seconds)
- `de440s.bsp` (planetary ephemeris)

## 3) Edit config

Copy and edit `tools/ephemeris/spice/config.example.json`:

- Replace kernel paths with absolute local paths.
- Adjust `sampling` window and step.
- Adjust `bodies` mapping if needed.

## 4) Generate table

```bash
npm run spice:preprocess
```

Output file:

- `data/ephemeris/spice/generated-spice-table.json`

This output can be loaded with `loadSpiceTableDatasetFromFile` and used by `SpiceTableProvider`.