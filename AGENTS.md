# Notes for agents

README.md says what the project is, how to build it and how to publish it.
These are the rules on top of it.

## Nothing local in public files

The repository and the site are public. Paths on the owner's PC, the
screenshot archive's location and the tools' install folders belong in
`local.toml`, which git ignores, never in code, docs or `shots.toml`.

## Before committing

Run the checks in README.md: ruff, mypy and pytest; cargo fmt, clippy and
test in `rust/`; `npm run check` in `web/`. Python passes `mypy --strict`,
the Rust code clippy's pedantic lints, and the page's TypeScript passes tsc,
typescript-eslint's strict type-checked rules and prettier. Don't silence
them with `# type: ignore`, `#[allow]`, `any` or `eslint-disable`; fix the
code.

## Pushing to `main`

GitHub takes a commit on `main` only once its checks have passed. Push it to
another branch first, wait for CI, then push the same commit to `main` or
merge a pull request.

## Screenshots

`shots.toml` names each screenshot by its game and its capture's file name.
Before adding one, look at the picture: leave out any that show a player name,
an ID, chat or other personal information. Captions say what is in the
picture, briefly.

## Charts and files

- A chart is drawn at twice its size in `charts.py` and averaged down in
  linear light; its files are made again when the drawing changes. Bump
  `CHART_RECIPE` in `build.py` when an encoder setting changes instead.
- Every variant needs an entry in `variants.py`: the page shows its label,
  encoding, signaling, maker and notes. Keep those true to the files: check
  them with `avifdec --info`, exiftool or `hdrshot-cli --info`.
- hdrshot names its output after its input, so `Programs.hdrshot` writes into
  a scratch folder and moves the file.
- The page's claims about browsers must be what you have seen a browser do,
  not what you expect.

## Publishing

Publish only when the owner asks, as README.md describes. Never edit `_site/`
by hand: the build makes it. Never force-push `gh-pages`, or rewrite its
history, without the owner's go-ahead.
