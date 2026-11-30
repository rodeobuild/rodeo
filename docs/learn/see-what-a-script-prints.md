---
title: See what a script prints in the console
summary: Read a script's printed lines and its error in the log under the Run Script window, and jump to the line that failed.
kind: mini
area: scripting-plugins
level: beginner
time: 2 min
menu: Tools › Plug-ins › Run Script…
keywords: script console, print output, python print, script error, run script log, debug script
related: run-a-python-script-on-the-drawing, write-script-that-draws-grid-of-posts
---

When a script runs, the grey log under the script shows what it printed, and any error it stops with. Use `print` in a script to check what it is doing while you write it.

1. Choose **Tools › Plug-ins › Run Script…**, click in the script, and write your script. Use `print("...")` where you want to see a line in the log.

2. Click **Run**. Each printed line appears in the log, in order.

3. If the script stops with an error, the log shows the line number and the error. Click the line number, such as **Line 6**, to go to that line in the script.

   ![The log under a script: two printed lines, then Line 6 with NotImplementedError: vs.Recta isn't available in Rodeo yet](img/see-what-a-script-prints-1.webp)

## Tips

- A script that stops with an error changes nothing in the drawing, so fix the line and run it again.
- The log keeps the lines of earlier runs in the same window, so a new run starts below the last one.

## Limits

- An error that names a call Rodeo does not have says so by name. See [What scripts can and cannot do yet](what-scripts-can-and-cannot-do-yet.md) for which calls are missing.
