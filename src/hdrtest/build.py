"""Builds the site into _site/: every chart and shot in every variant, the
manifest, and the page itself."""

from __future__ import annotations

import datetime
import hashlib
import re
import shutil
import tomllib
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from hdrtest.charts import CHARTS, Chart
from hdrtest.color import (
    REFERENCE_WHITE_NITS,
    SCRGB_NITS,
    Float32Array,
    bt709_to_bt2020,
    bt2020_nits_to_hlg,
    pq_oetf,
    share_above_white,
    srgb_oetf,
    to_unorm8,
    to_unorm16,
)
from hdrtest.gainmap_jpeg import Metadata, keep_only
from hdrtest.icc import CICP_PRIMARIES_BT2020, CICP_TRANSFER, Transfer, rec2100_profile
from hdrtest.models import FileEntry, Manifest, Settings, Shot, ShotList, Subject, SubjectKind
from hdrtest.png import png16
from hdrtest.tools import Programs, run
from hdrtest.variants import CHART_VARIANTS, EXTENSION, SAME_FILE_AS, SHOT_VARIANTS, VARIANTS, V

REPO = Path(__file__).resolve().parents[2]
WORK = REPO / "_work"
SITE = REPO / "_site"
WEB = REPO / "web"
RUST = REPO / "rust"
WASM = RUST / "target" / "wasm32-unknown-unknown" / "release" / "jxr_wasm.wasm"
JXR_ENCODE = RUST / "target" / "release" / "jxr-encode.exe"

# Bump when a chart variant's recipe changes, so cached charts are made again.
CHART_RECIPE = "2"

AVIF_RAW = ["-q", "98", "-s", "6", "-d", "10", "-y", "444"]
AVIF_GAIN_MAP = ["-q", "95", "--qgain-map", "90", "-s", "6"]
HDRSHOT_AVIF = ["--hdr", "--format", "avif", "--avif-quality", "98"]
HDRSHOT_SDR = ["--sdr", "--sdr-format", "jpeg", "--jpeg-quality", "95", "--sdr-white", "203"]
WHITE = str(round(REFERENCE_WHITE_NITS))

CHART_SETTINGS: dict[V, str] = {
    V.AVIF_PQ_HDRSHOT: "quality 98",
    V.AVIF_PQ_CICP: "quality 98",
    V.AVIF_PQ_ICC: "quality 98",
    V.AVIF_HLG: "quality 98",
    V.PNG_PQ_CICP: "lossless",
    V.PNG_PQ_ICC: "lossless",
    V.PNG_HLG: "lossless",
    V.JXL_PQ: "lossless",
    V.JPEG_PQ_ICC: "quality 95, 4:4:4",
    V.UHDR_3CH: "SDR white 203, peak cap 203 (the base clips at SDR white), base q95, map q90",
    V.UHDR_3CH_XMP: "as the 3-channel Ultra HDR",
    V.UHDR_3CH_ISO: "as the 3-channel Ultra HDR",
    V.UHDR_3CH_QUARTER: "SDR white 203, peak cap 203, base q95, map q90 at 1/4 size",
    V.UHDR_1CH: "SDR white 203, SDR peak 203 (the base clips at SDR white)",
    V.AVIF_GM_3CH: "base quality 95, gain map quality 90",
    V.AVIF_GM_1CH: "base quality 95, gain map quality 90",
    V.AVIF_GM_HDR_BASE: "base quality 95, gain map quality 90",
    V.JXR_FLOAT: "lossless",
    V.JXR_HALF: "lossless",
    V.JXR_NATIVE: "the 32-bit float file",
    V.SDR_CLIP: "white 203 nits, clipped",
    V.SDR_THEIA: "white 203, peak cap 800, quality 95",
    V.SDR_HDRSHOT: "white 203, quality 95",
    V.SDR_AVIF: "quality 95",
}

SHOT_SETTINGS: dict[V, str] = {
    V.JXR_FLOAT: "the NVIDIA app's original capture",
    V.JXR_NATIVE: "the NVIDIA app's original capture",
    V.AVIF_PQ_HDRSHOT: "the screenshot archive's copy, quality 98",
    V.UHDR_3CH: "the copy shared on Google Photos, SDR white 203, peak cap 800, base q95, map q90",
    V.UHDR_1CH: "SDR white 203, SDR peak at the 99.9th percentile",
    V.AVIF_GM_3CH: "base quality 95, gain map quality 90",
    V.AVIF_GM_1CH: "base quality 95, gain map quality 90",
    V.AVIF_GM_HDR_BASE: "base quality 95, gain map quality 90",
    V.SDR_THEIA: "white 203, peak cap 800, quality 95, as the 3-channel Ultra HDR's base",
    V.SDR_HDRSHOT: "white 203, quality 95",
}

# Wide enough for the page's screenshot cards on a high-density screen.
THUMBNAIL_WIDTH = 1280

type Log = Callable[[str], None]


def file_name(variant: V) -> str:
    return f"{SAME_FILE_AS.get(variant, variant)}.{EXTENSION[variant]}"


def _entry(variant: V, folder: Path, url: str, settings: str) -> FileEntry:
    name = file_name(variant)
    return FileEntry(
        variant=variant,
        url=f"{url}/{name}",
        bytes=(folder / name).stat().st_size,
        settings=settings,
    )


def _make_chart_files(
    chart: Chart, nits: Float32Array, scrgb: Float32Array, programs: Programs, work: Path, out: Path
) -> None:
    def path(variant: V) -> Path:
        return out / file_name(variant)

    raw = work / "master.f32"
    scrgb.tofile(raw)
    programs.jxr(chart.width, chart.height, raw, path(V.JXR_FLOAT), half=False)
    programs.jxr(chart.width, chart.height, raw, path(V.JXR_HALF), half=True)
    jxr = path(V.JXR_FLOAT)

    bt2020 = bt709_to_bt2020(nits)
    pq = pq_oetf(bt2020)
    pq16 = to_unorm16(pq)
    hlg16 = to_unorm16(bt2020_nits_to_hlg(bt2020))
    pq_profile = rec2100_profile(Transfer.PQ)
    pq_cicp = (CICP_PRIMARIES_BT2020, CICP_TRANSFER[Transfer.PQ], 0, 1)
    hlg_cicp = (CICP_PRIMARIES_BT2020, CICP_TRANSFER[Transfer.HLG], 0, 1)
    path(V.PNG_PQ_CICP).write_bytes(png16(pq16, cicp=pq_cicp))
    path(V.PNG_PQ_ICC).write_bytes(png16(pq16, icc=("Rec. 2100 PQ", pq_profile)))
    path(V.PNG_HLG).write_bytes(png16(hlg16, cicp=hlg_cicp))

    # avifenc gets plain PNGs and the signaling as options.
    plain_pq, plain_hlg, icc = work / "pq.png", work / "hlg.png", work / "rec2100-pq.icc"
    plain_pq.write_bytes(png16(pq16))
    plain_hlg.write_bytes(png16(hlg16))
    icc.write_bytes(pq_profile)
    programs.avifenc(plain_pq, path(V.AVIF_PQ_CICP), [*AVIF_RAW, "--cicp", "9/16/9"])
    programs.avifenc(
        plain_pq, path(V.AVIF_PQ_ICC), [*AVIF_RAW, "--icc", str(icc), "--cicp", "2/2/9"]
    )
    programs.avifenc(plain_hlg, path(V.AVIF_HLG), [*AVIF_RAW, "--cicp", "9/18/9"])
    Image.fromarray(to_unorm8(pq)).save(
        path(V.JPEG_PQ_ICC), quality=95, subsampling=0, icc_profile=pq_profile
    )

    programs.hdrshot(jxr, path(V.AVIF_PQ_HDRSHOT), HDRSHOT_AVIF)
    programs.hdrshot(jxr, path(V.JXL_PQ), ["--hdr", "--format", "jxl"])
    programs.hdrshot(
        jxr,
        path(V.UHDR_1CH),
        ["--hdr", "--format", "ultrahdr", "--sdr-white", WHITE, "--sdr-peak", WHITE],
    )
    programs.hdrshot(jxr, path(V.SDR_HDRSHOT), HDRSHOT_SDR)
    clipped = [
        "--sdr-white",
        WHITE,
        "--peak-cap",
        WHITE,
        "--quality",
        "95",
        "--gain-map-quality",
        "90",
    ]
    programs.theia("ultra-hdr", jxr, path(V.UHDR_3CH), [*clipped, "--gain-map-scale", "1"])
    programs.theia("ultra-hdr", jxr, path(V.UHDR_3CH_QUARTER), [*clipped, "--gain-map-scale", "4"])
    programs.theia("sdr-jpeg", jxr, path(V.SDR_THEIA), ["--sdr-white", WHITE, "--peak-cap", "800"])

    ultra_hdr = path(V.UHDR_3CH).read_bytes()
    path(V.UHDR_3CH_XMP).write_bytes(keep_only(ultra_hdr, Metadata.XMP_ONLY))
    path(V.UHDR_3CH_ISO).write_bytes(keep_only(ultra_hdr, Metadata.ISO_ONLY))
    programs.gain_map_avif(path(V.UHDR_3CH), path(V.AVIF_GM_3CH), AVIF_GAIN_MAP)
    programs.gain_map_avif(path(V.UHDR_1CH), path(V.AVIF_GM_1CH), AVIF_GAIN_MAP)
    programs.gain_map_avif(
        path(V.UHDR_3CH), path(V.AVIF_GM_HDR_BASE), [*AVIF_GAIN_MAP, "--swap-base"]
    )

    Image.fromarray(to_unorm8(srgb_oetf(nits / REFERENCE_WHITE_NITS))).save(
        path(V.SDR_CLIP), optimize=True
    )
    programs.avifenc(
        path(V.SDR_CLIP), path(V.SDR_AVIF), ["-q", "95", "-d", "8", "-y", "444", "--cicp", "1/13/6"]
    )


def build_chart(chart: Chart, programs: Programs, force: bool, log: Log) -> Subject:
    work = WORK / "charts" / chart.id
    out = SITE / "files" / "charts" / chart.id
    work.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    nits = chart.image()
    scrgb = np.ascontiguousarray(nits / SCRGB_NITS, dtype="<f4")
    fingerprint = hashlib.sha256(CHART_RECIPE.encode() + scrgb.tobytes()).hexdigest()
    stamp = work / "fingerprint.txt"
    targets = [out / file_name(variant) for variant in CHART_VARIANTS]
    up_to_date = (
        not force
        and stamp.is_file()
        and stamp.read_text() == fingerprint
        and all(target.is_file() for target in targets)
    )
    if up_to_date:
        log(f"chart {chart.id}: up to date")
    else:
        _make_chart_files(chart, nits, scrgb, programs, work, out)
        stamp.write_text(fingerprint)
        log(f"chart {chart.id}: made {len(set(targets))} files")
    url = f"files/charts/{chart.id}"
    return Subject(
        id=chart.id,
        kind=SubjectKind.CHART,
        title=chart.title,
        subtitle="",
        description=chart.description,
        width=chart.width,
        height=chart.height,
        white_bar=chart.white_bar,
        thumbnail=None,
        bright_share=round(share_above_white(nits), 4),
        files=[_entry(v, out, url, CHART_SETTINGS[v]) for v in CHART_VARIANTS],
    )


def _find_original(shot: Shot, settings: Settings) -> Path:
    folders = dict.fromkeys([shot.game_folder, shot.game])
    for root in settings.shots.originals:
        for folder in folders:
            path = root / folder / f"{shot.capture}.jxr"
            if path.is_file():
                return path
    raise FileNotFoundError(f"shot {shot.id}: no {shot.capture}.jxr in the originals folders")


_LUMINANCE = re.compile(r"max ([\d.]+) nits")
_ABOVE = re.compile(r"above 203 nits: ([\d.]+)%")


def _inspect(jxr: Path, programs: Programs, cache: Path) -> tuple[str, float | None]:
    """A sentence on the shot's peak and how much of it is brighter than SDR
    white, and that share, 0 to 1."""
    if not cache.is_file():
        cache.write_text(run([programs.tools.theia_cli, "inspect", jxr]), encoding="utf-8")
    text = cache.read_text(encoding="utf-8")
    peak, above = _LUMINANCE.search(text), _ABOVE.search(text)
    if peak is None or above is None:
        return "", None
    percent = float(above.group(1))
    sentence = (
        f"Peak {float(peak.group(1)):,.0f} nits; {percent:.1f} % of the picture "
        "is brighter than SDR white."
    )
    return sentence, round(percent / 100, 4)


def build_shot(
    shot: Shot, settings: Settings, programs: Programs, force: bool, log: Log
) -> Subject:
    out = SITE / "files" / "shots" / shot.id
    work = WORK / "shots" / shot.id
    out.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    folders = settings.shots
    archive = folders.archive / shot.game_folder / f"{shot.capture}.avif"
    shared = folders.share / shot.game_folder / f"{shot.capture} {folders.share.name}.jpg"
    made: list[str] = []

    def needed(variant: V) -> Path | None:
        path = out / file_name(variant)
        if force or not path.is_file():
            made.append(str(variant))
            return path
        return None

    if target := needed(V.JXR_FLOAT):
        shutil.copy2(_find_original(shot, settings), target)
    jxr = out / file_name(V.JXR_FLOAT)
    if target := needed(V.AVIF_PQ_HDRSHOT):
        shutil.copy2(archive, target)
    if target := needed(V.UHDR_3CH):
        if shared.is_file():
            shutil.copy2(shared, target)
        else:
            programs.theia("ultra-hdr", jxr, target, [])
    if target := needed(V.UHDR_1CH):
        programs.hdrshot(jxr, target, ["--hdr", "--format", "ultrahdr", "--sdr-white", WHITE])
    if target := needed(V.SDR_THEIA):
        programs.theia("sdr-jpeg", jxr, target, [])
    if target := needed(V.SDR_HDRSHOT):
        programs.hdrshot(jxr, target, HDRSHOT_SDR)
    for variant, source, extra in (
        (V.AVIF_GM_3CH, V.UHDR_3CH, []),
        (V.AVIF_GM_1CH, V.UHDR_1CH, []),
        (V.AVIF_GM_HDR_BASE, V.UHDR_3CH, ["--swap-base"]),
    ):
        if target := needed(variant):
            programs.gain_map_avif(out / file_name(source), target, [*AVIF_GAIN_MAP, *extra])
    thumbnail = out / "thumb.jpg"
    with Image.open(out / file_name(V.SDR_THEIA)) as sdr:
        width, height = sdr.size
        if force or not thumbnail.is_file():
            size = (THUMBNAIL_WIDTH, round(THUMBNAIL_WIDTH * height / width))
            sdr.convert("RGB").resize(size, Image.Resampling.LANCZOS).save(thumbnail, quality=82)
    log(f"shot {shot.id}: " + (f"made {', '.join(made)}" if made else "up to date"))
    url = f"files/shots/{shot.id}"
    description, bright_share = _inspect(jxr, programs, work / "inspect.txt")
    return Subject(
        id=shot.id,
        kind=SubjectKind.SHOT,
        title=shot.game,
        subtitle=shot.caption,
        description=description,
        width=width,
        height=height,
        white_bar=False,
        thumbnail=f"{url}/thumb.jpg",
        bright_share=bright_share,
        files=[_entry(v, out, url, SHOT_SETTINGS[v]) for v in SHOT_VARIANTS],
    )


PROBE_SIZE = 16


def make_probes(programs: Programs, log: Log) -> None:
    """Tiny AVIF, JPEG XL and JPEG XR files the page loads to find out which
    of them the browser decodes in <img>."""
    out = SITE / "probe"
    work = WORK / "probe"
    out.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    jxr, avif, jxl = (out / f"probe.{extension}" for extension in ("jxr", "avif", "jxl"))
    if all(path.is_file() for path in (jxr, avif, jxl)):
        return
    nits = np.full((PROBE_SIZE, PROBE_SIZE, 3), REFERENCE_WHITE_NITS / 2, np.float32)
    raw = work / "probe.f32"
    np.ascontiguousarray(nits / SCRGB_NITS, dtype="<f4").tofile(raw)
    programs.jxr(PROBE_SIZE, PROBE_SIZE, raw, jxr, half=False)
    png = work / "probe.png"
    Image.fromarray(to_unorm8(srgb_oetf(nits / REFERENCE_WHITE_NITS))).save(png)
    programs.avifenc(png, avif, ["-q", "90", "-d", "8", "-y", "444"])
    programs.hdrshot(jxr, jxl, ["--hdr", "--format", "jxl"])
    log("probes: made probe.jxr, probe.avif and probe.jxl")


def build_code(log: Log) -> None:
    """The JPEG XR encoder and decoder, and the page's script."""
    run(["cargo", "build", "--release", "-p", "jxr-encode"], cwd=RUST)
    # The decoder's panic messages carry the paths of its sources, which are
    # under the home folder (Cargo's and rustup's); the site is public.
    home = Path.home()
    run(
        ["cargo", "build", "--release", "--target", "wasm32-unknown-unknown", "-p", "jxr-wasm"],
        cwd=RUST,
        env={"CARGO_ENCODED_RUSTFLAGS": f"--remap-path-prefix={home}=~"},
    )
    if str(home).encode() in WASM.read_bytes():
        raise ValueError(f"{WASM.name} still names the home folder")
    npm = shutil.which("npm")
    if npm is None:
        raise FileNotFoundError("npm is not on PATH")
    if not (WEB / "node_modules").is_dir():
        run([npm, "ci"], cwd=WEB)
    run([npm, "run", "build"], cwd=WEB)
    log("code: built jxr-encode, jxr_wasm.wasm and the page's script")


def _copy_page() -> None:
    for source in (WEB / "static", WEB / "dist"):
        shutil.copytree(source, SITE, dirs_exist_ok=True)
    shutil.copyfile(WASM, SITE / WASM.name)
    (SITE / ".nojekyll").touch()


def _remove_stale(manifest: Manifest, log: Log) -> None:
    keep = {
        (SITE / path).resolve()
        for subject in [*manifest.charts, *manifest.shots]
        for path in [
            *(f.url for f in subject.files),
            *([subject.thumbnail] if subject.thumbnail else []),
        ]
    }
    files = SITE / "files"
    for path in sorted(files.rglob("*"), reverse=True):
        if path.is_file() and path.resolve() not in keep:
            path.unlink()
            log(f"removed {path.relative_to(SITE)}")
        elif path.is_dir() and not any(path.iterdir()):
            path.rmdir()


def _jxr_version() -> str:
    with (RUST / "Cargo.lock").open("rb") as file:
        lock = tomllib.load(file)
    packages: list[dict[str, str]] = lock["package"]
    return next(p["version"] for p in packages if p["name"] == "jxr")


def build(
    settings: Settings, shots: ShotList | None, force: bool, code: bool, log: Log
) -> Manifest:
    if code:
        build_code(log)
    programs = Programs(settings.tools, JXR_ENCODE)
    SITE.mkdir(exist_ok=True)
    make_probes(programs, log)
    with ThreadPoolExecutor(max_workers=3) as pool:
        charts = list(pool.map(lambda chart: build_chart(chart, programs, force, log), CHARTS))
    shot_subjects = (
        [build_shot(shot, settings, programs, force, log) for shot in shots.shot] if shots else []
    )
    manifest = Manifest(
        built=datetime.date.today().isoformat(),
        tools={**programs.versions(), "jxr crate (JPEG XR)": _jxr_version()},
        variants=list(VARIANTS),
        charts=charts,
        shots=shot_subjects,
    )
    (SITE / "manifest.json").write_text(manifest.model_dump_json(indent=1), encoding="utf-8")
    _copy_page()
    _remove_stale(manifest, log)
    total = sum(
        f.bytes for s in [*charts, *shot_subjects] for f in s.files if f.variant != V.JXR_NATIVE
    )
    size = f"{total / 2**20:,.0f} MiB of images"
    log(f"site: {len(charts)} charts, {len(shot_subjects)} shots, {size}")
    return manifest
