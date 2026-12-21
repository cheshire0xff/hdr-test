"""hdrtest: builds and serves the HDR test page.

hdrtest build [--force] [--no-shots] [--skip-code]
hdrtest serve [--port 8000]
hdrtest schema
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence

from hdrtest.build import REPO, SITE, WEB, build
from hdrtest.models import Manifest, Settings, ShotList
from hdrtest.serve import serve
from hdrtest.tools import ToolError

SETTINGS = REPO / "local.toml"
SHOTS = REPO / "shots.toml"
SCHEMA = WEB / "src" / "generated" / "manifest.schema.json"


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="hdrtest", description="Builds and serves the HDR test page."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser(
        "build", help="make the files, the manifest and the page in _site/"
    )
    build_parser.add_argument("--force", action="store_true", help="make every file again")
    build_parser.add_argument(
        "--no-shots", action="store_true", help="charts only, without the screenshots"
    )
    build_parser.add_argument(
        "--skip-code", action="store_true", help="don't build the Rust and TypeScript code first"
    )
    serve_parser = commands.add_parser("serve", help="serve _site/ on 127.0.0.1")
    serve_parser.add_argument("--port", type=int, default=8000)
    commands.add_parser(
        "schema", help=f"write the manifest's JSON schema to {SCHEMA.relative_to(REPO)}"
    )
    args = parser.parse_args(argv)

    if args.command == "schema":
        SCHEMA.parent.mkdir(parents=True, exist_ok=True)
        schema = Manifest.model_json_schema(mode="serialization")
        SCHEMA.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {SCHEMA.relative_to(REPO)}")
        return 0
    if args.command == "serve":
        serve(SITE, args.port)
        return 0
    if not SETTINGS.is_file():
        print(
            f"hdrtest: {SETTINGS.name} is missing: copy local.example.toml and fill it in",
            file=sys.stderr,
        )
        return 2
    try:
        settings = Settings.load(SETTINGS)
        shots = None if args.no_shots else ShotList.load(SHOTS)
        build(settings, shots, force=args.force, code=not args.skip_code, log=print)
    except (ToolError, FileNotFoundError, ValueError) as error:
        print(f"hdrtest: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
