"""rhinoscriptsyntax: Rhino's scripting functions, one module per family (see each module's header).

A function not written yet doesn't exist here, so a script that calls it fails with AttributeError
naming it. Scripts import it as Rhino does: import rhinoscriptsyntax as rs.
"""

from .application import *
from .block import *
from .curve import *
from .dimension import *
from .document import *
from .geometry import *
from .grips import *
from .group import *
from .hatch import *
from .layer import *
from .light import *
from .line import *
from .linetype import *
from .material import *
from .mesh import *
from .object import *
from .plane import *
from .pointvector import *
from .selection import *
from .surface import *
from .toolbar import *
from .transformation import *
from .userdata import *
from .userinterface import *
from .utility import *
from .view import *
