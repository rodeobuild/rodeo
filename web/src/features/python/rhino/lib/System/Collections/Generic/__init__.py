"""System.Collections.Generic: List and Dictionary with .NET's method names. List[Guid]() is a List."""


class List(list):
    """A list with Add, AddRange, Count and ToArray as .NET's List has them."""

    def __class_getitem__(cls, item):
        return cls

    def Add(self, item):
        self.append(item)

    def AddRange(self, items):
        self.extend(items)

    @property
    def Count(self):
        return len(self)

    def ToArray(self):
        return list(self)


class Dictionary(dict):
    """A dictionary with Add (which refuses a key it already has), ContainsKey, TryGetValue, Keys, Values and Count."""

    def __class_getitem__(cls, item):
        return cls

    def Add(self, key, value):
        if key in self:
            raise ValueError("an item with the same key has already been added: %r" % (key,))
        self[key] = value

    def ContainsKey(self, key):
        return key in self

    def Remove(self, key):
        if key in self:
            del self[key]
            return True
        return False

    def TryGetValue(self, key):
        """(True, value) when the key is there, else (False, None)."""
        if key in self:
            return True, self[key]
        return False, None

    @property
    def Keys(self):
        return list(self.keys())

    @property
    def Values(self):
        return list(self.values())

    @property
    def Count(self):
        return len(self)
