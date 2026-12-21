"""The encodings the page tests, and what the page says about each."""

from __future__ import annotations

from enum import StrEnum

from hdrtest.models import Display, Family, VariantInfo


class V(StrEnum):
    """Variant ids: also the file names, before the extension."""

    AVIF_PQ_HDRSHOT = "avif-pq-hdrshot"
    AVIF_PQ_CICP = "avif-pq-cicp"
    AVIF_PQ_ICC = "avif-pq-icc"
    AVIF_HLG = "avif-hlg"
    PNG_PQ_CICP = "png-pq-cicp"
    PNG_PQ_ICC = "png-pq-icc"
    PNG_HLG = "png-hlg"
    JXL_PQ = "jxl-pq"
    JPEG_PQ_ICC = "jpeg-pq-icc"
    UHDR_3CH = "uhdr-3ch"
    UHDR_3CH_XMP = "uhdr-3ch-xmp"
    UHDR_3CH_ISO = "uhdr-3ch-iso"
    UHDR_3CH_QUARTER = "uhdr-3ch-quarter"
    UHDR_1CH = "uhdr-1ch"
    AVIF_GM_3CH = "avif-gm-3ch"
    AVIF_GM_1CH = "avif-gm-1ch"
    AVIF_GM_HDR_BASE = "avif-gm-hdr-base"
    JXR_FLOAT = "jxr-float"
    JXR_HALF = "jxr-half"
    JXR_NATIVE = "jxr-native"
    SDR_CLIP = "sdr-clip"
    SDR_THEIA = "sdr-theia"
    SDR_HDRSHOT = "sdr-hdrshot"
    SDR_AVIF = "sdr-avif"


EXTENSION: dict[V, str] = {
    V.AVIF_PQ_HDRSHOT: "avif",
    V.AVIF_PQ_CICP: "avif",
    V.AVIF_PQ_ICC: "avif",
    V.AVIF_HLG: "avif",
    V.PNG_PQ_CICP: "png",
    V.PNG_PQ_ICC: "png",
    V.PNG_HLG: "png",
    V.JXL_PQ: "jxl",
    V.JPEG_PQ_ICC: "jpg",
    V.UHDR_3CH: "jpg",
    V.UHDR_3CH_XMP: "jpg",
    V.UHDR_3CH_ISO: "jpg",
    V.UHDR_3CH_QUARTER: "jpg",
    V.UHDR_1CH: "jpg",
    V.AVIF_GM_3CH: "avif",
    V.AVIF_GM_1CH: "avif",
    V.AVIF_GM_HDR_BASE: "avif",
    V.JXR_FLOAT: "jxr",
    V.JXR_HALF: "jxr",
    V.JXR_NATIVE: "jxr",
    V.SDR_CLIP: "png",
    V.SDR_THEIA: "jpg",
    V.SDR_HDRSHOT: "jpg",
    V.SDR_AVIF: "avif",
}

# The native JPEG XR test shows the float file in a plain <img>.
SAME_FILE_AS: dict[V, V] = {V.JXR_NATIVE: V.JXR_FLOAT}

CHART_VARIANTS: tuple[V, ...] = tuple(V)
SHOT_VARIANTS: tuple[V, ...] = (
    V.JXR_FLOAT,
    V.AVIF_PQ_HDRSHOT,
    V.UHDR_3CH,
    V.UHDR_1CH,
    V.AVIF_GM_3CH,
    V.AVIF_GM_1CH,
    V.AVIF_GM_HDR_BASE,
    V.SDR_THEIA,
    V.SDR_HDRSHOT,
    V.JXR_NATIVE,
)

_ABSOLUTE = (
    "Absolute: PQ stores nits, so where SDR white lands depends on how the browser places "
    "PQ against your display's SDR brightness."
)
_RELATIVE = (
    "Relative: the base's white is your display's SDR white, and the gain map adds as much "
    "as the display's headroom allows."
)

VARIANTS: tuple[VariantInfo, ...] = (
    VariantInfo(
        id=V.AVIF_PQ_HDRSHOT,
        family=Family.RAW_HDR,
        label="AVIF, PQ (hdrshot)",
        container="AVIF",
        encoding="10-bit 4:4:4, BT.2020 PQ",
        signaling="nclx 9/16/9, with CLLI and mDCV",
        made_with="hdrshot-cli --format avif --avif-quality 98, as the screenshot archive",
        display=Display.IMG,
        notes=_ABSOLUTE,
    ),
    VariantInfo(
        id=V.AVIF_PQ_CICP,
        family=Family.RAW_HDR,
        label="AVIF, PQ, CICP only",
        container="AVIF",
        encoding="10-bit 4:4:4, BT.2020 PQ",
        signaling="nclx 9/16/9 only: no CLLI, mDCV or ICC",
        made_with="avifenc -d 10 -y 444 --cicp 9/16/9 from a 16-bit PQ PNG",
        display=Display.IMG,
        notes="The same signal without content light levels: a browser that tone-maps by "
        "the content's peak may show it differently from the hdrshot file.",
    ),
    VariantInfo(
        id=V.AVIF_PQ_ICC,
        family=Family.RAW_HDR,
        label="AVIF, PQ, ICC only",
        container="AVIF",
        encoding="10-bit 4:4:4, BT.2020 PQ",
        signaling="ICC v4.4 profile with a cicp tag; nclx 2/2/9 (primaries and transfer "
        "unspecified)",
        made_with="avifenc --icc with this page's Rec. 2100 PQ profile",
        display=Display.IMG,
        notes="HDR only where the browser reads the profile's cicp tag. Elsewhere the "
        "profile's curves show SDR, clipped at 203 nits.",
    ),
    VariantInfo(
        id=V.AVIF_HLG,
        family=Family.RAW_HDR,
        label="AVIF, HLG",
        container="AVIF",
        encoding="10-bit 4:4:4, BT.2020 HLG, for a 1,000-nit display",
        signaling="nclx 9/18/9",
        made_with="avifenc -d 10 -y 444 --cicp 9/18/9 from a 16-bit HLG PNG",
        display=Display.IMG,
        notes="HLG is relative and tops out at its 1,000-nit reference display, so the "
        "brightest steps of the charts clip in the file itself.",
    ),
    VariantInfo(
        id=V.PNG_PQ_CICP,
        family=Family.RAW_HDR,
        label="PNG, PQ, cICP",
        container="PNG",
        encoding="16-bit RGB, BT.2020 PQ",
        signaling="cICP 9/16/0/1",
        made_with="this page's PNG writer",
        display=Display.IMG,
        notes=_ABSOLUTE,
    ),
    VariantInfo(
        id=V.PNG_PQ_ICC,
        family=Family.RAW_HDR,
        label="PNG, PQ, ICC only",
        container="PNG",
        encoding="16-bit RGB, BT.2020 PQ",
        signaling="iCCP: ICC v4.4 profile with a cicp tag; no cICP chunk",
        made_with="this page's PNG writer and Rec. 2100 PQ profile",
        display=Display.IMG,
        notes="HDR only where the browser reads the profile's cicp tag.",
    ),
    VariantInfo(
        id=V.PNG_HLG,
        family=Family.RAW_HDR,
        label="PNG, HLG, cICP",
        container="PNG",
        encoding="16-bit RGB, BT.2020 HLG, for a 1,000-nit display",
        signaling="cICP 9/18/0/1",
        made_with="this page's PNG writer",
        display=Display.IMG,
        notes="Relative, like the HLG AVIF.",
    ),
    VariantInfo(
        id=V.JXL_PQ,
        family=Family.RAW_HDR,
        label="JPEG XL, PQ",
        container="JPEG XL",
        encoding="lossless 16-bit, BT.2020 PQ",
        signaling="JPEG XL color encoding (PQ)",
        made_with="hdrshot-cli --format jxl",
        display=Display.IMG,
        notes="Shows only in browsers that decode JPEG XL.",
    ),
    VariantInfo(
        id=V.JPEG_PQ_ICC,
        family=Family.RAW_HDR,
        label="JPEG, PQ, ICC",
        container="JPEG",
        encoding="8-bit 4:4:4 baseline JPEG holding PQ code values, BT.2020",
        signaling="ICC v4.4 profile with a cicp tag",
        made_with="Pillow, quality 95, with this page's Rec. 2100 PQ profile",
        display=Display.IMG,
        notes="Eight bits of PQ: expect banding in the ramps and the shadows.",
    ),
    VariantInfo(
        id=V.UHDR_3CH,
        family=Family.GAIN_MAP,
        label="Ultra HDR, 3-channel (Theia)",
        container="JPEG",
        encoding="8-bit SDR base, full-size 3-channel gain map",
        signaling="XMP (hdrgm, GContainer) and ISO 21496-1, MPF",
        made_with="theia-cli ultra-hdr: Theia's SDR look as the base",
        display=Display.IMG,
        notes=_RELATIVE,
    ),
    VariantInfo(
        id=V.UHDR_3CH_XMP,
        family=Family.GAIN_MAP,
        label="Ultra HDR, XMP only",
        container="JPEG",
        encoding="as the 3-channel Ultra HDR",
        signaling="XMP (hdrgm, GContainer) only; the ISO 21496-1 segments removed",
        made_with="the 3-channel Ultra HDR, rewritten by this page's build",
        display=Display.IMG,
        notes="HDR only where the browser reads Google's original Ultra HDR XMP.",
    ),
    VariantInfo(
        id=V.UHDR_3CH_ISO,
        family=Family.GAIN_MAP,
        label="Ultra HDR, ISO only",
        container="JPEG",
        encoding="as the 3-channel Ultra HDR",
        signaling="ISO 21496-1 only; the XMP removed",
        made_with="the 3-channel Ultra HDR, rewritten by this page's build",
        display=Display.IMG,
        notes="HDR only where the browser reads ISO 21496-1 gain map metadata.",
    ),
    VariantInfo(
        id=V.UHDR_3CH_QUARTER,
        family=Family.GAIN_MAP,
        label="Ultra HDR, quarter-size map",
        container="JPEG",
        encoding="8-bit SDR base, 3-channel gain map at a quarter of the width and height",
        signaling="XMP and ISO 21496-1, MPF",
        made_with="theia-cli ultra-hdr --gain-map-scale 4",
        display=Display.IMG,
        notes="A smaller gain map blurs the HDR detail: look for halos around the hidden text.",
    ),
    VariantInfo(
        id=V.UHDR_1CH,
        family=Family.GAIN_MAP,
        label="Ultra HDR, 1-channel (hdrshot)",
        container="JPEG",
        encoding="8-bit 4:4:4 SDR base, full-size 1-channel gain map",
        signaling="XMP (hdrgm, GContainer) and ISO 21496-1, MPF",
        made_with="hdrshot-cli --format ultrahdr: hdrshot's own SDR tone map as the base",
        display=Display.IMG,
        notes="One gain for all three channels: bright colors can only get brighter, not "
        "more saturated, than the base.",
    ),
    VariantInfo(
        id=V.AVIF_GM_3CH,
        family=Family.GAIN_MAP,
        label="AVIF gain map, 3-channel",
        container="AVIF",
        encoding="8-bit SDR base, 3-channel gain map (tmap)",
        signaling="ISO 21496-1 tmap item, base nclx sRGB",
        made_with="avifgainmaputil convert from the 3-channel Ultra HDR: the same base and "
        "gain map in AV1",
        display=Display.IMG,
        notes="Shows the SDR base in browsers that don't apply AVIF gain maps.",
    ),
    VariantInfo(
        id=V.AVIF_GM_1CH,
        family=Family.GAIN_MAP,
        label="AVIF gain map, 1-channel",
        container="AVIF",
        encoding="8-bit SDR base, 1-channel gain map (tmap)",
        signaling="ISO 21496-1 tmap item, base nclx sRGB",
        made_with="avifgainmaputil convert from hdrshot's 1-channel Ultra HDR",
        display=Display.IMG,
        notes="Shows the SDR base in browsers that don't apply AVIF gain maps.",
    ),
    VariantInfo(
        id=V.AVIF_GM_HDR_BASE,
        family=Family.GAIN_MAP,
        label="AVIF gain map, HDR base",
        container="AVIF",
        encoding="HDR base (BT.709 primaries, PQ), gain map down to SDR",
        signaling="ISO 21496-1 tmap item, base nclx 1/16",
        made_with="avifgainmaputil convert --swap-base from the 3-channel Ultra HDR",
        display=Display.IMG,
        notes="Browsers that ignore gain maps show the HDR base as plain PQ; those that "
        "apply them map it down to SDR when the screen has no headroom.",
    ),
    VariantInfo(
        id=V.JXR_FLOAT,
        family=Family.FLOAT,
        label="JPEG XR, float, decoded here",
        container="JPEG XR",
        encoding="32-bit float RGB, linear scRGB (1.0 is 80 nits), as the NVIDIA app saves",
        signaling="the float pixel format means scRGB",
        made_with="decoded in this page with the jxr crate (WebAssembly), drawn on a WebGPU "
        "canvas in extended range",
        display=Display.JXR_CANVAS,
        notes="1.0 on the canvas is your SDR white, so the page places scRGB against the "
        "SDR white set at the top.",
    ),
    VariantInfo(
        id=V.JXR_HALF,
        family=Family.FLOAT,
        label="JPEG XR, half float, decoded here",
        container="JPEG XR",
        encoding="16-bit float RGBA, linear scRGB, as Windows' own HDR captures",
        signaling="the float pixel format means scRGB",
        made_with="decoded in this page, like the float file",
        display=Display.JXR_CANVAS,
        notes="Should look exactly like the 32-bit float file.",
    ),
    VariantInfo(
        id=V.JXR_NATIVE,
        family=Family.FLOAT,
        label="JPEG XR in <img>",
        container="JPEG XR",
        encoding="the 32-bit float file",
        signaling="the float pixel format means scRGB",
        made_with="the browser's own decoder, if it has one",
        display=Display.IMG,
        notes="No current browser decodes JPEG XR; a broken image here is the expected result.",
    ),
    VariantInfo(
        id=V.SDR_CLIP,
        family=Family.SDR,
        label="SDR, clipped",
        container="PNG",
        encoding="8-bit sRGB",
        signaling="none (sRGB by default)",
        made_with="this page's build: everything above 203 nits becomes white",
        display=Display.IMG,
        notes="What a clipping SDR display shows: the hidden text is gone.",
    ),
    VariantInfo(
        id=V.SDR_THEIA,
        family=Family.SDR,
        label="SDR, Theia's look",
        container="JPEG",
        encoding="8-bit sRGB, quality 95",
        signaling="none (sRGB by default)",
        made_with="theia-cli sdr-jpeg: Hable curve on mean RGB with a fade to white, white "
        "203 nits, peak at most 800 nits",
        display=Display.IMG,
        notes="Global tone mapping: highlights are compressed rather than clipped, so some "
        "hidden text shows even in SDR.",
    ),
    VariantInfo(
        id=V.SDR_HDRSHOT,
        family=Family.SDR,
        label="SDR, hdrshot's look",
        container="JPEG",
        encoding="8-bit sRGB, quality 95",
        signaling="none (sRGB by default)",
        made_with="hdrshot-cli --sdr: identity to 75 % of white, extended Reinhard above, "
        "white 203 nits",
        display=Display.IMG,
        notes="Global tone mapping driven by each pixel's brightest channel, which keeps hue "
        "but flattens bright colors.",
    ),
    VariantInfo(
        id=V.SDR_AVIF,
        family=Family.SDR,
        label="SDR, AVIF",
        container="AVIF",
        encoding="8-bit 4:4:4 sRGB",
        signaling="nclx 1/13/6",
        made_with="avifenc from the clipped SDR PNG",
        display=Display.IMG,
        notes="Should look exactly like the clipped SDR PNG.",
    ),
)

if {info.id for info in VARIANTS} != set(V):
    raise RuntimeError("every variant needs a description, and only one")
