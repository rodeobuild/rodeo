"""clr: .NET's loader. Rodeo has no .NET assemblies, so AddReference does nothing: the namespaces scripts need are Python modules here."""


def AddReference(name):
    """Does nothing: the namespaces a script names are here already."""
    return None


def AddReferenceToFile(path):
    """Does nothing: see AddReference."""
    return None
