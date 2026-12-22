"""Running the programs that make the files: hdrshot, theia-cli, libavif's
tools and this repository's own jxr-encode."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from hdrtest.models import Tools


class ToolError(RuntimeError):
    pass


def run(
    args: Sequence[str | Path], cwd: Path | None = None, env: Mapping[str, str] | None = None
) -> str:
    """Runs a program and returns what it printed; raises ToolError when it fails.
    `env` adds to the environment."""
    words = [str(arg) for arg in args]
    try:
        result = subprocess.run(
            words,
            cwd=cwd,
            env=None if env is None else {**os.environ, **env},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
    except OSError as error:
        raise ToolError(f"{words[0]}: {error}") from error
    if result.returncode != 0:
        output = (result.stderr.strip() or result.stdout.strip()).splitlines()
        detail = "\n  ".join(output[-12:])
        raise ToolError(
            f"{Path(words[0]).name} failed with exit code {result.returncode}:\n  {detail}"
        )
    return result.stdout


def first_version(text: str) -> str:
    match = re.search(r"\d+\.\d+(\.\d+)?", text)
    return match.group(0) if match else text.strip()


@dataclass(frozen=True)
class Programs:
    tools: Tools
    jxr_encode: Path

    def hdrshot(self, source: Path, target: Path, options: Sequence[str]) -> None:
        """hdrshot-cli makes `target` from `source`.

        hdrshot names its files after their input, so it writes into a
        scratch folder and its one file is moved to `target` from there.
        """
        with tempfile.TemporaryDirectory(prefix="hdrshot-") as scratch:
            run(
                [
                    self.tools.hdrshot,
                    *options,
                    "--quiet",
                    "--overwrite",
                    "-o",
                    scratch,
                    "--name",
                    "{name}",
                    source,
                ]
            )
            made = list(Path(scratch).iterdir())
            if len(made) != 1:
                raise ToolError(f"hdrshot-cli made {len(made)} files from {source.name}, not 1")
            target.unlink(missing_ok=True)
            shutil.move(made[0], target)

    def theia(self, command: str, source: Path, target: Path, options: Sequence[str]) -> None:
        """theia-cli makes `target`, a .jpg, from `source`."""
        if target.suffix != ".jpg":
            raise ValueError(f"theia-cli writes .jpg files, not {target.name}")
        run(
            [
                self.tools.theia_cli,
                command,
                *options,
                "--overwrite",
                "--folder",
                target.parent,
                "--name",
                target.stem,
                source,
            ]
        )

    def avifenc(self, source: Path, target: Path, options: Sequence[str]) -> None:
        run([self.tools.avifenc, *options, source, target])

    def gain_map_avif(self, source: Path, target: Path, options: Sequence[str]) -> None:
        """avifgainmaputil convert: an Ultra HDR JPEG to a gain map AVIF."""
        run([self.tools.avifgainmaputil, "convert", *options, source, target])

    def jxr(self, width: int, height: int, raw: Path, target: Path, half: bool) -> None:
        run([self.jxr_encode, str(width), str(height), raw, target, *(["--half"] if half else [])])

    def versions(self) -> dict[str, str]:
        avif = first_version(run([self.tools.avifenc, "--version"]))
        return {
            "hdrshot-cli": first_version(run([self.tools.hdrshot, "--version"])),
            "theia-cli": first_version(run([self.tools.theia_cli, "--version"])),
            "libavif (avifenc, avifgainmaputil)": avif,
        }
