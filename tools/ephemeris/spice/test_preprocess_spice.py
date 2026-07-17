from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools.ephemeris.spice import preprocess_spice


REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
CLI_PATH = REPOSITORY_ROOT / "tools/ephemeris/spice/preprocess_spice.py"
CONFIG_PATH = REPOSITORY_ROOT / "tools/ephemeris/spice/config.example.json"
FALLBACK_PATH = REPOSITORY_ROOT / "data/ephemeris/spice/sample-spice-table.json"


class PreprocessSpiceCliTests(unittest.TestCase):
    def write_config(
        self,
        directory: str,
        *,
        kernel_url: object,
        extra: dict[str, object] | None = None,
    ) -> Path:
        config_path = Path(directory) / "config.json"
        config_data: dict[str, object] = {
            "kernels": ["kernel.bsp"],
            "kernelUrls": {"kernel.bsp": kernel_url},
            "frame": "ECLIPJ2000",
            "abcorr": "NONE",
            "observer": "SUN",
            "sampling": {
                "startUtc": "2026-01-01T00:00:00Z",
                "endUtc": "2026-01-02T00:00:00Z",
                "stepSeconds": 3600,
            },
            "bodies": {"mars": "MARS BARYCENTER"},
        }
        config_data.update(extra or {})
        config_path.write_text(
            json.dumps(config_data),
            encoding="utf-8",
        )
        return config_path

    def test_config_rejects_non_https_kernel_urls(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            config_path = self.write_config(
                temporary_directory,
                kernel_url="http://example.test/kernel.bsp",
            )

            with self.assertRaisesRegex(ValueError, "HTTPS"):
                preprocess_spice.read_config(config_path)

    def test_config_validates_download_limits_and_hashes(self) -> None:
        invalid_settings = [
            ({"maxKernelDownloadBytes": 0}, "maxKernelDownloadBytes"),
            (
                {"maxKernelDownloadBytes": 2 * 1024 * 1024 * 1024 + 1},
                "maxKernelDownloadBytes",
            ),
            ({"kernelSha256": {"kernel.bsp": "not-a-digest"}}, "SHA-256"),
            (
                {"kernelSha256": {"unconfigured.bsp": "0" * 64}},
                "configured kernel",
            ),
        ]

        for extra, expected_error in invalid_settings:
            with self.subTest(extra=extra), tempfile.TemporaryDirectory() as directory:
                config_path = self.write_config(
                    directory,
                    kernel_url="https://example.test/kernel.bsp",
                    extra=extra,
                )
                with self.assertRaisesRegex(ValueError, expected_error):
                    preprocess_spice.read_config(config_path)

    def test_example_config_uses_planetary_system_barycenters(self) -> None:
        config = preprocess_spice.read_config(CONFIG_PATH)

        expected_targets = {
            "mercury": "MERCURY BARYCENTER",
            "venus": "VENUS BARYCENTER",
            "earth": "EARTH BARYCENTER",
            "mars": "MARS BARYCENTER",
            "jupiter": "JUPITER BARYCENTER",
            "saturn": "SATURN BARYCENTER",
            "uranus": "URANUS BARYCENTER",
            "neptune": "NEPTUNE BARYCENTER",
        }
        self.assertEqual(
            {body_id: config.bodies[body_id] for body_id in expected_targets},
            expected_targets,
        )

    def test_config_rejects_incompatible_reference_metadata(self) -> None:
        invalid_settings = [
            ({"frame": "J2000"}, "frame"),
            ({"observer": "SOLAR SYSTEM BARYCENTER"}, "observer"),
            ({"abcorr": "LT"}, "abcorr"),
            ({"bodies": {"mars": "MARS"}}, "SYSTEM_BARYCENTER"),
            ({"bodies": {"pluto": "PLUTO BARYCENTER"}}, "body id"),
        ]

        for extra, expected_error in invalid_settings:
            with self.subTest(extra=extra), tempfile.TemporaryDirectory() as directory:
                config_path = self.write_config(
                    directory,
                    kernel_url="https://example.test/kernel.bsp",
                    extra=extra,
                )
                with self.assertRaisesRegex(ValueError, expected_error):
                    preprocess_spice.read_config(config_path)

    def test_download_does_not_keep_a_kernel_larger_than_the_limit(self) -> None:
        class OversizedResponse:
            headers = {"Content-Length": "6"}

            def __enter__(self):
                return self

            def __exit__(self, *_args: object) -> None:
                pass

            def geturl(self) -> str:
                return "https://example.test/kernel.bsp"

            def read(self, _size: int) -> bytes:
                return b"123456"

        with tempfile.TemporaryDirectory() as temporary_directory:
            destination = Path(temporary_directory) / "kernel.bsp"
            with patch.object(
                preprocess_spice,
                "urlopen",
                return_value=OversizedResponse(),
            ):
                preprocess_spice._download_missing_kernels(
                    [("kernel.bsp", destination)],
                    {"kernel.bsp": "https://example.test/kernel.bsp"},
                    max_download_bytes=5,
                    kernel_sha256={},
                )

            self.assertFalse(destination.exists())

    def test_download_rejects_a_kernel_with_the_wrong_sha256(self) -> None:
        class KernelResponse:
            headers: dict[str, str] = {}

            def __init__(self) -> None:
                self.payloads = iter([b"kernel bytes", b""])

            def __enter__(self):
                return self

            def __exit__(self, *_args: object) -> None:
                pass

            def geturl(self) -> str:
                return "https://example.test/kernel.bsp"

            def read(self, _size: int) -> bytes:
                return next(self.payloads)

        with tempfile.TemporaryDirectory() as temporary_directory:
            destination = Path(temporary_directory) / "kernel.bsp"
            with patch.object(
                preprocess_spice,
                "urlopen",
                return_value=KernelResponse(),
            ):
                preprocess_spice._download_missing_kernels(
                    [("kernel.bsp", destination)],
                    {"kernel.bsp": "https://example.test/kernel.bsp"},
                    max_download_bytes=1024,
                    kernel_sha256={"kernel.bsp": "0" * 64},
                )

            self.assertFalse(destination.exists())

    def test_offline_fallback_does_not_require_spiceypy(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / "table.json"
            completed = subprocess.run(
                [
                    sys.executable,
                    "-S",
                    str(CLI_PATH),
                    "--config",
                    str(CONFIG_PATH),
                    "--output",
                    str(output_path),
                    "--fallback-sample",
                    str(FALLBACK_PATH),
                ],
                cwd=REPOSITORY_ROOT,
                capture_output=True,
                text=True,
                check=False,
            )

            self.assertEqual(completed.returncode, 0, completed.stderr)
            generated = json.loads(output_path.read_text(encoding="utf-8"))
            self.assertEqual(generated["metadata"]["source"], "spice-fallback-sample")

    def test_kernel_et_epochs_are_converted_to_tt(self) -> None:
        class FakeSpice:
            def __init__(self) -> None:
                self.unitim_calls: list[tuple[float, str, str]] = []

            def furnsh(self, _kernel_path: str) -> None:
                pass

            def str2et(self, utc: str) -> float:
                return {"start": 100.0, "end": 110.0}[utc]

            def spkezr(
                self,
                _target: str,
                et: float,
                _frame: str,
                _abcorr: str,
                _observer: str,
            ) -> tuple[list[float], float]:
                return [et, 2.0, 3.0, 4.0, 5.0, 6.0], 0.0

            def unitim(self, epoch: float, input_scale: str, output_scale: str) -> float:
                self.unitim_calls.append((epoch, input_scale, output_scale))
                return epoch + 123.0

            def kclear(self) -> None:
                pass

        with tempfile.TemporaryDirectory() as temporary_directory:
            kernel_path = Path(temporary_directory) / "test.bsp"
            kernel_path.touch()
            config = preprocess_spice.SpiceConfig(
                kernels=[str(kernel_path)],
                kernel_urls={},
                kernel_sha256={},
                max_kernel_download_bytes=1024,
                frame="ECLIPJ2000",
                abcorr="NONE",
                observer="SUN",
                sampling=preprocess_spice.SamplingConfig(
                    start_utc="start", end_utc="end", step_seconds=10
                ),
                bodies={"earth": "EARTH BARYCENTER"},
            )
            fake_spice = FakeSpice()

            with patch.object(preprocess_spice, "_load_spiceypy", return_value=fake_spice):
                table = preprocess_spice.sample_spice_states(
                    config,
                    config_path=Path(temporary_directory) / "config.json",
                    download_missing=False,
                )

        self.assertEqual(
            [sample["ttSecondsSinceJ2000"] for sample in table["earth"]],
            [223.0, 233.0],
        )
        self.assertEqual(
            fake_spice.unitim_calls,
            [(100.0, "ET", "TDT"), (110.0, "ET", "TDT")],
        )

    def test_existing_kernel_must_match_configured_sha256(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            kernel_path = Path(temporary_directory) / "test.bsp"
            kernel_path.write_bytes(b"unexpected bytes")
            config = preprocess_spice.SpiceConfig(
                kernels=[str(kernel_path)],
                kernel_urls={},
                kernel_sha256={str(kernel_path): "0" * 64},
                max_kernel_download_bytes=1024,
                frame="ECLIPJ2000",
                abcorr="NONE",
                observer="SUN",
                sampling=preprocess_spice.SamplingConfig(
                    start_utc="start", end_utc="end", step_seconds=10
                ),
                bodies={"earth": "EARTH BARYCENTER"},
            )

            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                preprocess_spice.sample_spice_states(
                    config,
                    config_path=Path(temporary_directory) / "config.json",
                    download_missing=False,
                )


if __name__ == "__main__":
    unittest.main()
