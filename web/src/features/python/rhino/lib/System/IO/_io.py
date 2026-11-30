"""System.IO.Path and System.IO.File over the Python file system."""

import os as _os


class Path(object):
    """System.IO.Path: joins and splits file paths as the platform does."""

    @staticmethod
    def Combine(*parts):
        return _os.path.join(*[str(p) for p in parts])

    @staticmethod
    def GetFileName(path):
        return _os.path.basename(str(path))

    @staticmethod
    def GetExtension(path):
        """The extension with its dot ('.txt'), or '' when there is none."""
        return _os.path.splitext(str(path))[1]

    @staticmethod
    def GetDirectoryName(path):
        """The folder part of the path, or None when there is none (.NET returns null)."""
        d = _os.path.dirname(str(path))
        return d if d else None

    @staticmethod
    def GetFileNameWithoutExtension(path):
        return _os.path.splitext(_os.path.basename(str(path)))[0]


class File(object):
    """System.IO.File: whole-file reads and writes. Exists is True for a file (not a folder)."""

    @staticmethod
    def Exists(path):
        return _os.path.isfile(str(path))

    @staticmethod
    def ReadAllText(path):
        with open(str(path), "r", encoding="utf-8") as fh:
            return fh.read()

    @staticmethod
    def WriteAllText(path, text):
        with open(str(path), "w", encoding="utf-8") as fh:
            fh.write(str(text))
