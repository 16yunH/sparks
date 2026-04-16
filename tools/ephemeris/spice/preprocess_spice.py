#!/usr/bin/env python3
"""Generate SPICE state-table snapshots for the Sparks simulation pipeline.

Output JSON structure is directly consumable by SpiceTableProvider:
{
  "metadata": { ... },
  "earth": [{"ttSecondsSinceJ2000": ..., "positionKilometers": [...], "velocityKilometersPerSecond": [...]}],
  ...
}
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List
from urllib.error import HTTPError, URLError
from urllib.request import urlopen


try:
    import spiceypy as spice
except ImportError as exc:  # pragma: no cover
    raise SystemExit(
        "spiceypy is required. Install with: pip install -r tools/ephemeris/spice/requirements.txt"
    ) from exc


@dataclass
class SamplingConfig:
    start_utc: str
    end_utc: str
    step_seconds: int


@dataclass
class SpiceConfig:
    kernels: List[str]
    kernel_urls: Dict[str, str]
    frame: str
    abcorr: str
    observer: str
    sampling: SamplingConfig
    bodies: Dict[str, str]


def read_config(config_path: Path) -> SpiceConfig:
    data = json.loads(config_path.read_text(encoding="utf-8"))

    kernels = data.get("kernels")
    if not isinstance(kernels, list) or not kernels:
        raise ValueError("config.kernels must be a non-empty array")

    kernel_urls_raw = data.get("kernelUrls", {})
    if not isinstance(kernel_urls_raw, dict):
        raise ValueError("config.kernelUrls must be an object when present")

    sampling_raw = data.get("sampling")
    if not isinstance(sampling_raw, dict):
        raise ValueError("config.sampling must be an object")

    start_utc = sampling_raw.get("startUtc")
    end_utc = sampling_raw.get("endUtc")
    step_seconds = sampling_raw.get("stepSeconds")
    if not isinstance(start_utc, str) or not isinstance(end_utc, str):
        raise ValueError("sampling.startUtc and sampling.endUtc must be strings")
    if not isinstance(step_seconds, int) or step_seconds <= 0:
        raise ValueError("sampling.stepSeconds must be a positive integer")

    bodies = data.get("bodies")
    if not isinstance(bodies, dict) or not bodies:
        raise ValueError("config.bodies must be a non-empty object")

    for key, value in bodies.items():
        if not isinstance(key, str) or not isinstance(value, str):
            raise ValueError("config.bodies must map body-id strings to SPICE target strings")

    return SpiceConfig(
        kernels=[str(item) for item in kernels],
        kernel_urls={str(k): str(v) for k, v in kernel_urls_raw.items()},
        frame=str(data.get("frame", "ECLIPJ2000")),
        abcorr=str(data.get("abcorr", "NONE")),
        observer=str(data.get("observer", "SUN")),
        sampling=SamplingConfig(start_utc=start_utc, end_utc=end_utc, step_seconds=step_seconds),
        bodies={str(k): str(v) for k, v in bodies.items()},
    )


def _resolve_kernel_path(raw_path: str) -> Path:
    return Path(raw_path).expanduser().resolve()


def _download_missing_kernels(
    missing_kernels: List[tuple[str, Path]],
    kernel_urls: Dict[str, str],
) -> None:
    if not missing_kernels:
        return

    normalized_urls: Dict[str, str] = {}
    for key, value in kernel_urls.items():
        normalized_urls[key] = value
        normalized_urls[str(_resolve_kernel_path(key))] = value

    for raw_path, resolved_path in missing_kernels:
        kernel_url = normalized_urls.get(raw_path) or normalized_urls.get(str(resolved_path))
        if not kernel_url:
            continue

        resolved_path.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading kernel: {kernel_url} -> {resolved_path}")

        try:
            with urlopen(kernel_url, timeout=20) as response, resolved_path.open("wb") as output_handle:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    output_handle.write(chunk)
        except (HTTPError, URLError, TimeoutError, OSError) as exc:
            if resolved_path.exists():
                resolved_path.unlink()
            print(f"Warning: failed to download kernel {kernel_url}: {exc}")


def _build_missing_kernels_error(
    config_path: Path,
    missing_kernels: List[Path],
) -> FileNotFoundError:
    lines = ["Kernel files not found:"]
    lines.extend(f"- {path}" for path in missing_kernels)
    lines.extend(
        [
            "",
            f"Config file: {config_path}",
            "",
            "How to fix:",
            "1) Put kernels at these paths, or edit config.kernels.",
            "2) Keep/define config.kernelUrls and run with --download-missing.",
            "3) Recommended kernel URLs:",
            "   - https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls",
            "   - https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp",
        ]
    )
    return FileNotFoundError("\n".join(lines))


def sample_spice_states(
    config: SpiceConfig,
    *,
    config_path: Path,
    download_missing: bool,
) -> dict:
    kernel_pairs = [(raw_path, _resolve_kernel_path(raw_path)) for raw_path in config.kernels]
    kernel_paths = [str(path) for _, path in kernel_pairs]

    missing_pairs = [(raw_path, path) for raw_path, path in kernel_pairs if not path.exists()]
    if missing_pairs and download_missing:
        _download_missing_kernels(missing_pairs, config.kernel_urls)
        missing_pairs = [(raw_path, path) for raw_path, path in kernel_pairs if not path.exists()]

    if missing_pairs:
        raise _build_missing_kernels_error(config_path, [path for _, path in missing_pairs])

    for kernel_path in kernel_paths:
        spice.furnsh(kernel_path)

    try:
        et_start = float(spice.str2et(config.sampling.start_utc))
        et_end = float(spice.str2et(config.sampling.end_utc))
        if et_end <= et_start:
            raise ValueError("sampling.endUtc must be later than sampling.startUtc")

        steps = int((et_end - et_start) / config.sampling.step_seconds)
        if steps <= 0:
            raise ValueError("sampling window and step produce zero samples")

        result: dict = {
            "metadata": {
                "source": "spice-kernel-preprocess",
                "frame": config.frame,
                "abcorr": config.abcorr,
                "observer": config.observer,
                "kernelPaths": kernel_paths,
                "sampling": {
                    "startUtc": config.sampling.start_utc,
                    "endUtc": config.sampling.end_utc,
                    "stepSeconds": config.sampling.step_seconds,
                },
            }
        }

        for body_id, target_name in config.bodies.items():
            samples = []
            for index in range(steps + 1):
                et = et_start + index * config.sampling.step_seconds
                state, _ = spice.spkezr(target_name, et, config.frame, config.abcorr, config.observer)
                samples.append(
                    {
                        "ttSecondsSinceJ2000": float(et),
                        "positionKilometers": [float(state[0]), float(state[1]), float(state[2])],
                        "velocityKilometersPerSecond": [float(state[3]), float(state[4]), float(state[5])],
                    }
                )

            result[body_id] = samples

        return result
    finally:
        spice.kclear()


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline SPICE kernel preprocessor")
    parser.add_argument(
        "--config",
        required=True,
        help="Path to preprocess config JSON",
    )
    parser.add_argument("--output", required=True, help="Output JSON table path")
    parser.add_argument(
        "--fallback-sample",
        required=False,
        help="Fallback JSON table path used when kernels are unavailable",
    )
    parser.add_argument(
        "--download-missing",
        action=argparse.BooleanOptionalAction,
        default=False,
        help="Download missing kernels when URLs are provided in config.kernelUrls",
    )

    args = parser.parse_args()
    config_path = Path(args.config).expanduser().resolve()
    output_path = Path(args.output).expanduser().resolve()

    if not config_path.exists():
        raise FileNotFoundError(f"Config file not found: {config_path}")

    config = read_config(config_path)
    try:
        table = sample_spice_states(
            config,
            config_path=config_path,
            download_missing=args.download_missing,
        )
    except FileNotFoundError as kernel_error:
        if not args.fallback_sample:
            raise

        fallback_path = Path(args.fallback_sample).expanduser().resolve()
        if not fallback_path.exists():
            raise FileNotFoundError(
                f"Fallback sample not found: {fallback_path}"
            ) from kernel_error

        print(f"Warning: {kernel_error}")
        print(f"Using fallback sample table: {fallback_path}")

        table = json.loads(fallback_path.read_text(encoding="utf-8"))
        metadata = table.get("metadata")
        if not isinstance(metadata, dict):
            metadata = {}
            table["metadata"] = metadata

        metadata["source"] = "spice-fallback-sample"
        metadata["fallbackPath"] = str(fallback_path)
        metadata["fallbackReason"] = "SPICE kernels unavailable in current environment"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(f"{json.dumps(table, indent=2)}\n", encoding="utf-8")
    print(f"SPICE table generated: {output_path}")


if __name__ == "__main__":
    main()