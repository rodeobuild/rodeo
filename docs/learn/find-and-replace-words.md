---
title: Find and replace words in a drawing
summary: Replace one word with another in every text on the layer, or step through the matches and change each one.
kind: how-to
area: text-dimensions
level: beginner
time: 2 min
menu: Text › Find-Replace Text…
keywords: find and replace, search text, rename room, change word, bulk edit text, find text
related: check-spelling-in-a-drawing, format-selected-text, place-a-line-of-text
---

If a room has been renamed, or a label is wrong in ten places, you do not need to find each text by hand. **Find-Replace Text…** searches the drawing's text and changes the words you choose.

## Steps

1. Choose **Text › Find-Replace Text…**. The dialog opens with the **Action** drop-down at its first choice.

2. Choose **Replace All** from **Action**. It changes every match at once. **Find Next** only finds the next match, and **Replace Next** changes one match at a time.

3. Type the word to look for in **Find String**, such as **Office**.

4. Type the new word in **Replace With**, such as **Studio**.

   ![The Find-Replace Text dialog set to Replace All, Office to Studio, Active Layer Only](img/find-and-replace-words-1.webp)

5. Click **Find/Replace**. Each match is changed, and the drawing shows the new words.

   ![The drawing after the replace, with both Office labels now Studio](img/find-and-replace-words-2.webp)

## Tips

- Under **Options**, **Active Layer Only** limits the search to the layer you are on. **All Layers** and **Visible Layers Only** widen it.
- Tick **Case-sensitive** or **Whole words only** to be exact. Without **Whole words only**, a search for **Hall** also changes **Hallway**.
- **Replace All Selected** changes only the objects you have selected. Select them first.
- The change is one undo step for each replace: press <kbd>⌘Z</kbd> to take it back.

## Limits

- Text inside a symbol is not changed, because every copy of the symbol shares its text. Edit the symbol instead.
- The search also looks in record fields and worksheets when you tick **Record Fields** or **Worksheets** under **Look in**, but it does not change a plug-in object's own parameters.
