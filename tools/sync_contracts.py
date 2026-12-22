#!/usr/bin/env python3
# =============================================================================
# NEXUSWAVE-SERVER - tools/sync_contracts.py
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>
# GPL-3.0-or-later - see LICENSE
# =============================================================================
"""Keeps docs/contract/ equal to the OpenAPI file of NEXUSWAVE-API, which is the reference.

    python tools/sync_contracts.py            # copies it from NEXUSWAVE-API, next to this repository
    python tools/sync_contracts.py --check    # exit 1 when the copy differs from NEXUSWAVE-API
    python tools/sync_contracts.py --verify   # exit 1 when the copy was edited here (needs no NEXUSWAVE-API)

Edit the contract in NEXUSWAVE-API, never in the copy. docs/contract/SOURCE.json records the digest of the copy.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COPY = ROOT / "docs" / "contract"
RECORD = COPY / "SOURCE.json"
NAME = "nexuswave-server.openapi.json"


def read(path: Path) -> str:
    """The text of a contract with the line endings normalised, or an empty string when it is missing."""
    return path.read_text(encoding="utf-8").replace("\r\n", "\n") if path.is_file() else ""


def digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--check", action="store_true")
    group.add_argument("--verify", action="store_true")
    parser.add_argument("--api", type=Path, default=ROOT.parent / "NEXUSWAVE-API")
    options = parser.parse_args()

    current = read(COPY / NAME)
    if options.verify:
        recorded = json.loads(RECORD.read_text(encoding="utf-8"))["sha256"].get(NAME)
        differs = not current or recorded != digest(current)
    else:
        source = options.api / "openapi" / NAME
        wanted = read(source)
        if not wanted:
            print(f"CONTRACTS=FAIL {source} not found", file=sys.stderr)
            return 1
        differs = wanted != current
        if not options.check:
            COPY.mkdir(parents=True, exist_ok=True)
            (COPY / NAME).write_text(wanted, encoding="utf-8", newline="\n")
            record = {"source": "NEXUSWAVE-API", "sha256": {NAME: digest(wanted)}}
            RECORD.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8", newline="\n")
            print(f"CONTRACTS=PASS copied={int(differs)}")
            return 0

    if differs:
        print(f"CONTRACTS=FAIL {NAME} differs", file=sys.stderr)
        return 1
    print("CONTRACTS=PASS files=1")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
