"""The test charts, drawn in absolute linear light.

Each chart is an array of shape (height, width, 3): linear BT.709 RGB in
nits. Nothing in them is outside the sRGB gamut, so every encoding can hold
them; only their brightness goes past SDR white. The drawing code works at
twice the chart's size, which is then averaged down in linear light, so text
edges are smooth and stay as bright as the text around them.

The hidden-text charts rely on SDR clipping at SDR white (203 nits): the
text and its background both become white in SDR, and only HDR tells them
apart. Their SDR renditions are therefore made by clipping at 203 nits.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from hdrtest.color import REFERENCE_WHITE_NITS, Float32Array, pq_eotf, pq_oetf

BACKGROUND_NITS = 5.0
LABEL_NITS = 120.0
DIM_NITS = 60.0
# Text on the shadows chart stays dim, so its glare doesn't hide the near-black squares.
SHADOW_LABEL_NITS = 25.0
WHITE = REFERENCE_WHITE_NITS

_FONT_DIR = Path("C:/Windows/Fonts")
_FONTS = {
    True: ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"],
    False: ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"],
}


@cache
def font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    """A system font: Segoe UI on Windows, else Arial or DejaVu Sans."""
    for name in _FONTS[bold]:
        for path in (_FONT_DIR / name, Path(name)):
            try:
                return ImageFont.truetype(str(path), size)
            except OSError:
                continue
    raise RuntimeError("no usable font: install Segoe UI, Arial or DejaVu Sans")


type Rgb = tuple[float, float, float]


def gray(nits: float) -> Rgb:
    return (nits, nits, nits)


class Canvas:
    """A chart being drawn: shapes and antialiased text blended in linear light."""

    def __init__(self, width: int, height: int, background: float = BACKGROUND_NITS) -> None:
        self.width = width
        self.height = height
        self.nits: Float32Array = np.full((height, width, 3), background, np.float32)

    def _paint(self, draw: Callable[[ImageDraw.ImageDraw], None], color: Rgb) -> None:
        mask = Image.new("L", (self.width, self.height), 0)
        draw(ImageDraw.Draw(mask))
        box = mask.getbbox()
        if box is None:
            return
        left, top, right, bottom = box
        coverage = np.asarray(mask.crop(box), np.float32)[..., None] / 255
        region = self.nits[top:bottom, left:right]
        region[:] = region * (1 - coverage) + np.asarray(color, np.float32) * coverage

    def rect(self, left: int, top: int, right: int, bottom: int, color: Rgb) -> None:
        """Fills the box; right and bottom are exclusive."""
        self.nits[top:bottom, left:right] = np.asarray(color, np.float32)

    def text(
        self,
        xy: tuple[int, int],
        text: str,
        size: int,
        color: Rgb,
        *,
        anchor: str = "mm",
        bold: bool = True,
    ) -> None:
        self._paint(
            lambda d: d.text(xy, text, font=font(size, bold), fill=255, anchor=anchor),
            color,
        )


def _hdr_check() -> Float32Array:
    c = Canvas(3840, 2160)
    c.text((1920, 160), "HDR check", 110, gray(LABEL_NITS))
    c.rect(240, 330, 3600, 1650, gray(WHITE))
    c.text((1920, 1000), "HDR", 1000, gray(1000))
    lines = (
        "In HDR the band is plain SDR white and the word is brighter still.",
        "In SDR the word disappears into the white, or the band turns gray to keep it.",
    )
    for index, line in enumerate(lines):
        c.text((1920, 1790 + index * 100), line, 64, gray(LABEL_NITS), bold=False)
    c.text(
        (1920, 2000),
        "Band: 203 nits, SDR white. Word: 1,000 nits.",
        52,
        gray(DIM_NITS),
        bold=False,
    )
    return c.nits


SDR_WHITE_LEVELS = (80, 100, 120, 140, 160, 180, 203, 240, 280, 320, 400, 480)


def _sdr_white() -> Float32Array:
    c = Canvas(3840, 1080)
    c.text((1920, 110), "SDR white finder", 96, gray(LABEL_NITS))
    c.text(
        (1920, 225),
        "Which patch matches the white bar under the image? That is where this "
        "format puts SDR white.",
        60,
        gray(LABEL_NITS),
        bold=False,
    )
    width = 3840 // len(SDR_WHITE_LEVELS)
    for index, level in enumerate(SDR_WHITE_LEVELS):
        left = index * width
        c.text((left + width // 2, 345), str(level), 64, gray(LABEL_NITS))
        c.rect(left + 6, 400, left + width - 6, 1080, gray(level))
    return c.nits


LADDER_ROWS = (
    (203, 250, 300, 400, 500, 600, 800, 1000, 1200),
    (1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000),
)
LADDER_TEXT_GAIN = 1.25


def _ladder() -> Float32Array:
    c = Canvas(3840, 2160)
    c.text((1920, 120), "Peak ladder", 110, gray(LABEL_NITS))
    c.text(
        (1920, 240),
        "Each square holds its own number, written 25 % brighter than the square.",
        64,
        gray(LABEL_NITS),
        bold=False,
    )
    size, gap = 380, 26
    for row, levels in enumerate(LADDER_ROWS):
        top = 380 + row * 680
        left = (3840 - len(levels) * size - (len(levels) - 1) * gap) // 2
        for index, level in enumerate(levels):
            x = left + index * (size + gap)
            c.rect(x, top, x + size, top + size, gray(level))
            c.text(
                (x + size // 2, top + size // 2), str(level), 128, gray(level * LADDER_TEXT_GAIN)
            )
            c.text((x + size // 2, top + size + 60), str(level), 56, gray(LABEL_NITS))
    lines = (
        "In HDR the numbers show up to about your display's peak. Past it the squares go "
        "blank where the display clips,",
        "or stay readable but dimmer where it tone-maps.",
        "In SDR the squares are white, or gray steps where the browser tone-maps the image "
        "down to SDR.",
    )
    for index, line in enumerate(lines):
        c.text((1920, 1720 + index * 90), line, 60, gray(LABEL_NITS), bold=False)
    return c.nits


RAMPS: tuple[tuple[str, Rgb], ...] = (
    ("white", (1, 1, 1)),
    ("red", (1, 0, 0)),
    ("green", (0, 1, 0)),
    ("blue", (0, 0, 1)),
    ("cyan", (0, 1, 1)),
    ("magenta", (1, 0, 1)),
    ("yellow", (1, 1, 0)),
)
RAMP_TICKS = (0.1, 1, 10, 100, 203, 400, 1000, 2000, 4000, 10000)


def _ramps() -> Float32Array:
    c = Canvas(3840, 2160)
    c.text((1920, 110), "Ramps from black to 10,000 nits", 96, gray(LABEL_NITS))
    c.text(
        (1920, 215),
        "Even steps of PQ signal from left to right. Where a ramp stops changing, "
        "the display or the format clips it.",
        56,
        gray(LABEL_NITS),
        bold=False,
    )
    x0, x1 = 300, 3700
    signal = (np.arange(x1 - x0, dtype=np.float32) + 0.5) / (x1 - x0)
    nits = pq_eotf(signal)
    height, step, top = 190, 220, 320
    for index, (name, color) in enumerate(RAMPS):
        y = top + index * step
        ramp = nits[None, :, None] * np.asarray(color, np.float32)[None, None, :]
        c.nits[y : y + height, x0:x1] = np.broadcast_to(ramp, (height, x1 - x0, 3))
        c.text((x0 - 30, y + height // 2), name, 56, gray(LABEL_NITS), anchor="rm", bold=False)
    bottom = top + len(RAMPS) * step - (step - height)
    for level in RAMP_TICKS:
        x = x0 + round(float(pq_oetf(np.asarray([level], np.float32))[0]) * (x1 - x0))
        is_white = level == WHITE
        tick = gray(LABEL_NITS if is_white else DIM_NITS)
        c.rect(x - 2, bottom + 12, x + 3, bottom + 60, tick)
        c.rect(x - 2, top - 60, x + 3, top - 12, tick)
        label = f"{level:g}"
        c.text((x, bottom + 105), label, 48, gray(LABEL_NITS), bold=is_white)
    c.text(
        (1920, bottom + 200),
        "nits; 203 is SDR white",
        48,
        gray(DIM_NITS),
        bold=False,
    )
    return c.nits


SHADOW_LEVELS = (0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5)
SHADOW_TEXT_GAIN = 2.0


def _shadows() -> Float32Array:
    c = Canvas(3840, 1080, background=0.0)
    c.text((1920, 100), "Shadows", 96, gray(SHADOW_LABEL_NITS))
    c.text(
        (1920, 200),
        "Each square holds its own number, written twice as bright, on black (0 nits).",
        56,
        gray(SHADOW_LABEL_NITS),
        bold=False,
    )
    size, gap = 330, 30
    left = (3840 - len(SHADOW_LEVELS) * size - (len(SHADOW_LEVELS) - 1) * gap) // 2
    for index, level in enumerate(SHADOW_LEVELS):
        x = left + index * (size + gap)
        c.rect(x, 330, x + size, 330 + size, gray(level))
        c.text((x + size // 2, 330 + size // 2), f"{level:g}", 90, gray(level * SHADOW_TEXT_GAIN))
        c.text((x + size // 2, 330 + size + 55), f"{level:g}", 52, gray(SHADOW_LABEL_NITS))
    lines = (
        "8-bit SDR at a 203-nit white has steps of about 0.06 nits near black, so its darkest "
        "squares merge.",
        "PQ keeps them; whether you see them depends on the display's black and how it "
        "treats near-black.",
    )
    for index, line in enumerate(lines):
        c.text((1920, 840 + index * 80), line, 52, gray(SHADOW_LABEL_NITS), bold=False)
    return c.nits


# The drawing functions draw at this many times the chart's size.
DRAW_SCALE = 2


@dataclass(frozen=True)
class Chart:
    id: str
    title: str
    description: str
    # The size of the chart's files.
    width: int
    height: int
    render: Callable[[], Float32Array]
    # The page draws CSS white right under the image, to compare against.
    white_bar: bool = False

    def image(self) -> Float32Array:
        """The chart at its own size: the drawing, averaged down in linear light."""
        nits = self.render()
        drawn = (self.height * DRAW_SCALE, self.width * DRAW_SCALE, 3)
        if nits.shape != drawn:
            raise ValueError(f"chart {self.id} drew {nits.shape}, not {drawn}")
        blocks = nits.reshape(self.height, DRAW_SCALE, self.width, DRAW_SCALE, 3)
        small: Float32Array = blocks.mean(axis=(1, 3), dtype=np.float32)
        return small


CHARTS: tuple[Chart, ...] = (
    Chart(
        "hdr-check",
        "HDR check",
        "A word at 1,000 nits in a band at 203 nits, SDR white. In HDR the band is plain "
        "white and the word brighter still. In SDR the word disappears into the white or, "
        "where the browser tone-maps HDR down to SDR, stays in a band turned gray.",
        1920,
        1080,
        _hdr_check,
    ),
    Chart(
        "sdr-white",
        "SDR white finder",
        "Gray patches from 80 to 480 nits above a CSS white bar. The patch that matches "
        "the bar is where the browser puts this format's SDR white: absolute formats (PQ, "
        "JPEG XR) depend on your display's SDR brightness setting, relative ones (gain "
        "maps, HLG) don't.",
        1920,
        540,
        _sdr_white,
        white_bar=True,
    ),
    Chart(
        "ladder",
        "Peak ladder",
        "Squares from 203 to 8,000 nits, each with its number written 25 % brighter. In "
        "HDR a number shows while the display can still go brighter than its square: "
        "where the display clips, its peak lies between the last readable number and the "
        "next one. Where the browser tone-maps, the numbers stay readable far past the peak. "
        "Chrome on Windows tone-maps PQ images to the display: on a 1,000-nit OLED the "
        "numbers read up to 5,000 in the AVIF without metadata and up to 8,000 in the one "
        "whose metadata gives a 10,000-nit peak, but only up to 800 in the JPEG XR, which "
        "the page draws on a canvas the browser doesn't tone-map, with SDR white set to "
        "Windows' own. The readings were the same at every size in Isolate: that OLED's "
        "brightness limiter dims the whole picture, not its brightest parts. In SDR the "
        "squares are white, or gray steps where the browser tone-maps.",
        1920,
        1080,
        _ladder,
    ),
    Chart(
        "ramps",
        "Ramps",
        "White, primaries and secondaries from black to 10,000 nits in even PQ steps. "
        "Shows where each channel clips and how tone mapping bends bright colors.",
        1920,
        1080,
        _ramps,
    ),
    Chart(
        "shadows",
        "Shadows",
        "Near-black squares from 0.005 to 5 nits on true black, each with its number "
        "written twice as bright. PQ can hold all of them; 8-bit SDR can't.",
        1920,
        540,
        _shadows,
    ),
)
