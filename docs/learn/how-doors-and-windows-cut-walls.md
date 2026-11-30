---
title: How doors and windows cut their walls
summary: See how a door or window is an object set in a wall, what its opening is, and which of its parameters you can change afterwards.
kind: concept
area: architecture
level: beginner
time: 3 min
tool: Door (Building Shell)
keywords: door in wall, window in wall, wall opening, cut opening, door parameters, object info
related: put-a-door-in-a-wall, put-a-window-in-a-wall, set-a-doors-swing-width-and-height, flip-a-door-in-its-wall
---

A door or window in Rodeo is an object set in a straight wall. It does not sit on top of the wall: the wall is cut where it goes, so the opening is part of the wall's plan drawing and its 3D. Change the door's size and the opening is cut again to match.

## What happens when you place one

When you click with the **Door** or **Window** tool on a straight wall, the click sets the middle of the opening. The side you click is the side the door opens to.

![A door set in a wall, selected, with its swing drawn](img/how-doors-and-windows-cut-walls-1.webp)

The wall's plan stops at each jamb of the opening, and its 3D has the hole. The door itself is drawn from its parameters: its frame, its leaf and swing. A window is drawn the same way from its own sash, width and height.

The door is a Vectorworks door object, with Vectorworks' own parameters. A schedule or a worksheet reads its width and height as it reads any other door, so the size you see in **Object Info** is the one that is used everywhere.

## Changing the parameters

Select the door with the **Select** tool and look at **Object Info**. Under **Parameters: Door** it lists the door's settings. Type a name in **Filter by name** to find one, such as Width.

In this example the width is changed from 900 mm to 1500 mm. The wall closes at the old jambs and opens to the new ones.

![The same door after its width was changed to 1500 mm](img/how-doors-and-windows-cut-walls-2.webp)

![Object Info with the filter set to Width, and the Width field](img/how-doors-and-windows-cut-walls-3.webp)

Each change is one undo step. A window's settings are the same kind of list: sash, width, height, sill height and more.

## When a click is refused

Rodeo refuses a placement, and says why, when the opening would run past the end of the wall or into another door's or window's opening. Move the click to a clear stretch of the wall and try again.

## Tips

- Filter **Object Info** by a word to see only the settings you want, such as Height or Sill.
- A door's opening follows its wall. If you move the wall's ends, the door keeps its place from the end that stays put.
- To take a door out of its wall and leave it standing beside it, use **Modify › Take Out of Wall**.

## Limits

- Rodeo cuts square openings. A round window moved along its wall gets a square opening.
- Round walls take no doors or windows yet.
- Nothing Rodeo writes for a door or window has been opened in Vectorworks yet.
- Of the several hundred parameters a Vectorworks door has, Rodeo draws from the ones listed in **Object Info**. Muntins, shutters, lintels and hardware are kept in the record but not drawn.
- A door or window that Vectorworks drew keeps its own drawing until you change one of its parameters. After that it is drawn the way Rodeo draws it, which is plainer.

The [Architecture](../guide/architecture.md) page of the user guide has the full list.
