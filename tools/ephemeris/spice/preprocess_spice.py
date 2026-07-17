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
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Dict, List
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import urlopen


DEFAULT_MAX_KERNEL_DOWNLOAD_BYTES = 512 * 1024 * 1024
MAX_KERNEL_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024

# Primary planet BodyIds are planetary-system barycenters, matching Horizons
# command IDs 1..8 and the targets provided by JPL DE kernels. Satellite BodyIds
# remain individual body centers.
SPICE_TARGET_BY_BODY_ID = {
    "sun": "SUN",
    "mercury": "MERCURY BARYCENTER",
    "venus": "VENUS BARYCENTER",
    "earth": "EARTH BARYCENTER",
    "moon": "MOON",
    "mars": "MARS BARYCENTER",
    "jupiter": "JUPITER BARYCENTER",
    "io": "IO",
    "europa": "EUROPA",
    "ganymede": "GANYMEDE",
    "callisto": "CALLISTO",
    "saturn": "SATURN BARYCENTER",
    "titan": "TITAN",
    "uranus": "URANUS BARYCENTER",
    "neptune": "NEPTUNE BARYCENTER",
    "triton": "TRITON",
}


class SpiceDependencyError(RuntimeError):
    """Raised only when kernel processing actually needs spiceypy."""


def _load_spiceypy():
    try:
        import spiceypy  # type: ignore[import-not-found]
    except ImportError as exc:
        raise SpiceDependencyError(
            "spiceypy is required for kernel processing. Install with: "
            "pip install -r tools/ephemeris/spice/requirements.txt"
        ) from exc

    return spiceypy


@dataclass
class SamplingConfig:
    start_utc: str
    end_utc: str
    step_seconds: int


@dataclass
class SpiceConfig:
    kernels: List[str]
    kernel_urls: Dict[str, str]
    kernel_sha256: Dict[str, str]
    max_kernel_download_bytes: int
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
    if any(not isinstance(item, str) or not item.strip() for item in kernels):
        raise ValueError("config.kernels entries must be non-empty strings")
    if len(set(kernels)) != len(kernels):
        raise ValueError("config.kernels must not contain duplicates")
    configured_kernels = set(kernels)

    kernel_urls_raw = data.get("kernelUrls", {})
    if not isinstance(kernel_urls_raw, dict):
        raise ValueError("config.kernelUrls must be an object when present")
    for kernel_path, kernel_url in kernel_urls_raw.items():
        if not isinstance(kernel_path, str) or not isinstance(kernel_url, str):
            raise ValueError("config.kernelUrls must map kernel paths to URL strings")
        parsed_url = urlparse(kernel_url)
        if parsed_url.scheme != "https" or not parsed_url.netloc:
            raise ValueError(f"Kernel URL for {kernel_path} must use HTTPS")
        if kernel_path not in configured_kernels:
            raise ValueError(f"kernelUrls entry {kernel_path} is not a configured kernel")

    max_download_bytes = data.get(
        "maxKernelDownloadBytes", DEFAULT_MAX_KERNEL_DOWNLOAD_BYTES
    )
    if (
        isinstance(max_download_bytes, bool)
        or not isinstance(max_download_bytes, int)
        or max_download_bytes <= 0
        or max_download_bytes > MAX_KERNEL_DOWNLOAD_BYTES
    ):
        raise ValueError(
            "config.maxKernelDownloadBytes must be a positive integer no greater than "
            f"{MAX_KERNEL_DOWNLOAD_BYTES}"
        )

    kernel_sha256_raw = data.get("kernelSha256", {})
    if not isinstance(kernel_sha256_raw, dict):
        raise ValueError("config.kernelSha256 must be an object when present")
    kernel_sha256: Dict[str, str] = {}
    for kernel_path, digest in kernel_sha256_raw.items():
        if kernel_path not in configured_kernels:
            raise ValueError(f"SHA-256 entry {kernel_path} is not a configured kernel")
        if (
            not isinstance(digest, str)
            or len(digest) != 64
            or any(character not in "0123456789abcdefABCDEF" for character in digest)
        ):
            raise ValueError(f"Invalid SHA-256 digest for kernel {kernel_path}")
        kernel_sha256[kernel_path] = digest.lower()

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
        expected_target = SPICE_TARGET_BY_BODY_ID.get(key)
        if expected_target is None:
            raise ValueError(f"Unknown body id in config.bodies: {key}")
        if value != expected_target:
            target_type = (
                "SYSTEM_BARYCENTER" if "BARYCENTER" in expected_target else "BODY_CENTER"
            )
            raise ValueError(
                f"config.bodies.{key} must be {expected_target} to preserve {target_type} semantics"
            )

    frame = data.get("frame", "ECLIPJ2000")
    if frame != "ECLIPJ2000":
        raise ValueError("config.frame must be ECLIPJ2000")
    observer = data.get("observer", "SUN")
    if observer != "SUN":
        raise ValueError("config.observer must be SUN")
    abcorr = data.get("abcorr", "NONE")
    if abcorr != "NONE":
        raise ValueError("config.abcorr must be NONE")

    return SpiceConfig(
        kernels=[str(item) for item in kernels],
        kernel_urls={str(k): str(v) for k, v in kernel_urls_raw.items()},
        kernel_sha256=kernel_sha256,
        max_kernel_download_bytes=max_download_bytes,
        frame=frame,
        abcorr=abcorr,
        observer=observer,
        sampling=SamplingConfig(start_utc=start_utc, end_utc=end_utc, step_seconds=step_seconds),
        bodies={str(k): str(v) for k, v in bodies.items()},
    )


def _resolve_kernel_path(raw_path: str) -> Path:
    return Path(raw_path).expanduser().resolve()


def _download_missing_kernels(
    missing_kernels: List[tuple[str, Path]],
    kernel_urls: Dict[str, str],
    *,
    max_download_bytes: int = DEFAULT_MAX_KERNEL_DOWNLOAD_BYTES,
    kernel_sha256: Dict[str, str] | None = None,
) -> None:
    if not missing_kernels:
        return

    normalized_urls: Dict[str, str] = {}
    for key, value in kernel_urls.items():
        normalized_urls[key] = value
        normalized_urls[str(_resolve_kernel_path(key))] = value

    normalized_hashes: Dict[str, str] = {}
    for key, value in (kernel_sha256 or {}).items():
        normalized_hashes[key] = value.lower()
        normalized_hashes[str(_resolve_kernel_path(key))] = value.lower()

    for raw_path, resolved_path in missing_kernels:
        kernel_url = normalized_urls.get(raw_path) or normalized_urls.get(str(resolved_path))
        if not kernel_url:
            continue
        expected_sha256 = normalized_hashes.get(raw_path) or normalized_hashes.get(
            str(resolved_path)
        )

        parsed_url = urlparse(kernel_url)
        if parsed_url.scheme != "https" or not parsed_url.netloc:
            print(f"Warning: refusing non-HTTPS kernel URL: {kernel_url}")
            continue

        resolved_path.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading kernel: {kernel_url} -> {resolved_path}")

        temporary_path: Path | None = None
        try:
            with urlopen(kernel_url, timeout=20) as response:
                final_url = response.geturl()
                parsed_final_url = urlparse(final_url)
                if parsed_final_url.scheme != "https" or not parsed_final_url.netloc:
                    raise ValueError(f"download redirected to a non-HTTPS URL: {final_url}")

                content_length = response.headers.get("Content-Length")
                if content_length is not None and int(content_length) > max_download_bytes:
                    raise ValueError(
                        f"declared size {content_length} exceeds limit {max_download_bytes} bytes"
                    )

                total_bytes = 0
                digest = hashlib.sha256()
                with NamedTemporaryFile(
                    mode="wb",
                    dir=resolved_path.parent,
                    prefix=f".{resolved_path.name}.",
                    suffix=".download",
                    delete=False,
                ) as output_handle:
                    temporary_path = Path(output_handle.name)
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        total_bytes += len(chunk)
                        if total_bytes > max_download_bytes:
                            raise ValueError(
                                f"download exceeded limit {max_download_bytes} bytes"
                            )
                        digest.update(chunk)
                        output_handle.write(chunk)

            actual_sha256 = digest.hexdigest()
            if expected_sha256 is not None and actual_sha256 != expected_sha256:
                raise ValueError(
                    f"SHA-256 mismatch: expected {expected_sha256}, received {actual_sha256}"
                )

            temporary_path.replace(resolved_path)
            temporary_path = None
        except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
            if temporary_path is not None and temporary_path.exists():
                temporary_path.unlink()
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


def _file_sha256(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as input_handle:
        while chunk := input_handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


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
        _download_missing_kernels(
            missing_pairs,
            config.kernel_urls,
            max_download_bytes=config.max_kernel_download_bytes,
            kernel_sha256=config.kernel_sha256,
        )
        missing_pairs = [(raw_path, path) for raw_path, path in kernel_pairs if not path.exists()]

    if missing_pairs:
        raise _build_missing_kernels_error(config_path, [path for _, path in missing_pairs])

    for raw_path, resolved_path in kernel_pairs:
        expected_sha256 = config.kernel_sha256.get(raw_path) or config.kernel_sha256.get(
            str(resolved_path)
        )
        if expected_sha256 is None:
            continue
        actual_sha256 = _file_sha256(resolved_path)
        if actual_sha256 != expected_sha256:
            raise ValueError(
                f"SHA-256 mismatch for {resolved_path}: expected {expected_sha256}, "
                f"received {actual_sha256}"
            )

    spice = _load_spiceypy()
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
                "timeScale": "TT",
                "planetaryTargetType": "SYSTEM_BARYCENTER",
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
                # SPICE ET is TDB-like seconds past J2000. Convert to TDT (the
                # SPICE name for TT) before labeling the table epoch as TT.
                tt_seconds_since_j2000 = float(spice.unitim(et, "ET", "TDT"))
                samples.append(
                    {
                        "ttSecondsSinceJ2000": tt_seconds_since_j2000,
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
    except (FileNotFoundError, SpiceDependencyError) as kernel_error:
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
