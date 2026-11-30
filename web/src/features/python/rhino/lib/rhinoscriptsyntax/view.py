"""rhinoscriptsyntax views: Rodeo has one plan view, named "Top". These calls answer for it.

Camera, target, grid, display mode and named views are kept for the run only (Rodeo's plan view has none of
them to set). Zooming is accepted and changes nothing: Rodeo frames the drawing itself. Layouts and details
aren't in Rodeo yet, so they aren't here.
"""

from . import _core as _c
from .curve import _frame, _frame_out, _is_world, _out

__all__ = [
    "AddNamedView", "CurrentView", "DeleteNamedView", "IsView", "IsViewCurrent", "IsViewMaximized",
    "IsViewPerspective", "IsViewTitleVisible", "IsWallpaper", "MaximizeRestoreView", "NamedViews", "RenameView",
    "RestoreNamedView", "ShowGrid", "ShowGridAxes", "ShowViewTitle", "ShowWorldAxes", "ViewCamera",
    "ViewCameraTarget", "ViewCPlane", "ViewDisplayMode", "ViewDisplayModeId", "ViewDisplayModeName",
    "ViewDisplayModes", "ViewNames", "ViewProjection", "ViewTarget", "ViewTitle", "ZoomBoundingBox",
    "ZoomExtents", "ZoomSelected",
]

_VIEW = "Top"
_MODES = [("Wireframe", 0), ("Shaded", 1), ("Rendered", 2)]
_CAMERA = (0.0, 0.0, 1.0)
_TARGET = (0.0, 0.0, 0.0)


def _store(name, default):
    import vs as _vs
    s = _vs._S
    if not hasattr(s, "rhino_view"):
        s.rhino_view = {}
    return s.rhino_view.setdefault(name, default)


def _put(name, value):
    _store(name, None)
    import vs as _vs
    _vs._S.rhino_view[name] = value


def _named():
    return _store("named_views", {})


def _is_plan(view):
    return view is None or str(view) == _VIEW


def _check(view, what):
    if not _is_plan(view):
        raise NotImplementedError("%s: only the plan view (Top) is in Rodeo" % what)


def ViewNames(return_names=True, view_type=0):
    """The names of the views: ["Top"]. With return_names False, the ids of the views."""
    return [_VIEW] if return_names else [_c.guid("view:" + _VIEW)]


def CurrentView(view=None, return_name=True):
    """The current view: "Top" (or with view given, makes it current, which Top already is)."""
    if view is not None:
        _check(view, "CurrentView")
    return _VIEW if return_name else _c.guid("view:" + _VIEW)


def IsView(view):
    """True for the plan view."""
    return _is_plan(view) and view is not None


def IsViewCurrent(view):
    """True for the plan view, which is always the current one."""
    return str(view) == _VIEW


def IsViewMaximized(view=None):
    """Always False: Rodeo has one view, not maximised or restored."""
    return False


def IsViewPerspective(view):
    """Always False: the plan view is parallel."""
    _check(view, "IsViewPerspective")
    return False


def IsViewTitleVisible(view=None):
    """Whether the view title shows (stored for the run; shown by default)."""
    return bool(_store("title", True))


def ShowViewTitle(view=None, show=True):
    """Shows or hides the view title for the run."""
    _put("title", bool(show))
    return bool(show)


def ViewTitle(view_id):
    """The title of the view: "Top"."""
    _check(view_id, "ViewTitle")
    return _VIEW


def MaximizeRestoreView(view=None):
    """Does nothing: the plan view is the only one. Returns False."""
    return False


def ViewCPlane(view=None, plane=None):
    """The construction plane of the view: the world XY plane (as origin, x axis, y axis; a Plane when Rhino.Geometry has one).

    Setting a plane other than the world XY plane raises NotImplementedError.
    """
    _check(view, "ViewCPlane")
    if plane is not None:
        if not _is_world(_frame(plane)):
            raise NotImplementedError("ViewCPlane: a construction plane other than the world XY plane isn't in Rodeo yet")
        return None
    return _frame_out(((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))


def ViewCamera(view=None, camera_location=None):
    """The camera's place: above the plan (0, 0, 1) by default. Set for the run when given."""
    _check(view, "ViewCamera")
    if camera_location is not None:
        _put("camera", _c.pt(camera_location))
        return None
    return _out(_store("camera", _CAMERA))


def ViewTarget(view=None, target=None):
    """The point the camera looks at: the origin by default. Set for the run when given."""
    _check(view, "ViewTarget")
    if target is not None:
        _put("target", _c.pt(target))
        return None
    return _out(_store("target", _TARGET))


def ViewCameraTarget(view=None, camera=None, target=None):
    """The camera and its target as a pair of points, or with either given, sets it for the run."""
    _check(view, "ViewCameraTarget")
    if camera is not None or target is not None:
        if camera is not None:
            _put("camera", _c.pt(camera))
        if target is not None:
            _put("target", _c.pt(target))
        return None
    return _out(_store("camera", _CAMERA)), _out(_store("target", _TARGET))


def ViewProjection(view=None, mode=None):
    """The projection: 1 (parallel) for the plan view. Setting another projection isn't in Rodeo yet."""
    _check(view, "ViewProjection")
    if mode is not None and int(mode) != 1:
        raise NotImplementedError("ViewProjection: only the parallel projection is in Rodeo yet")
    return 1


def ViewDisplayModes(return_names=True):
    """The display modes: "Wireframe", "Shaded", "Rendered" (or their numbers, with return_names False)."""
    return [name for name, _n in _MODES] if return_names else [n for _name, n in _MODES]


def ViewDisplayModeId(name):
    """The number of a display mode by name, or None."""
    for n, i in _MODES:
        if n == str(name):
            return i
    return None


def ViewDisplayModeName(mode_id):
    """The name of a display mode by number, or None."""
    for n, i in _MODES:
        if i == int(mode_id):
            return n
    return None


def ViewDisplayMode(view=None, mode=None, return_name=True):
    """The display mode of the view (Wireframe by default). Set for the run when mode is given."""
    _check(view, "ViewDisplayMode")
    if mode is not None:
        name = mode if isinstance(mode, str) else ViewDisplayModeName(mode)
        if name not in [n for n, _i in _MODES]:
            raise ValueError("ViewDisplayMode: no display mode %s" % mode)
        _put("mode", name)
        return None
    name = _store("mode", "Wireframe")
    return name if return_name else ViewDisplayModeId(name)


def ShowGrid(view=None, show=None):
    """Whether the grid shows (on by default, kept for the run). Returns the new value when set."""
    _check(view, "ShowGrid")
    if show is None:
        return bool(_store("grid", True))
    _put("grid", bool(show))
    return bool(show)


def ShowGridAxes(view=None, show=None):
    """Whether the grid's axes show (on by default, kept for the run)."""
    _check(view, "ShowGridAxes")
    if show is None:
        return bool(_store("grid_axes", True))
    _put("grid_axes", bool(show))
    return bool(show)


def ShowWorldAxes(view=None, show=None):
    """Whether the world axes show (on by default, kept for the run)."""
    _check(view, "ShowWorldAxes")
    if show is None:
        return bool(_store("world_axes", True))
    _put("world_axes", bool(show))
    return bool(show)


def IsWallpaper(view):
    """Always False: Rodeo has no wallpaper."""
    _check(view, "IsWallpaper")
    return False


def ZoomExtents(view=None, all=False):
    """Does nothing: Rodeo frames the drawing itself. Returns True."""
    _check(view, "ZoomExtents")
    return True


def ZoomSelected(view=None, all=False):
    """Does nothing: Rodeo frames the drawing itself. Returns True."""
    _check(view, "ZoomSelected")
    return True


def ZoomBoundingBox(bounding_box, view=None, all=False):
    """Does nothing: Rodeo frames the drawing itself. Returns True."""
    _check(view, "ZoomBoundingBox")
    return True


def NamedViews(sort=False):
    """The names of the named views the script made (kept for the run)."""
    names = list(_named().keys())
    return sorted(names) if sort else names


def AddNamedView(name, view=None):
    """Names the plan view (kept for the run). True when it was added; False when that name is taken."""
    _check(view, "AddNamedView")
    table = _named()
    if str(name) in table:
        return False
    table[str(name)] = _VIEW
    return True


def DeleteNamedView(name):
    """Deletes a named view (for the run). True when it was there."""
    return _named().pop(str(name), None) is not None


def RenameView(old_title, new_title):
    """Renames a view title: this view is "Top", so renaming it isn't in Rodeo yet."""
    raise NotImplementedError("RenameView: renaming the plan view isn't in Rodeo yet")


def RestoreNamedView(named_view, view=None, restore_bitmap=False):
    """Restores a named view: the plan view is the one there is, so this is True for a name the script made."""
    _check(view, "RestoreNamedView")
    return str(named_view) in _named()
