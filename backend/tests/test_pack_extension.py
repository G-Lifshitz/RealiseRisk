"""The zip for the Chrome Web Store, and what the store's texts say about it."""
from __future__ import annotations

import io
import json
import re
import shutil
import zipfile

import pytest

from scripts.pack_extension import ROOT, collect, pack

LISTING = (ROOT / "docs/store/listing.md").read_text(encoding="utf-8")
MANIFEST = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))


@pytest.fixture
def folder(tmp_path):
    return shutil.copytree(ROOT / "extension", tmp_path / "extension")


def test_the_zip_has_what_the_extension_needs_and_is_always_the_same(folder):
    content = pack(collect(ROOT / "extension"))
    names = zipfile.ZipFile(io.BytesIO(content)).namelist()
    assert {"manifest.json", "offscreen.html", "prompts.json", "icons/icon128.png", "ui/proof.js"} <= set(names)
    assert "vendor/readability/LICENSE-2.0.txt" in names
    assert "vendor/readability/README.md" not in names
    (folder / "manifest.json").touch()
    assert pack(collect(folder)) == content


@pytest.mark.parametrize("name", [
    "manifest.json", "icons/icon128.png", "offscreen.js", "providers.json", "ui/dom.js", "ui/fonts/league-gothic-latin.woff2",
])
def test_a_missing_file_stops_it(folder, name):
    (folder / name).unlink()
    with pytest.raises(ValueError, match=re.escape(name)):
        collect(folder)


@pytest.mark.parametrize(("line", "problem"), [
    ("import { x } from 'https://cdn.example/x.js';", "loads https://cdn.example/x.js from the internet"),
    ("await import('https://cdn.example/x.js');", "loads https://cdn.example/x.js from the internet"),
    ("await import(address);", "imports a script by address"),
    ("eval(answer);", "starts code from text"),
    ("new Function(answer)();", "starts code from text"),
    ("document.createElement('script');", "adds a script to a page"),
    ("const key = 'sk-" + "a1B2" * 8 + "';", "looks like a key"),
    ("const token = '" + "0f3a" * 8 + "';", "looks like a key"),
])
def test_remote_code_and_keys_stop_it(folder, line, problem):
    with (folder / "text.js").open("a", encoding="utf-8") as file:
        file.write(f"\n{line}\n")
    with pytest.raises(ValueError, match=re.escape(problem)):
        collect(folder)


def test_a_script_from_another_site_and_a_file_nobody_uses_stop_it(folder):
    page = folder / "panel.html"
    page.write_text(page.read_text().replace("</head>", '<script src="https://cdn.example/x.js"></script></head>'))
    (folder / "notes.txt").write_text("Do not ship this.")
    with pytest.raises(ValueError) as problems:
        collect(folder)
    assert "panel.html loads https://cdn.example/x.js" in str(problems.value)
    assert "notes.txt is never used" in str(problems.value)


def test_the_store_texts_are_about_this_version():
    summary = re.search(r"## Summary\n.*?\n> (.+?)\n", LISTING, re.S).group(1)
    assert MANIFEST["description"] == summary
    assert len(summary) <= 132  # https://developer.chrome.com/docs/extensions/reference/manifest/description
    for name in ("listing.md", "privacy-answers.md"):
        assert f"version {MANIFEST['version']}" in (ROOT / "docs/store" / name).read_text(encoding="utf-8")


def test_every_permission_has_a_reason():
    reasons = (ROOT / "docs/store/privacy-answers.md").read_text(encoding="utf-8")
    named = set(re.findall(r"^\| `(\w+)` \|", reasons, re.M))
    assert named == set(MANIFEST["permissions"])
    for host in MANIFEST.get("host_permissions", []) + MANIFEST["optional_host_permissions"]:
        assert f"`{host}`" in reasons
