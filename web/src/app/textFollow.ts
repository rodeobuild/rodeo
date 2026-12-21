// Linked texts (textFields.ts) follow the values they show after every edit, whoever made it: a dialog
// that writes to the session itself, a script or an agent as much as a command.

import { followEdits } from "./ext.ts";
import { keepLinkedTexts } from "./textFields.ts";

followEdits(keepLinkedTexts);
