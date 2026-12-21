"""16-bit RGB PNG files with the chunks that say how to show them.

PNG can mark an image as PQ or HLG with a `cICP` chunk (PNG third edition)
or with an ICC profile in an `iCCP` chunk, and can carry `cLLI` (content
light level). Pillow writes none of these for 16-bit RGB, so this writes the
file itself.
"""

from __future__ import annotations

import struct
import zlib

import numpy as np
from numpy.typing import NDArray


def _chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png16(
    rgb: NDArray[np.uint16],
    *,
    cicp: tuple[int, int, int, int] | None = None,
    icc: tuple[str, bytes] | None = None,
    max_cll_nits: tuple[float, float] | None = None,
) -> bytes:
    """A 16-bit RGB PNG of `rgb` (shape: height, width, 3).

    `cicp` is (primaries, transfer, matrix, full range); `icc` is a profile's
    name and bytes; `max_cll_nits` is (MaxCLL, MaxFALL) in nits.
    """
    height, width, channels = rgb.shape
    if channels != 3:
        raise ValueError(f"expected RGB, got {channels} channels")
    rows = np.empty((height, 1 + width * 6), np.uint8)
    rows[:, 0] = 0  # filter type None
    rows[:, 1:] = rgb.astype(">u2").view(np.uint8).reshape(height, width * 6)
    chunks = [_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 16, 2, 0, 0, 0))]
    if cicp is not None:
        chunks.append(_chunk(b"cICP", bytes(cicp)))
    if icc is not None:
        name, profile = icc
        chunks.append(_chunk(b"iCCP", name.encode("latin-1") + b"\0\0" + zlib.compress(profile)))
    if max_cll_nits is not None:
        # Units of 0.0001 nits.
        cll, fall = (round(value * 10000) for value in max_cll_nits)
        chunks.append(_chunk(b"cLLI", struct.pack(">II", cll, fall)))
    chunks.append(_chunk(b"IDAT", zlib.compress(rows.tobytes(), 6)))
    chunks.append(_chunk(b"IEND", b""))
    return b"\x89PNG\r\n\x1a\n" + b"".join(chunks)


def read_chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    """The chunks of a PNG file, in order: for tests and checks."""
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("not a PNG file")
    position = 8
    chunks: list[tuple[bytes, bytes]] = []
    while position < len(data):
        (length,) = struct.unpack_from(">I", data, position)
        kind = data[position + 4 : position + 8]
        chunks.append((kind, data[position + 8 : position + 8 + length]))
        position += 12 + length
    return chunks
