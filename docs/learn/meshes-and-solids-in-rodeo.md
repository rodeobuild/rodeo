---
title: Meshes and solids in Rodeo: what you can edit
summary: Tell a solid from a mesh in Rodeo, see what Add Solids makes, and know which 3D edits can still be changed later.
kind: concept
area: 3d-modelling
level: intermediate
time: 3 min
keywords: solid, mesh, 3D solid, add solids, push pull, editable solid, polygon mesh, 3D model
related: join-two-solids-into-one, cut-a-hole-in-a-solid, push-or-pull-a-face
---

Rodeo keeps two kinds of 3D object: a solid, which holds its shape as a set of parts you can change, and a mesh, which is a closed skin of flat faces. Knowing which one you have tells you what you can still edit.

## What you have

Extrudes and the solids made from them, such as the result of **Model › Add Solids**, are solids. Object Info names the joined result **Solid**, and it keeps the shapes it was made from.

![The joined solid in the 3D view, a tower standing on a slab](img/meshes-and-solids-in-rodeo-1.webp)

Object Info reads **Solid** for the joined result of two extrudes:

![Object Info for the selected object, with Solid at the top](img/meshes-and-solids-in-rodeo-2.webp)

Some 3D edits make a mesh instead. The guide lists them: Push/Pull, Offset Edge, and the 3D Modeling tools that work on a solid's edges and faces (Chamfer Edge, Fillet Edge, Shell Solid, Taper Face, Deform). A mesh is shown as **Mesh** in Object Info.

## What you can edit

- A solid made by **Extrude…**, **Add Solids** or **Subtract Solids** keeps its shape as its parts, and you can still change it through its own settings.
- A mesh keeps no record of the settings that made it. You can edit it again with the same 3D tools, but you cannot change a Push/Pull distance or a Fillet Edge radius afterwards.

## Tips

- If a size may change later, keep the solid as an extrude rather than pushing a face into it, since a pushed face becomes a mesh.
- Use **Object Info** to check what you have before you edit.

## Limits

- Rodeo has no NURBS surfaces, so curved faces are made of flat pieces and a mesh is always faceted.
- The result of a Chamfer Edge, Fillet Edge or Push/Pull cannot be set again by its distance or radius, as it can in Vectorworks.
