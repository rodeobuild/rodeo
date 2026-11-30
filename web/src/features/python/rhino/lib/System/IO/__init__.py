"""System.IO: Path (text work on file names) and File (read and write whole files)."""

from . import _io

from ._io import File, Path  # noqa: F401

__all__ = ["File", "Path"]
