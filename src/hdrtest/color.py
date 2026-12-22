"""Transfer functions and primaries: PQ, HLG and sRGB, BT.709 and BT.2020.

Charts are drawn in absolute linear light, in nits, with BT.709 primaries
(the primaries of sRGB and of scRGB). Each encoding converts from there.
"""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

type Float32Array = NDArray[np.float32]

# scRGB, the color space of float JPEG XR files: linear BT.709, 1.0 is 80 nits.
SCRGB_NITS = 80.0
# BT.2408's HDR reference white: the brightness SDR white is shown at in HDR.
REFERENCE_WHITE_NITS = 203.0
PQ_PEAK_NITS = 10000.0
# HLG is relative: BT.2100 defines its display light for a nominal peak.
HLG_PEAK_NITS = 1000.0
HLG_SYSTEM_GAMMA = 1.2

_PQ_M1 = 2610 / 16384
_PQ_M2 = 2523 / 4096 * 128
_PQ_C1 = 3424 / 4096
_PQ_C2 = 2413 / 4096 * 32
_PQ_C3 = 2392 / 4096 * 32

_HLG_A = 0.17883277
_HLG_B = 1 - 4 * _HLG_A
_HLG_C = 0.5 - _HLG_A * float(np.log(4 * _HLG_A))

# Linear BT.709 RGB to linear BT.2020 RGB (BT.2087).
BT709_TO_BT2020: Float32Array = np.array(
    [
        [0.6274040, 0.3292820, 0.0433136],
        [0.0690970, 0.9195400, 0.0113612],
        [0.0163916, 0.0880132, 0.8955950],
    ],
    dtype=np.float32,
)
BT2020_LUMA: Float32Array = np.array([0.2627, 0.6780, 0.0593], dtype=np.float32)
BT709_LUMA: Float32Array = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def share_above_white(nits: Float32Array) -> float:
    """The share of a BT.709 image's pixels, 0 to 1, brighter than SDR white.

    SDR white itself doesn't count; the margin keeps rounding from counting it.
    """
    luminance = nits @ BT709_LUMA
    return float(np.mean(luminance > REFERENCE_WHITE_NITS * 1.001))


def pq_oetf(nits: Float32Array) -> Float32Array:
    """Absolute luminance in nits to PQ signal, 0 to 1 (SMPTE ST 2084)."""
    y = np.clip(nits / PQ_PEAK_NITS, 0.0, 1.0)
    p = np.power(y, _PQ_M1)
    signal: Float32Array = np.power((_PQ_C1 + _PQ_C2 * p) / (1 + _PQ_C3 * p), _PQ_M2)
    return signal.astype(np.float32)


def pq_eotf(signal: Float32Array) -> Float32Array:
    """PQ signal, 0 to 1, to absolute luminance in nits."""
    e = np.power(np.clip(signal, 0.0, 1.0), 1 / _PQ_M2)
    y: Float32Array = np.power(np.maximum(e - _PQ_C1, 0.0) / (_PQ_C2 - _PQ_C3 * e), 1 / _PQ_M1)
    return (y * PQ_PEAK_NITS).astype(np.float32)


def hlg_oetf(scene: Float32Array) -> Float32Array:
    """Normalized scene light, 0 to 1, to HLG signal (BT.2100)."""
    e = np.clip(scene, 0.0, 1.0)
    low = np.sqrt(3 * e)
    high = _HLG_A * np.log(np.maximum(12 * e - _HLG_B, 1e-12)) + _HLG_C
    return np.where(e <= 1 / 12, low, high).astype(np.float32)


def bt2020_nits_to_hlg(rgb_nits: Float32Array) -> Float32Array:
    """Display light in nits (linear BT.2020) to HLG signal, for BT.2100's
    1,000-nit reference display: the inverse OOTF, then the OETF.

    Light above the display's 1,000 nits clips, as HLG can't hold it.
    """
    display = np.clip(rgb_nits / HLG_PEAK_NITS, 0.0, 1.0)
    luminance = display @ BT2020_LUMA
    scene_luminance = np.power(np.maximum(luminance, 1e-12), 1 / HLG_SYSTEM_GAMMA)
    gain = np.power(scene_luminance, 1 - HLG_SYSTEM_GAMMA)
    scene = display * gain[..., None]
    return hlg_oetf(scene.astype(np.float32))


def srgb_oetf(linear: Float32Array) -> Float32Array:
    """Linear light, 0 to 1, to the sRGB signal."""
    x = np.clip(linear, 0.0, 1.0)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055).astype(
        np.float32
    )


def bt709_to_bt2020(rgb: Float32Array) -> Float32Array:
    """Linear BT.709 RGB to linear BT.2020 RGB, on the last axis."""
    return (rgb @ BT709_TO_BT2020.T).astype(np.float32)


def to_unorm16(signal: Float32Array) -> NDArray[np.uint16]:
    """A 0-to-1 signal to 16-bit code values."""
    return np.round(np.clip(signal, 0.0, 1.0) * 65535).astype(np.uint16)


def to_unorm8(signal: Float32Array) -> NDArray[np.uint8]:
    """A 0-to-1 signal to 8-bit code values."""
    return np.round(np.clip(signal, 0.0, 1.0) * 255).astype(np.uint8)
