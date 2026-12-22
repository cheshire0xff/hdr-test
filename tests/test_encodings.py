"""Tests for the transfer functions, the ICC profiles and the PNG writer."""

from __future__ import annotations

import hashlib
import struct
import zlib

import numpy as np
import pytest

from hdrtest.color import (
    REFERENCE_WHITE_NITS,
    bt709_to_bt2020,
    bt2020_nits_to_hlg,
    pq_eotf,
    pq_oetf,
    share_above_white,
    srgb_oetf,
)
from hdrtest.icc import Transfer, fallback_curve, rec2100_profile, rgb_to_xyz_d50
from hdrtest.png import png16, read_chunks


def nits(*values: float) -> np.ndarray[tuple[int], np.dtype[np.float32]]:
    return np.asarray(values, np.float32)


def test_pq_round_trips_and_hits_known_points() -> None:
    levels = nits(0.005, 1, 100, 203, 1000, 10000)
    assert np.allclose(pq_eotf(pq_oetf(levels)), levels, rtol=1e-4)
    # BT.2408: 203 nits is a PQ signal of 0.58; 10,000 nits is 1.
    assert pq_oetf(nits(203))[0] == pytest.approx(0.5807, abs=1e-3)
    assert pq_oetf(nits(10000))[0] == pytest.approx(1.0)


def test_hlg_reference_white_is_three_quarters() -> None:
    # BT.2408: on a 1,000-nit display, 203 nits gray is an HLG signal of 0.75.
    gray = np.full((1, 3), 203, np.float32)
    assert bt2020_nits_to_hlg(gray)[0, 0] == pytest.approx(0.75, abs=2e-3)
    assert bt2020_nits_to_hlg(np.full((1, 3), 1000, np.float32))[0, 0] == pytest.approx(1.0)


def test_bt709_white_stays_white_in_bt2020() -> None:
    white = bt709_to_bt2020(np.ones((1, 3), np.float32))
    assert np.allclose(white, 1.0, atol=1e-4)


def test_share_above_white_leaves_out_sdr_white_itself() -> None:
    image = np.zeros((2, 4, 3), np.float32)
    image[0, 0] = 1000.0
    image[0, 1] = REFERENCE_WHITE_NITS
    image[1, 0] = (0.0, 0.0, 5000.0)  # blue: 361 nits of luminance
    assert share_above_white(image) == 2 / 8


def test_srgb_endpoints() -> None:
    assert srgb_oetf(nits(0, 1)).tolist() == pytest.approx([0.0, 1.0])


def _tags(profile: bytes) -> dict[bytes, bytes]:
    (count,) = struct.unpack_from(">I", profile, 128)
    tags = {}
    for index in range(count):
        signature, offset, size = struct.unpack_from(">4sII", profile, 132 + index * 12)
        tags[signature] = profile[offset : offset + size]
    return tags


@pytest.mark.parametrize(("transfer", "code"), [(Transfer.PQ, 16), (Transfer.HLG, 18)])
def test_icc_profile_is_v44_with_cicp(transfer: Transfer, code: int) -> None:
    profile = rec2100_profile(transfer)
    assert struct.unpack_from(">I", profile, 0)[0] == len(profile)
    assert profile[8:12] == bytes([4, 0x40, 0, 0])
    assert profile[36:40] == b"acsp"
    tags = _tags(profile)
    assert tags[b"cicp"] == b"cicp\0\0\0\0" + bytes([9, code, 0, 1])
    assert tags[b"rTRC"] == tags[b"gTRC"] == tags[b"bTRC"]
    # The ID is the MD5 of the profile with the ID field zeroed.
    unsigned = bytearray(profile)
    unsigned[84:100] = bytes(16)
    assert profile[84:100] == hashlib.md5(bytes(unsigned), usedforsecurity=False).digest()


def test_icc_primaries_sum_to_d50() -> None:
    white = rgb_to_xyz_d50() @ np.ones(3)
    assert white == pytest.approx([0.9642, 1.0, 0.8249], abs=2e-4)


def test_fallback_curve_clips_at_reference_white() -> None:
    curve = fallback_curve(Transfer.PQ)
    assert curve[0] == 0 and curve[-1] == 1
    assert np.all(np.diff(curve) >= 0)
    # Everything above 203 nits (a PQ signal of 0.58) is white.
    assert np.all(curve[int(0.59 * len(curve)) :] == 1)


def test_png16_chunks_and_pixels() -> None:
    rgb = np.arange(2 * 3 * 3, dtype=np.uint16).reshape(2, 3, 3) * 3000
    data = png16(rgb, cicp=(9, 16, 0, 1), max_cll_nits=(1000, 400))
    chunks = read_chunks(data)
    assert [kind for kind, _ in chunks] == [b"IHDR", b"cICP", b"cLLI", b"IDAT", b"IEND"]
    assert dict(chunks)[b"cICP"] == bytes([9, 16, 0, 1])
    assert struct.unpack(">II", dict(chunks)[b"cLLI"]) == (10_000_000, 4_000_000)
    rows = np.frombuffer(zlib.decompress(dict(chunks)[b"IDAT"]), np.uint8).reshape(2, 1 + 18)
    assert np.all(rows[:, 0] == 0)
    assert np.array_equal(rows[:, 1:].copy().view(">u2").reshape(2, 3, 3), rgb)


def test_png16_icc_chunk_holds_the_profile() -> None:
    profile = rec2100_profile(Transfer.PQ)
    data = png16(np.zeros((1, 1, 3), np.uint16), icc=("Rec. 2100 PQ", profile))
    chunk = dict(read_chunks(data))[b"iCCP"]
    name, _, rest = chunk.partition(b"\0")
    assert name == b"Rec. 2100 PQ"
    assert rest[0] == 0
    assert zlib.decompress(rest[1:]) == profile
