"""The in-app changelog is parsed from CHANGELOG.md at build time.

These tests keep a malformed changelog from silently rendering as an empty
panel in a shipped build.
"""

from __future__ import annotations

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHANGELOG = ROOT / "CHANGELOG.md"
CHANGELOG_TS = ROOT / "frontend" / "src" / "lib" / "changelog.ts"

RELEASE_HEADING = re.compile(r"^##\s+\[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$")


def _headings() -> list[str]:
    return [
        match.group(1)
        for line in CHANGELOG.read_text(encoding="utf-8").splitlines()
        if (match := RELEASE_HEADING.match(line))
    ]


def test_changelog_lives_at_the_repository_root() -> None:
    assert CHANGELOG.is_file()


def test_every_release_heading_uses_the_agreed_format() -> None:
    """A heading the parser cannot read would drop that release silently."""
    unparsable = [
        line
        for line in CHANGELOG.read_text(encoding="utf-8").splitlines()
        if line.startswith("## ") and not RELEASE_HEADING.match(line)
    ]
    assert not unparsable, f"unparsable release headings: {unparsable}"


def test_releases_are_newest_first_without_duplicates() -> None:
    versions = [version for version in _headings() if version.lower() != "unreleased"]

    def key(value: str) -> tuple[int, ...]:
        return tuple(int(part) for part in value.split("."))

    assert versions == sorted(versions, key=key, reverse=True)
    assert len(versions) == len(set(versions))


def test_each_bullet_is_a_single_line() -> None:
    """Bullets must not wrap: the parser has no continuation-line logic."""
    inside_list = False
    for line in CHANGELOG.read_text(encoding="utf-8").splitlines():
        if line.startswith("#"):
            inside_list = False
            continue
        if re.match(r"^[-*]\s+\S", line):
            inside_list = True
            continue
        if inside_list and line.strip() and not line.startswith(" "):
            # A bare line directly after bullets means the previous bullet was
            # wrapped, which the single-line parser would drop.
            raise AssertionError(f"wrapped bullet continuation: {line!r}")
        if not line.strip():
            inside_list = False


def test_release_has_sections_with_items() -> None:
    text = CHANGELOG.read_text(encoding="utf-8")
    blocks = re.split(r"^##\s+\[[^\]]+\][^\n]*$", text, flags=re.MULTILINE)[1:]
    for block in blocks:
        if not block.strip():
            continue
        assert "### " in block, "release has no section heading"
        assert re.search(r"^[-*]\s+\S", block, re.MULTILINE), "release has no list items"


def test_current_version_has_an_entry() -> None:
    """Shipping without a note leaves the panel describing an older version."""
    with (ROOT / "pyproject.toml").open("rb") as handle:
        version = tomllib.load(handle)["project"]["version"]
    assert f"## [{version}]" in CHANGELOG.read_text(encoding="utf-8")


def test_parser_reads_the_repository_changelog() -> None:
    """The panel is only correct if it parses the repository file itself."""
    source = CHANGELOG_TS.read_text(encoding="utf-8")
    assert "CHANGELOG.md?raw" in source
    assert "parseChangelog(changelogSource)" in source


def test_parser_recognises_every_heading_in_the_file() -> None:
    """Every release and section heading must match the parser's patterns."""
    section_heading = re.compile(r"^###\s+.+$")
    text = CHANGELOG.read_text(encoding="utf-8")
    for line in text.splitlines():
        if line.startswith("### "):
            assert section_heading.match(line), f"unparsable section: {line!r}"
        if line.startswith("#### "):
            raise AssertionError(
                f"nested section headings are not rendered: {line!r}"
            )
