"""
Make the zip for the Chrome Web Store from extension/. The same files always give the same zip, byte for byte.

    python scripts/pack_extension.py            # writes realiserisk-<version>.zip, which Git ignores
    python scripts/pack_extension.py --check    # writes nothing

Both fail if a file is missing or never used, if code would be loaded from the internet, or if something looks like a key.
"""
from __future__ import annotations

import io
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from typing import Dict, List

ROOT = Path(__file__).resolve().parents[1]
LEFT_OUT = {"vendor/readability/README.md"}
LICENSE = re.compile(r"LICENSE|OFL")
CODE = (".js", ".html", ".css", ".json")

# How one file names another: from the extension's folder, or from its own.
FROM_ROOT = re.compile(r"""getURL\(\s*['"]([^'"]+)""")
FROM_FILE = {
    ".js": re.compile(r"""(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([\w@.:/-]+)['"]"""),
    ".html": re.compile(r"""(?:src|href)\s*=\s*["']([^"']+)["']"""),
    ".css": re.compile(r"""(?:url\(\s*|@import\s+)["']?([^"')\s;]+)"""),
}
REMOTE = {
    "starts code from text": re.compile(r"\beval\s*\(|\bnew\s+Function\s*\(|\bsetTimeout\s*\(\s*['\"`]"),
    "imports a script by address": re.compile(r"\bimportScripts\s*\(|\bimport\s*\(\s*(?!['\"]\.{1,2}/)"),
    "adds a script to a page": re.compile(r"createElement\(\s*['\"]script|\bel\(\s*['\"]script|<script[^>]+src\s*=\s*[\"']?(?:https?:)?//", re.I),
}
KEYS = re.compile(
    r"\bsk-[\w-]{16,}|\bAIza[\w-]{30,}|\b(?:gsk|xai|ghp|gho|glpat|github_pat)[_-]\w{16,}|\bAKIA[A-Z\d]{16}\b|\bxox[abpr]-[\w-]{10,}"
    r"|\bBearer\s+[\w.-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY"
    r"|(?:key|token|secret|password)['\"]?\s*[:=]\s*['\"][\w+/=-]{20,}['\"]",
    re.I,
)


def _named_in(name: str, text: str) -> List[str]:
    """The files that this one uses, as paths in the extension. Addresses on the internet stay as they are."""
    if name == "manifest.json":
        return re.findall(r'"([^":*]+\.(?:js|html|css|png|json))"', text)
    kind = posixpath.splitext(name)[1]
    found = FROM_FILE[kind].findall(text) if kind in FROM_FILE else []
    here = posixpath.dirname(name)
    paths = [path if re.match(r"(?:[a-z]+:)?//", path) else posixpath.normpath(posixpath.join(here, path)) for path in found]
    return paths + (FROM_ROOT.findall(text) if kind == ".js" else [])


def collect(folder: Path) -> Dict[str, bytes]:
    """Everything that belongs in the zip, by path. Raises ValueError with every problem there is."""
    here = {
        path.relative_to(folder).as_posix(): path.read_bytes()
        for path in sorted(folder.rglob("*")) if path.is_file() and path.name != ".DS_Store"
    }
    problems = []
    used = {name for name in here if LICENSE.search(posixpath.basename(name))}
    waiting = ["manifest.json"]
    while waiting:
        name = waiting.pop()
        if name in used:
            continue
        used.add(name)
        if name not in here or not name.endswith(CODE):
            continue
        for other in _named_in(name, here[name].decode()):
            if "//" in other:
                problems.append(f"{name} loads {other} from the internet.")
            elif other not in here:
                problems.append(f"{name} needs {other}, which is missing.")
            else:
                waiting.append(other)
    if "manifest.json" not in here:
        problems.append("manifest.json is missing.")
    problems += [f"{name} is never used. Delete it, or add it to LEFT_OUT." for name in here if name not in used | LEFT_OUT]
    for name in sorted(used & here.keys()):
        text = here[name].decode(errors="replace")
        if name.endswith((".js", ".html")):
            problems += [f"{name} {what}." for what, pattern in REMOTE.items() if pattern.search(text)]
        if KEYS.search(text):
            problems.append(f"{name} has something in it that looks like a key.")  # not shown, because logs are public
    if problems:
        raise ValueError("\n".join(problems))
    return {name: here[name] for name in sorted(used)}


def pack(files: Dict[str, bytes]) -> bytes:
    """The zip. Not compressed, because another version of zlib would give other bytes. The store takes up to 2 GB."""
    result = io.BytesIO()
    with zipfile.ZipFile(result, "w", zipfile.ZIP_STORED) as archive:
        for name, content in files.items():
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3  # the same on Windows
            info.external_attr = 0o644 << 16
            archive.writestr(info, content)
    return result.getvalue()


def main() -> None:
    try:
        files = collect(ROOT / "extension")
    except ValueError as e:
        sys.exit(str(e))
    content = pack(files)
    size = f"{len(files)} files, {len(content) / 1000:.0f} KB"
    if "--check" in sys.argv[1:]:
        print(f"Ready to pack: {size}.")
        return
    target = ROOT / f"realiserisk-{json.loads(files['manifest.json'])['version']}.zip"
    target.write_bytes(content)
    print(f"{target.name}: {size}.")


if __name__ == "__main__":
    main()
