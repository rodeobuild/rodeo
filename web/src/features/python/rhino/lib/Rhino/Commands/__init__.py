"""Rhino.Commands: the result of a command or a pick. Scripts compare with Result.Success, Result.Cancel and the like."""

import enum as _enum


class Result(_enum.IntEnum):
    """What a command or a pick returned. Rodeo's numbers: Success 0, Cancel 1, Nothing 2, Failure 3."""

    Success = 0
    Cancel = 1
    Nothing = 2
    Failure = 3
