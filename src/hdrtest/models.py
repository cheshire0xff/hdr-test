"""Settings, the shot list and the manifest the page reads.

`local.toml` (ignored by git) says where the tools and the screenshot
archive are on this PC; `shots.toml` (public) names the screenshots by
their place in the archive. The build writes `manifest.json`, whose JSON
schema the front end's types are generated from (`hdrtest schema`).
"""

from __future__ import annotations

import tomllib
from enum import StrEnum
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Tools(Strict):
    """Programs the build runs: names on PATH or full paths."""

    hdrshot: str
    theia_cli: str = "theia-cli"
    avifenc: str
    avifgainmaputil: str


class ShotFolders(Strict):
    """Where a shot's files are: archive/<game>/<capture>.avif, the shared
    Ultra HDR in share/<game>/, the JPEG XR original in one of `originals`."""

    archive: Path
    share: Path
    originals: list[Path] = Field(min_length=1)


class Settings(Strict):
    tools: Tools
    shots: ShotFolders

    @classmethod
    def load(cls, path: Path) -> Settings:
        with path.open("rb") as file:
            return cls.model_validate(tomllib.load(file))


class Shot(Strict):
    id: Slug
    game: str = Field(min_length=1)
    # The archive's game folder, when it isn't the game's name.
    folder: str | None = None
    # The capture's file name without extension, as the NVIDIA app named it.
    capture: str = Field(min_length=1)
    caption: str = Field(min_length=1)

    @property
    def game_folder(self) -> str:
        return self.folder or self.game


class ShotList(Strict):
    shot: list[Shot] = Field(min_length=1)

    @classmethod
    def load(cls, path: Path) -> ShotList:
        with path.open("rb") as file:
            shots = cls.model_validate(tomllib.load(file))
        ids = [shot.id for shot in shots.shot]
        duplicates = sorted({i for i in ids if ids.count(i) > 1})
        if duplicates:
            raise ValueError(f"{path}: duplicate shot ids: {', '.join(duplicates)}")
        return shots


# The manifest.


class Family(StrEnum):
    """How an encoding stores HDR."""

    RAW_HDR = "raw-hdr"
    GAIN_MAP = "gain-map"
    FLOAT = "float"
    SDR = "sdr"


class Display(StrEnum):
    """How the page shows a file."""

    IMG = "img"
    JXR_CANVAS = "jxr-canvas"


class VariantInfo(Strict):
    id: Slug
    family: Family
    label: str
    container: str
    encoding: str
    signaling: str
    made_with: str
    display: Display
    notes: str


class SubjectKind(StrEnum):
    CHART = "chart"
    SHOT = "shot"


class FileEntry(Strict):
    variant: Slug
    # Relative to the site's root.
    url: str
    bytes: int = Field(ge=0)
    # Settings particular to this file, such as an Ultra HDR's SDR white.
    settings: str


class Subject(Strict):
    id: Slug
    kind: SubjectKind
    title: str
    subtitle: str
    description: str
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    white_bar: bool
    thumbnail: str | None
    # The share of the picture brighter than SDR white, 0 to 1, if known: what
    # lights a display up past SDR, and so what its brightness limiter answers.
    bright_share: float | None = Field(ge=0, le=1)
    files: list[FileEntry]


class Manifest(Strict):
    built: str
    tools: dict[str, str]
    variants: list[VariantInfo]
    charts: list[Subject]
    shots: list[Subject]
