"""Tests for rewriting an Ultra HDR file's gain map metadata, on a synthetic
file built like hdrshot's and Theia's: XMP, ISO 21496-1 and MPF segments."""

from __future__ import annotations

import struct

import pytest

from hdrtest.gainmap_jpeg import (
    ISO_HEADER,
    MPF_HEADER,
    XMP_HEADER,
    Metadata,
    describe,
    keep_only,
    split,
)

SCAN = b"\xff\xda\x00\x02" + b"scan data" + b"\xff\xd9"


def segment(marker: int, payload: bytes) -> bytes:
    return struct.pack(">BBH", 0xFF, marker, len(payload) + 2) + payload


def mpf(little_endian: bool, primary_size: int, gain_map_size: int, gain_map_offset: int) -> bytes:
    order = "<" if little_endian else ">"
    header = (b"II" if little_endian else b"MM") + struct.pack(order + "HI", 42, 8)
    entries_offset = 8 + 2 + 3 * 12 + 4
    ifd = struct.pack(order + "H", 3)
    ifd += struct.pack(order + "HHI4s", 0xB000, 7, 4, b"0100")
    ifd += struct.pack(order + "HHII", 0xB001, 4, 1, 2)
    ifd += struct.pack(order + "HHII", 0xB002, 7, 32, entries_offset)
    ifd += struct.pack(order + "I", 0)
    entries = struct.pack(order + "IIIHH", 0x030000, primary_size, 0, 0, 0)
    entries += struct.pack(order + "IIIHH", 0, gain_map_size, gain_map_offset, 0, 0)
    return MPF_HEADER + header + ifd + entries


def ultra_hdr(little_endian: bool = False) -> bytes:
    gain_map = (
        b"\xff\xd8"
        + segment(0xE1, XMP_HEADER + b'<x:xmpmeta hdrgm:Version="1.0" hdrgm:GainMapMax="5.6"/>')
        + segment(0xE2, ISO_HEADER + b"\x00\x00full gain map metadata")
        + SCAN
    )

    def primary(length: int, mpf_payload: bytes) -> bytes:
        xmp = (
            XMP_HEADER
            + b'<Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/>'
            + b'<Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="'
            + str(length).encode()
            + b'"/>'
        )
        return (
            b"\xff\xd8"
            + segment(0xE1, xmp)
            + segment(0xE2, ISO_HEADER + b"\x00\x00")
            + segment(0xE2, mpf_payload)
            + SCAN
        )

    placeholder = primary(len(gain_map), mpf(little_endian, 0, 0, 0))
    mpf_start = placeholder.index(MPF_HEADER) + len(MPF_HEADER)
    payload = mpf(little_endian, len(placeholder), len(gain_map), len(placeholder) - mpf_start)
    return primary(len(gain_map), payload) + gain_map


@pytest.mark.parametrize("little_endian", [False, True])
def test_split_finds_both_images(little_endian: bool) -> None:
    data = ultra_hdr(little_endian)
    primary, gain_map = split(data)
    assert primary.encode() + gain_map.encode() == data
    assert describe(data) == dict.fromkeys(
        ["primary_xmp", "primary_iso", "gain_map_xmp", "gain_map_iso"], True
    )


@pytest.mark.parametrize("little_endian", [False, True])
def test_xmp_only_drops_iso_and_fixes_offsets(little_endian: bool) -> None:
    result = keep_only(ultra_hdr(little_endian), Metadata.XMP_ONLY)
    assert describe(result) == {
        "primary_xmp": True,
        "primary_iso": False,
        "gain_map_xmp": True,
        "gain_map_iso": False,
    }
    primary, gain_map = split(result)
    gain_map_size = len(gain_map.encode())
    xmp = next(s for s in primary.segments if s.is_xmp()).payload
    assert f'Item:Length="{gain_map_size}"'.encode() in xmp
    assert primary.encode() + gain_map.encode() == result


def test_iso_only_drops_xmp() -> None:
    result = keep_only(ultra_hdr(), Metadata.ISO_ONLY)
    assert describe(result) == {
        "primary_xmp": False,
        "primary_iso": True,
        "gain_map_xmp": False,
        "gain_map_iso": True,
    }
    primary, gain_map = split(result)
    assert primary.encode() + gain_map.encode() == result


def test_not_ultra_hdr_is_refused() -> None:
    plain = b"\xff\xd8" + segment(0xE0, b"JFIF\x00") + SCAN
    with pytest.raises(ValueError, match="MPF"):
        split(plain)
