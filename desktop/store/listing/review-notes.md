# For the stores' reviewers, and the rating questions

## App Review notes (App Store Connect › App Review Information › Notes, 4000)

Rodeo is a CAD editor. It opens, edits and saves drawings and 3D models on the device.

NO ACCOUNT IS NEEDED. Opening, drawing, modelling, rendering and saving all work signed out and with no connection.

TO TRY IT
1. On the start screen tap "New drawing". Draw with the tools in the bar at the bottom; tap 3D at the top to see the model.
2. Or tap "Open file…" and choose any drawing or model from Files. Small public test files (IFC, Rhino, SketchUp, DXF, glTF) are at https://github.com/rodeobuild/rodeo/tree/main/docs/learn/files
3. Save writes back to the file; Save As and the exports go through the system's "Save to Files" and share sheets.

SIGNING IN (optional; it turns on the AI agents and voice commands)
Tap the account button at the top right, then Sign in. Enter the address below, ask for the code, and type the code below. This address has no mailbox: its code is fixed.
Email: REVIEW_EMAIL
Code: REVIEW_CODE
The account has AI credit. To try the agents on iPad: the Agents tab in the palettes at the right. On iPhone: tap the palettes button (left of Save) and choose Agents from the sheet's title. Send "Build a small house with a pitched roof". To try a voice command: tap the microphone button and say the same.

MICROPHONE
Asked for the first time the microphone button is tapped. It records only while that button is on, for one spoken command at a time; the recording goes to our server to be turned into text and is not kept.

PURCHASES
The app sells nothing and has no in-app purchases. It is the free companion of a web tool (rodeo.build), where AI credit and an optional membership are sold; the app has no purchase flow and does not link to or mention one.

ACCOUNT DELETION
Account button › Account… › Delete Account….

OTHER
The app is open source: https://github.com/rodeobuild/rodeo. Everything it runs is inside the app. Tools › Run Script and the plug-in commands run scripts the user supplies, inside the web view.
The Lower Manhattan model in the screenshots is the NYC Department of City Planning's public "NYC 3D Model by Community District"; the other drawings were made in Rodeo.

## Before these notes are used

- Set `STORE_REVIEW_EMAIL` and `STORE_REVIEW_CODE` on the server, sign in once as that address, and give the account AI credit from the admin page. Put the two values in the notes in place of REVIEW_EMAIL and REVIEW_CODE (they are not kept in this repository).
- Check the way to the Agents palette given above on a phone and a tablet build (it was read from the pictures, not walked through on a device).

## App Store: age rating questions

All content questions (violence, sexual content, profanity, drugs, gambling, horror, medical): None.
Unrestricted web access: No (links open in the system's browser).
Advertising: No.
User-generated content, messaging: people who are invited to a cloud drawing can read each other's comments on it; nothing public is shown inside the app. Answer as the form words it on the day.
AI assistant: Yes (the agents answer typed and spoken requests about the drawing).

## Google Play: app content

- Ads: No.
- App access: some functions need a sign-in; give the reviewers' address and code, with the same steps as above.
- Content rating (IARC): category "Utility, Productivity, Communication, or Other"; every content question No; "users can interact or exchange content": Yes (comments on a drawing shared with invited people); shares location: No; digital purchases: No.
- Target audience: 13 and over. Not designed for children.
- News app: No. Government app: No. Financial features: None. Health: None.
- Data safety: `privacy-answers.md`.
- Advertising ID: not used (check the built bundle has no `AD_ID` permission before answering).
