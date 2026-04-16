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
        frame=str(data.get("frame", "ECLIPJ2000")),
        abcorr=str(data.get("abcorr", "NONE")),
        observer=str(data.get("observer", "SUN")),
        sampling=SamplingConfig(start_utc=start_utc, end_utc=end_utc, step_seconds=step_seconds),
        bodies={str(k): str(v) for k, v in bodies.items()},
    )


def sample_spice_states(config: SpiceConfig) -> dict:
    kernel_paths = [str(Path(path).expanduser().resolve()) for path in config.kernels]

    missing = [path for path in kernel_paths if not Path(path).exists()]
    if missing:
        raise FileNotFoundError(f"Kernel files not found: {missing}")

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
    parser.add_argument("--config", required=True, help="Path to preprocess config JSON")
    parser.add_argument("--output", required=True, help="Output JSON table path")

    args = parser.parse_args()
    config_path = Path(args.config).expanduser().resolve()
    output_path = Path(args.output).expanduser().resolve()

    if not config_path.exists():
        raise FileNotFoundError(f"Config file not found: {config_path}")

    config = read_config(config_path)
    table = sample_spice_states(config)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(f"{json.dumps(table, indent=2)}\n", encoding="utf-8")
    print(f"SPICE table generated: {output_path}")


if __name__ == "__main__":
    main()