"""ICC v4.4 profiles for BT.2100 PQ and HLG, with a `cicp` tag.

An image can say it is PQ or HLG in two ways: with CICP code points (an
AVIF `nclx` box, a PNG `cICP` chunk) or with an ICC profile. ICC curves can't
go past 1.0, so ICC v4.4 added the `cicp` tag: an application that reads it
knows the real transfer function and ignores the curves. The page tests
whether browsers read it.

The curves are a fallback for applications that ignore the `cicp` tag. They
show the image as SDR clipped at 203 nits (BT.2408's reference white), the
same rendition as the SDR clip variant, rather than the near-black image a
curve to 10,000 nits would give.
"""

from __future__ import annotations

import hashlib
import struct
from enum import StrEnum

import numpy as np
from numpy.typing import NDArray

from hdrtest.color import (
    HLG_PEAK_NITS,
    HLG_SYSTEM_GAMMA,
    REFERENCE_WHITE_NITS,
    Float32Array,
    pq_eotf,
)


class Transfer(StrEnum):
    PQ = "pq"
    HLG = "hlg"


# H.273 code points.
CICP_PRIMARIES_BT2020 = 9
CICP_TRANSFER = {Transfer.PQ: 16, Transfer.HLG: 18}
CICP_MATRIX_IDENTITY = 0

_BT2020_XY = ((0.708, 0.292), (0.170, 0.797), (0.131, 0.046))
_D65_XY = (0.3127, 0.3290)
# The ICC PCS illuminant, D50.
_D50_XYZ = np.array([0.9642, 1.0, 0.8249])
_BRADFORD = np.array(
    [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]
)
_CURVE_POINTS = 4096
_DATE = (2026, 12, 21, 0, 0, 0)


def _xyz(xy: tuple[float, float]) -> NDArray[np.float64]:
    x, y = xy
    return np.array([x / y, 1.0, (1 - x - y) / y])


def rgb_to_xyz_d50() -> NDArray[np.float64]:
    """BT.2020 linear RGB to XYZ, adapted from D65 to D50 with Bradford."""
    primaries = np.stack([_xyz(xy) for xy in _BT2020_XY], axis=1)
    white = _xyz(_D65_XY)
    scale = np.linalg.solve(primaries, white)
    to_xyz = primaries * scale
    adapted: NDArray[np.float64] = chromatic_adaptation() @ to_xyz
    return adapted


def chromatic_adaptation() -> NDArray[np.float64]:
    """Bradford adaptation from D65 to D50: the `chad` tag."""
    source = _BRADFORD @ _xyz(_D65_XY)
    target = _BRADFORD @ _D50_XYZ
    adaptation: NDArray[np.float64] = (
        np.linalg.inv(_BRADFORD) @ np.diag(target / source) @ _BRADFORD
    )
    return adaptation


def fallback_curve(transfer: Transfer) -> Float32Array:
    """Signal to linear light for applications that ignore `cicp`: the
    display light in units of 203 nits, clipped at 1."""
    signal = np.linspace(0.0, 1.0, _CURVE_POINTS, dtype=np.float32)
    nits: NDArray[np.float64]
    if transfer is Transfer.PQ:
        nits = pq_eotf(signal).astype(np.float64)
    else:
        a = 0.17883277
        b = 1 - 4 * a
        c = 0.5 - a * np.log(4 * a)
        scene = np.where(signal <= 0.5, signal**2 / 3, (np.exp((signal - c) / a) + b) / 12)
        nits = HLG_PEAK_NITS * np.power(scene, HLG_SYSTEM_GAMMA)
    return np.clip(nits / REFERENCE_WHITE_NITS, 0.0, 1.0).astype(np.float32)


def _s15f16(value: float) -> bytes:
    return struct.pack(">i", round(value * 65536))


def _xyz_tag(xyz: NDArray[np.float64]) -> bytes:
    return b"XYZ \0\0\0\0" + b"".join(_s15f16(float(v)) for v in xyz)


def _mluc(text: str) -> bytes:
    encoded = text.encode("utf-16-be")
    return (
        b"mluc\0\0\0\0" + struct.pack(">II2s2sII", 1, 12, b"en", b"US", len(encoded), 28) + encoded
    )


def _curv(curve: Float32Array) -> bytes:
    values = np.round(np.clip(curve, 0.0, 1.0) * 65535).astype(">u2")
    return b"curv\0\0\0\0" + struct.pack(">I", len(values)) + values.tobytes()


def _cicp(transfer: Transfer) -> bytes:
    return b"cicp\0\0\0\0" + bytes(
        [CICP_PRIMARIES_BT2020, CICP_TRANSFER[transfer], CICP_MATRIX_IDENTITY, 1]
    )


def _padded(data: bytes) -> bytes:
    return data + b"\0" * (-len(data) % 4)


def rec2100_profile(transfer: Transfer) -> bytes:
    """An ICC v4.4 display profile for BT.2100 PQ or HLG, with a `cicp` tag."""
    matrix = rgb_to_xyz_d50()
    curve = _curv(fallback_curve(transfer))
    name = {Transfer.PQ: "Rec. 2100 PQ", Transfer.HLG: "Rec. 2100 HLG"}[transfer]
    # The three TRC tags share one copy of the curve.
    tags: list[tuple[bytes, bytes]] = [
        (b"desc", _mluc(name)),
        (b"cprt", _mluc("No copyright, use freely")),
        (b"wtpt", _xyz_tag(_D50_XYZ)),
        (
            b"chad",
            b"sf32\0\0\0\0" + b"".join(_s15f16(float(v)) for v in chromatic_adaptation().flat),
        ),
        (b"rXYZ", _xyz_tag(matrix[:, 0])),
        (b"gXYZ", _xyz_tag(matrix[:, 1])),
        (b"bXYZ", _xyz_tag(matrix[:, 2])),
        (b"rTRC", curve),
        (b"gTRC", curve),
        (b"bTRC", curve),
        (b"cicp", _cicp(transfer)),
    ]
    table_size = 4 + 12 * len(tags)
    offset = 128 + table_size
    entries: list[bytes] = []
    blobs: list[bytes] = []
    placed: dict[bytes, int] = {}
    for signature, data in tags:
        if data not in placed:
            placed[data] = offset
            blobs.append(_padded(data))
            offset += len(_padded(data))
        entries.append(struct.pack(">4sII", signature, placed[data], len(data)))
    body = struct.pack(">I", len(tags)) + b"".join(entries) + b"".join(blobs)
    size = 128 + len(body)
    header = bytearray(128)
    struct.pack_into(">I", header, 0, size)
    header[8:12] = bytes([4, 0x40, 0, 0])
    header[12:24] = b"mntrRGB XYZ "
    struct.pack_into(">6H", header, 24, *_DATE)
    header[36:40] = b"acsp"
    header[68:80] = b"".join(_s15f16(float(v)) for v in _D50_XYZ)
    profile = bytearray(header + body)
    # The profile ID is the MD5 of the profile with the flags, rendering
    # intent and ID fields zeroed, which they already are.
    profile[84:100] = hashlib.md5(bytes(profile), usedforsecurity=False).digest()
    return bytes(profile)
