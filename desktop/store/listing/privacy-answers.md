# What the phone and tablet apps send, and the stores' privacy forms

From a read of the code on 2026-12-20 (client: `web/src/platform/shellNet.ts`, `api.ts`, `app/visits.ts`,
`app/reports.ts`, `features/agents`, `features/voice`; server: `visits.ts`, `reports.ts`, `ai.ts`, `voice.ts`,
`feedback.ts`, `account.ts`, `db.ts`, `housekeeping.ts`). Change this page when any of those change what is sent
or kept. Points the code cannot settle are at the end.

## Signed out

Nothing goes to Rodeo's server: with no token `/api/...` stays inside the app, the config is null, and the visit
counter and error reports do nothing. The app has no third-party SDK, no advertising id and shows no ads.

What a person can still start, which reaches another host with their IP address and nothing of an account: a
place search (Nominatim), Site Context's map and import (OpenStreetMap tiles, Overpass, AWS terrain tiles), the
first run of a SketchUp Ruby plug-in or adding a plug-in library (jsDelivr), opening a file from a typed address,
and a plug-in's own requests after its permission prompt.

## Signed in

| What | Sent | Kept by Rodeo | For how long | Also goes to |
|---|---|---|---|---|
| Account | email; name (the email's first part until changed); on Android a provider's name, picture address and id if a provider button is used | `users`, `identities`, session and token hashes | until the account is deleted; sessions 30 days, refresh tokens 60 | the mail sender (the sign-in email) |
| Agent requests | the conversation, drawing facts and contents the tools read, pictures of the plan, 3D view or render (up to 1280 px), attached pictures | nothing of the content; a ledger row per request (model, token counts, cost) | ledger until the account is deleted | the model provider (OpenRouter, Anthropic) |
| Voice commands | a recording of up to 30 s, the language, up to 80 class and layer names | nothing (passed through); a ledger row | – | the transcription provider through OpenRouter |
| AI Render | the picture to restyle | nothing of the content; a ledger row | – | the image model provider |
| Cloud drawings, versions, share links, gallery, crit comments and voice notes | the drawing, its thumbnail, comment text, voice notes, an invited person's email | yes | until deleted by the person, or with the account | the mail sender (invitations) |
| Error reports (automatic) | the error, stack, a trail of up to 50 recent messages, build, browser, system, GPU name, memory, window size | `error_reports` with the account's id | 30 days, 20 per error | – |
| Feedback (only on Send) | the message, an email address, diagnostics, and if ticked a screenshot and the drawing | `feedback` with the account's id | message until an admin deletes it; attachments 90 days | the mail sender (a copy to the admins) |
| Visits | a ping at start and each minute in view, a drawing opened (its extension, never its name), prompt and sign-in events, phone or tablet | one row per day with the account's id, a daily salted hash of IP and browser, country, browser and system; city and rounded position if Cloudflare's location headers are on | 400 days | – |

Never asked for or sent: contacts, photos, camera, calendar, health, an advertising id. The device's location is
read only by Sun Study's locate button, stays on the device, and the button is left out of the phone and tablet
apps until the permission is declared. The microphone is the one permission asked for (voice commands, voice
notes).

Deleting the account (account button › Account… › Delete Account…) removes the account, its drawings, versions,
comments, share links, gallery entries, voice notes, ledger and tokens, and cancels a subscription. Feedback,
error reports and visit rows stay without the account's id (30 days, 400 days, feedback until removed).

## Apple: App Privacy

Every row applies only to a signed-in person. Nothing is used for tracking.

| Data type | Collected | Linked | Purposes |
|---|---|---|---|
| Contact Info › Email Address | yes | yes | App Functionality |
| Contact Info › Name | yes | yes | App Functionality |
| User Content › Other User Content (cloud drawings, comments, gallery, feedback attachments) | yes | yes | App Functionality |
| User Content › Audio Data (crit voice notes; voice commands are passed through, not kept) | yes | yes | App Functionality |
| User Content › Customer Support | yes | yes | App Functionality |
| Identifiers › User ID | yes | yes | App Functionality, Analytics |
| Usage Data › Product Interaction | yes | yes | Analytics |
| Diagnostics › Crash Data | yes | yes | App Functionality |
| Diagnostics › Performance Data | yes | yes | App Functionality |
| Diagnostics › Other Diagnostic Data | yes | yes | App Functionality |
| Location › Coarse Location (country from the request's address; city if Cloudflare's headers are on) | yes | yes | Analytics |
| Identifiers › Device ID, Location › Precise, Purchases, Financial Info, Contacts, Browsing or Search History, Health, Sensitive Info | no | – | – |

## Google Play: Data safety

Encrypted in transit: yes. Deletion: in the app, and by request at the address the privacy page gives.
"Shared" is no throughout: the model, mail and hosting companies act for Rodeo as service providers.

| Data type | Collected | Ephemeral | Required | Purposes |
|---|---|---|---|---|
| Personal info › Email address | yes | no | to sign in | Account management, App functionality |
| Personal info › Name | yes | no | optional | Account management |
| Personal info › User IDs | yes | no | when signed in | Account management, Analytics |
| Personal info › Other info (a provider's picture address and id) | yes | no | optional | Account management |
| Messages › Other in-app messages (agent requests) | yes | yes | optional | App functionality |
| Photos and videos › Photos (pictures sent to the model; feedback screenshots kept 90 days) | yes | partly | optional | App functionality |
| Audio › Voice or sound recordings (commands passed through; voice notes kept) | yes | partly | optional | App functionality |
| Files and docs | yes | no | optional | App functionality |
| App activity › App interactions | yes | no | when signed in | Analytics |
| App activity › Other user-generated content | yes | no | optional | App functionality |
| App info and performance › Crash logs, Diagnostics | yes | no | when signed in | App functionality, Analytics |
| Location › Approximate location | yes | no | when signed in | Analytics |
| Device or other IDs, Precise location, Financial info, Contacts, Calendar, Health, Web browsing | no | – | – | – |

## Not settled by the code

1. Which model host answers in production (`ANTHROPIC_API_KEY`, `AI_PROVIDER`, `VOICE_MODEL`) and what those hosts
   keep or train on.
2. Whether Cloudflare's visitor-location headers are on (city and rounded position on visit rows).
3. Whether Cloudflare or the host keep access logs with IP addresses.
4. Whether Xcode's privacy report names more required-reason APIs than `src-tauri/ios/PrivacyInfo.xcprivacy`.
5. The server still takes an app's token on the checkout routes; only the interface hides buying. A Plus badge
   and past top-ups made on the web show in the app's Account and AI Credit dialogs.
