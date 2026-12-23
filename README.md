# HDR test

A test page for HDR images on the web: **https://cheshire0xff.github.io/hdr-test/**

The same test charts and game screenshots, saved in every way the web can
carry HDR, so you can see which ones your browser shows in HDR and how they
differ:

- PQ and HLG in AVIF, PNG, JPEG XL and JPEG, signaled by CICP, by an ICC
  profile, or both;
- Ultra HDR JPEGs (1- and 3-channel gain maps, XMP or ISO 21496-1 metadata,
  full- or quarter-size maps) and AVIF gain maps (SDR or HDR base);
- JPEG XR in scRGB, as Windows and the NVIDIA app capture HDR. No browser
  decodes it, so the page does, with the `jxr` crate compiled to
  WebAssembly, and draws it on a WebGPU canvas in extended range;
- SDR references: clipped, and two tone-mapped looks.

The charts hide words and numbers in SDR white that only HDR shows. A split
viewer compares any two files of a chart or screenshot, up to one image pixel
per screen pixel. Its Isolate mode shows one file alone on black, full screen,
at a share of the screen you choose, so that an OLED's brightness limiter
answers to that file alone.

All of that is the page's Advanced level. Phones start in Simple: one chart and
the screenshots, in the main formats, with a smaller viewer. A switch at the top
changes the level, and the page remembers it. What Simple shows is listed in
`web/src/simple.ts`.

## What is where

| Path | What |
| --- | --- |
| `src/hdrtest/` | The build, in Python: draws the charts in absolute linear light, writes the PNG, ICC and Ultra HDR variants itself, runs the encoders and writes `manifest.json`. |
| `rust/jxr-wasm/` | The page's JPEG XR decoder: the `jxr` crate behind a small C ABI, for `wasm32-unknown-unknown`. |
| `rust/jxr-encode/` | Writes the charts' JPEG XR files, as float RGB like the NVIDIA app or half float RGBA like Windows. |
| `web/` | The page: TypeScript bundled by esbuild into `web/dist/`, with the HTML, CSS and fonts in `web/static/`. |
| `shots.toml` | The screenshots on the page, by their place in the screenshot archive. |
| `local.example.toml` | Where the tools and the screenshots are; copy it to `local.toml`, which git ignores. |
| `scripts/build-libavif.cmd` | Builds libavif's tools with gain map support on Windows. |

## Building

You need [uv](https://docs.astral.sh/uv/), Rust with the
`wasm32-unknown-unknown` target, Node.js, and the encoders the build runs:
[hdrshot](https://github.com/snaketech-tu/hdrshot) `hdrshot-cli`,
[Theia](https://github.com/cheshire0xff/theia)'s `theia-cli`, and
[libavif](https://github.com/AOMediaCodec/libavif) 1.4 or later with
`avifgainmaputil`, built with gain map support: `scripts/build-libavif.cmd`
builds it on Windows.

```powershell
copy local.example.toml local.toml   # then say where the tools and screenshots are
uv sync
uv run hdrtest build                 # code, charts, screenshots and manifest, into _site/
uv run hdrtest serve                 # http://127.0.0.1:8000
```

`hdrtest build --no-shots` makes only the charts, which need no screenshots;
`--force` makes every file again; `--skip-code` skips cargo and npm. Files
already made are kept, and a chart is made again only when its drawing or
`CHART_RECIPE` in `build.py` changes.

## Checks

```powershell
uv run ruff format --check .; uv run ruff check .; uv run mypy; uv run pytest
cd rust; cargo fmt --check; cargo clippy --all-targets; cargo test; cd ..
cd web; npm run check; cd ..
```

CI (`.github/workflows/ci.yml`) runs the same checks on every push and pull
request, on Linux, and fails on clippy's warnings too.

The page's types for `manifest.json` come from the pydantic `Manifest` model:
after changing it, run `npm run types` in `web/`.

## Publishing

GitHub Pages serves the `gh-pages` branch, which holds only the built site;
`_site/` is a worktree of it, ignored by `main`. In a fresh clone:

```powershell
git fetch origin gh-pages
git worktree add _site gh-pages
uv run hdrtest build
git -C _site add -A
git -C _site commit -m "Publish <what changed>"
git -C _site push origin gh-pages
```

## License

The code, the charts and the page's text are dedicated to the public domain
under [CC0 1.0](LICENSE). The published site also holds game screenshots: the
games and their art belong to their publishers, and CC0 doesn't cover them.
The fonts in `web/static/fonts/` are under the SIL Open Font License.
