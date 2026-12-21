"""Variants of an Ultra HDR JPEG with only one kind of gain map metadata.

An Ultra HDR file is two JPEGs, one after the other: the primary (SDR)
image and the gain map. Its gain map metadata can come in two forms, and
hdrshot and Theia write both:

* XMP, Google's original Ultra HDR format: `hdrgm` properties in each
  image's XMP, and a `GContainer` directory in the primary's XMP that gives
  the gain map's length.
* ISO 21496-1: an APP2 segment in each image, a short one in the primary
  and the full metadata in the gain map.

Either way the primary's MPF (CIPA multi-picture) segment says where the
gain map starts. Taking segments out moves the gain map, so its MPF entry
and the GContainer length are written again.
"""

from __future__ import annotations

import re
import struct
from dataclasses import dataclass
from enum import StrEnum

SOI = b"\xff\xd8"
_SOS = 0xDA
_APP1 = 0xE1
_APP2 = 0xE2
XMP_HEADER = b"http://ns.adobe.com/xap/1.0/\x00"
ISO_HEADER = b"urn:iso:std:iso:ts:21496:-1\x00"
MPF_HEADER = b"MPF\x00"
_MP_ENTRY_TAG = 0xB002


class Metadata(StrEnum):
    """Which gain map metadata a rewritten file keeps."""

    XMP_ONLY = "xmp-only"
    ISO_ONLY = "iso-only"


@dataclass
class Segment:
    marker: int
    payload: bytes

    def is_xmp(self) -> bool:
        return self.marker == _APP1 and self.payload.startswith(XMP_HEADER)

    def is_iso(self) -> bool:
        return self.marker == _APP2 and self.payload.startswith(ISO_HEADER)

    def is_mpf(self) -> bool:
        return self.marker == _APP2 and self.payload.startswith(MPF_HEADER)


@dataclass
class Jpeg:
    """A JPEG's marker segments before its scan, and the rest of it."""

    segments: list[Segment]
    tail: bytes

    def encode(self) -> bytes:
        parts = [SOI]
        for segment in self.segments:
            parts.append(struct.pack(">BBH", 0xFF, segment.marker, len(segment.payload) + 2))
            parts.append(segment.payload)
        parts.append(self.tail)
        return b"".join(parts)

    def offset_of(self, wanted: Segment) -> int:
        """Where `wanted`'s payload starts in the encoded file."""
        position = len(SOI)
        for segment in self.segments:
            if segment is wanted:
                return position + 4
            position += 4 + len(segment.payload)
        raise ValueError("segment not in this JPEG")


def parse(data: bytes) -> Jpeg:
    """Splits a JPEG at its first scan; the tail runs to the end of `data`."""
    if not data.startswith(SOI):
        raise ValueError("not a JPEG file")
    position = 2
    segments: list[Segment] = []
    while position + 4 <= len(data):
        if data[position] != 0xFF:
            raise ValueError(f"expected a marker at byte {position}")
        marker = data[position + 1]
        if marker == 0xFF:  # fill byte
            position += 1
            continue
        if marker == _SOS:
            return Jpeg(segments, data[position:])
        (length,) = struct.unpack_from(">H", data, position + 2)
        segments.append(Segment(marker, data[position + 4 : position + 2 + length]))
        position += 2 + length
    raise ValueError("no scan found")


@dataclass
class _MpEntries:
    """The MP Entry table in an MPF segment's payload."""

    little_endian: bool
    # Where each 16-byte entry starts in the payload.
    offsets: list[int]

    def read(self, payload: bytes, index: int) -> tuple[int, int]:
        """(size, offset) of entry `index`."""
        order = "<" if self.little_endian else ">"
        _, size, offset = struct.unpack_from(order + "III", payload, self.offsets[index])
        return size, offset

    def write(self, payload: bytes, index: int, size: int, offset: int) -> bytes:
        order = "<" if self.little_endian else ">"
        patched = bytearray(payload)
        struct.pack_into(order + "II", patched, self.offsets[index] + 4, size, offset)
        return bytes(patched)


def _mp_entries(payload: bytes) -> _MpEntries:
    tiff = len(MPF_HEADER)
    little = payload[tiff : tiff + 2] == b"II"
    order = "<" if little else ">"
    (ifd,) = struct.unpack_from(order + "I", payload, tiff + 4)
    (count,) = struct.unpack_from(order + "H", payload, tiff + ifd)
    for index in range(count):
        entry = tiff + ifd + 2 + index * 12
        tag, _, length, value = struct.unpack_from(order + "HHII", payload, entry)
        if tag == _MP_ENTRY_TAG:
            return _MpEntries(little, [tiff + value + i * 16 for i in range(length // 16)])
    raise ValueError("MPF segment without an MP Entry table")


def split(data: bytes) -> tuple[Jpeg, Jpeg]:
    """The primary image and the gain map of an Ultra HDR file."""
    primary_and_rest = parse(data)
    mpf = next((s for s in primary_and_rest.segments if s.is_mpf()), None)
    if mpf is None:
        raise ValueError("no MPF segment: not an Ultra HDR file")
    entries = _mp_entries(mpf.payload)
    if len(entries.offsets) < 2:
        raise ValueError("the MPF segment lists only one image")
    size, offset = entries.read(mpf.payload, 1)
    start = primary_and_rest.offset_of(mpf) + len(MPF_HEADER) + offset
    if data[start : start + 2] != SOI:
        raise ValueError("the MPF entry doesn't point at a JPEG")
    return parse(data[:start]), parse(data[start : start + size])


_ITEM = re.compile(rb"<Container:Item\b[^>]*>")
_LENGTH = re.compile(rb'Item:Length="\d+"')


def _set_gain_map_length(xmp: bytes, length: int) -> bytes:
    def fix(item: re.Match[bytes]) -> bytes:
        text = item.group(0)
        if b'Item:Semantic="GainMap"' not in text:
            return text
        return _LENGTH.sub(b'Item:Length="%d"' % length, text)

    return _ITEM.sub(fix, xmp)


def keep_only(data: bytes, metadata: Metadata) -> bytes:
    """`data`, an Ultra HDR file, with only the XMP or only the ISO metadata."""
    primary, gain_map = split(data)

    def drop(segment: Segment) -> bool:
        if metadata is Metadata.XMP_ONLY:
            return segment.is_iso()
        return segment.is_xmp()

    for image in (primary, gain_map):
        image.segments = [s for s in image.segments if not drop(s)]
    gain_map_bytes = gain_map.encode()
    for segment in primary.segments:
        if segment.is_xmp():
            segment.payload = _set_gain_map_length(segment.payload, len(gain_map_bytes))
    mpf = next(s for s in primary.segments if s.is_mpf())
    entries = _mp_entries(mpf.payload)
    # Patching the MPF payload doesn't change its length, so positions hold.
    primary_size = len(primary.encode())
    tiff = primary.offset_of(mpf) + len(MPF_HEADER)
    payload = entries.write(mpf.payload, 0, primary_size, 0)
    mpf.payload = entries.write(payload, 1, len(gain_map_bytes), primary_size - tiff)
    return primary.encode() + gain_map_bytes


def describe(data: bytes) -> dict[str, bool]:
    """Which gain map metadata each image of an Ultra HDR file has."""
    primary, gain_map = split(data)
    return {
        "primary_xmp": any(s.is_xmp() for s in primary.segments),
        "primary_iso": any(s.is_iso() for s in primary.segments),
        "gain_map_xmp": any(s.is_xmp() for s in gain_map.segments),
        "gain_map_iso": any(s.is_iso() for s in gain_map.segments),
    }
