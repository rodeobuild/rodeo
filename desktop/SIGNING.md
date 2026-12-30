# Signing the desktop installers

The release workflow (`.github/workflows/desktop-release.yml`) builds unsigned installers until the secrets below exist in the repository (Settings > Secrets and variables > Actions). Add a secret and the next tag build uses it. Nothing else changes.

## macOS

You need:

- An Apple Developer Program membership (99 USD a year). Check the current price on Apple's site.
- A "Developer ID Application" certificate. Create it in the Apple Developer account, install it in Keychain Access, then export it as a `.p12` file with a password.

Secrets:

| Secret | What goes in it |
| --- | --- |
| `APPLE_CERTIFICATE` | The `.p12` as base64. On a Mac: `base64 -i cert.p12 \| pbcopy`, then paste |
| `APPLE_CERTIFICATE_PASSWORD` | The password you set when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | The exact name, e.g. `Developer ID Application: Your Name (TEAMID)`. Keychain Access shows it |

For notarising (so Gatekeeper accepts the app without the right-click step):

| Secret | What goes in it |
| --- | --- |
| `APPLE_ID` | The Apple ID email for the developer account |
| `APPLE_PASSWORD` | An app-specific password, made at account.apple.com (not your Apple ID password) |
| `APPLE_TEAM_ID` | The 10-character Team ID from the membership page. Check where Apple shows it now |

The Quick Look extensions (`desktop/quicklook/`, built by `desktop/scripts/quicklook.sh`) are nested in the app, so they are signed first, with the same identity and `quicklook/Extension.entitlements` (sandbox, read-only file access), with the hardened runtime and a timestamp. The release job imports the certificate into a build keychain before that step, because `tauri build` imports it only later. Without a certificate the extensions are ad-hoc signed, which runs on the Mac that built them only. A signed release that has not been checked on a Mac with the certificate: Apple's notary service must accept the nested extensions, which has not been tried.

If `APPLE_CERTIFICATE` is set but `APPLE_SIGNING_IDENTITY` is not, the macOS job fails on purpose. If the notarising secrets are missing, the app is signed but not notarised, and users still get a Gatekeeper prompt. The release notes say "unsigned" only when no certificate secret is set.

## Windows

Not signed yet. Since June 2023 code-signing keys must live on hardware or in a cloud HSM, so a plain `.pfx` file in a secret is no longer sold by the certificate authorities. The practical routes:

- Azure Trusted Signing (check its current name in the Azure portal). Needs an Azure subscription and identity validation. Secrets would be `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, plus the account and certificate profile names. Check the exact names when you set it up.
- A cloud-signing certificate from a certificate authority, which they hand you as a service. Check the CA's documentation for its signing tool.

When one of these is chosen, the signing command goes in `bundle.windows.signCommand` in `desktop/src-tauri/tauri.conf.json`, and the Windows build step in the workflow gains the signing secrets. The workflow also writes an `UNSIGNED-windows` marker to the release, which must stop being written once Windows is signed. Until then SmartScreen warns on first run.

## Linux

No signing needed. Each file has a `.sha256` checksum beside it in the release.

## Updates from inside the app

This is a different key from the certificates above, and it is the one that matters most. An installed copy updates itself only to a file signed with the key whose public half is in `desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). It is Tauri's own signature (minisign), and has nothing to do with Apple or Microsoft.

| Secret | What goes in it |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | The private key: the contents of the file `npx tauri signer generate` wrote |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password it was made with |

With the secrets set, a tag build signs each system's update file (the `.app.tar.gz` on macOS, the setup `.exe` on Windows, the AppImage and the `.deb` on Linux) and adds `latest.json` to the release, which names each file and its signature. Without them the release has neither, and installed copies offer its download page instead.

Keep the private key and its password somewhere safe outside GitHub as well: a secret cannot be read back. If the key is lost, no installed copy can ever update itself again, and everyone has to download a build made with a new key by hand. If it leaks, whoever has it and can also change a release's files can give installed copies a build of their own: make a new key, put its public half in `tauri.conf.json`, and release with it (copies with the old key must then be updated by hand).

A fork that makes its own releases needs its own key, its public half in `tauri.conf.json`, and its own address in `RELEASES` in `desktop/src-tauri/src/update.rs`.

## What users see today

- macOS: Gatekeeper stops the first launch of a downloaded copy. Press Done, then System Settings › Privacy & Security › Security › Open Anyway, and enter the password. The button stays for about an hour after the try. Right-click › Open no longer gets past it (macOS 15 on).
- Windows: SmartScreen says it protected your PC. Choose More info, then Run anyway.
- Linux: nothing to get past. For the AppImage, run `chmod +x` on it first.
