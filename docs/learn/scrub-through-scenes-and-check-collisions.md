---
title: Scrub through scenes and check collisions
summary: Record two scenes of a set's pieces, scrub from one to the next, and read which pieces hit each other on the way.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: Stage › Scenes
keywords: scenes, scrub, collision, set change, scene change, stage pieces, moving set, hits, stage scene
related: save-and-recall-lighting-scenes, animate-the-fade-between-two-scenes, plan-a-set-from-flats-and-platforms
---

A show often moves pieces of set between scenes: a wagon rolls on, a tower flies out. The **Scenes** palette records where the pieces are in each scene, and shows what hits what as the set moves from one scene to the next, before anyone rehearses it.

The steps use two rectangles, a wagon and a tower, drawn as shapes in the drawing.

## Steps

1. Click the wagon, then <kbd>⇧</kbd>-click the tower. Choose **Stage › Scenes**. The **Scenes** palette opens on the right.
2. Click **Add Selected as Pieces**. Both shapes are pieces of the set, listed at the foot of the palette under **Pieces (2)**. Type **Wagon** in the first piece's **Piece name** box, and **Tower** in the other.
3. Click **New Scene**, and click **OK** to keep the name **Scene 1**. The scene records where every piece is now.
4. Drag the wagon three metres to the right, so that it sits on the tower.
5. Click **New Scene** again, and **OK**, for **Scene 2**.

   ![The Scenes palette with Scene 1 and Scene 2, and the warning Scene 1 to Scene 2: Wagon hits Tower at 67% through the change](img/scrub-through-scenes-and-check-collisions-1.webp)

   The line in red under the list is the warning. It says which pieces hit when the set goes from one scene to the next, and how far through the change the hit comes.

6. Click **Go** on **Scene 1**. The pieces move back to where they were in that scene. **Go** is one undo step, so <kbd>⌘Z</kbd> takes it back.
7. Under **Scrub the change**, click the middle of the slider, then press <kbd>Page Up</kbd> twice. The line reads **Scene 1 to Scene 2: 70% through the change, 2 pieces hitting.**
8. Look at the drawing. The wagon is drawn in its place at that point of the change, outlined in red, and it overlaps the tower.

   ![The drawing with the wagon outlined in red on top of the tower, 70% of the way from Scene 1 to Scene 2](img/scrub-through-scenes-and-check-collisions-2.webp)

## Tips

- Click **Play** to run the change from the current scene to the next, and **Hide** to take the scrub off the drawing.
- Tick **Ghost the scenes either side** to draw the pieces of the scenes before and after the current one as well.
- Click **Update** on a scene to record the pieces where they are now, if you have moved them since.

## Limits

- **Go** moves the set for real, so the drawing changes. Undo takes it back, or click **Go** on the scene you want.
- Scenes hold the set's pieces only. The lights are in the **Lighting** commands, and their scenes are saved with **Manage Scenes…**.
