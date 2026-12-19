// Rodeo's own calls into iOS and iPadOS. The shell's Rust calls these (native/src/lib.rs); the page
// reaches none of them directly, and is never given a path.
//
// Files. On a phone or tablet a file outside the app's own folder can be read and written only
// through a grant the system makes when the user picks it. `grant` starts that access and keeps it
// for the run, and makes a bookmark that finds the file again, with its grant, in a later run (the
// recent list). The file is opened where it is, never copied in: a save goes back to the file the
// user picked, in iCloud Drive or wherever it lives.
//
// A new file is written in the app's own folder first and then handed to the system: "Save to
// Files" moves it where the user says (a drawing the editor goes on saving to), or the share sheet
// sends a copy out (an export).

import AuthenticationServices
import Security
import SwiftRs
import Tauri
import UIKit
import UniformTypeIdentifiers
import WebKit

struct PickArgs: Decodable {
  var multiple: Bool?
}

struct PathArgs: Decodable {
  let path: String
}

struct BookmarkArgs: Decodable {
  let bookmark: String
}

struct ReplaceArgs: Decodable {
  let target: String
  let source: String
}

struct LinkArgs: Decodable {
  let url: String
}

struct SignInArgs: Decodable {
  let url: String
  /// the app's own scheme, which the sign-in page sends the person back to
  let scheme: String
}

struct SecretArgs: Decodable {
  let key: String
  var value: String?
}

struct Arrived: Encodable {
  /// the address the sign-in page sent the person back to, with its code
  let url: String
}

struct Secret: Encodable {
  let value: String?
}

/// A file this run may read and write: where it is, and a bookmark that finds it again in a later run.
struct Granted: Encodable {
  let path: String
  let bookmark: String
}

struct GrantedList: Encodable {
  let files: [Granted]
}

struct GrantedOne: Encodable {
  let file: Granted?
}

struct Shared: Encodable {
  /// false when the share sheet was put away without sending the file anywhere
  let completed: Bool
}

/// The document picker's answer, as one closure: the files picked, or nil when it was cancelled.
final class PickerDelegate: NSObject, UIDocumentPickerDelegate {
  private var done: (([URL]?) -> Void)?

  init(_ done: @escaping ([URL]?) -> Void) {
    self.done = done
  }

  private func finish(_ urls: [URL]?) {
    let call = done
    done = nil
    call?(urls)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(nil)
  }
}

// The app itself needs iOS 17; the package is also built on its own, for an older system, where
// the pickers' newer forms must be marked.
@available(iOS 14.0, *)
class RodeoNativePlugin: Plugin {
  /// The files this run holds a grant for, by path. Read and written on the main thread only.
  private var scoped: [String: URL] = [:]
  /// The picker now showing keeps its delegate alive here (UIKit holds it weakly).
  private var pickerDelegate: PickerDelegate?
  /// The sign-in sheet now showing, kept so it can be put away from here.
  private var signIn: ASWebAuthenticationSession?

  @objc public override func load(webview: WKWebView) {
    // The editor is one fixed screen: it never scrolls as a page, and a swipe from the edge is a
    // drag in the drawing, not "back".
    webview.scrollView.bounces = false
    webview.scrollView.alwaysBounceVertical = false
    webview.scrollView.alwaysBounceHorizontal = false
    webview.allowsBackForwardNavigationGestures = false
    webview.allowsLinkPreview = false
  }

  // MARK: files

  /// Starts (and keeps) access to a file the user chose, and makes its bookmark. Main thread.
  private func grant(_ url: URL) -> Granted {
    // false for a file in the app's own folder, which needs no grant
    if url.startAccessingSecurityScopedResource() {
      // one grant per file: an earlier one for the same file is given back
      scoped[url.path]?.stopAccessingSecurityScopedResource()
      scoped[url.path] = url
    }
    let data = try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
    return Granted(path: url.path, bookmark: data?.base64EncodedString() ?? "")
  }

  /// The view controller in front, which a picker or sheet is shown from.
  private func front() -> UIViewController? {
    var top = manager.viewController
    while let next = top?.presentedViewController {
      top = next
    }
    return top
  }

  private func show(_ picker: UIDocumentPickerViewController, done: @escaping ([URL]?) -> Void) {
    guard let host = front() else {
      done(nil)
      return
    }
    let delegate = PickerDelegate { [weak self] urls in
      self?.pickerDelegate = nil
      done(urls)
    }
    pickerDelegate = delegate
    picker.delegate = delegate
    host.present(picker, animated: true)
  }

  /// The system's file picker. Any file can be picked: the editor says what it cannot open. The
  /// files are opened where they are (not copied), and each comes with its grant.
  @objc public func pickOpen(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PickArgs.self)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType.item], asCopy: false)
      picker.allowsMultipleSelection = args.multiple ?? false
      self.show(picker) { urls in
        invoke.resolve(GrantedList(files: (urls ?? []).map { self.grant($0) }))
      }
    }
  }

  /// "Save to Files": moves a file from the app's own folder to where the user says, and answers
  /// with the file there, which the editor goes on saving to. Nil when cancelled (the file stays).
  @objc public func exportFile(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PathArgs.self)
    let source = URL(fileURLWithPath: args.path)
    DispatchQueue.main.async {
      let picker = UIDocumentPickerViewController(forExporting: [source], asCopy: false)
      self.show(picker) { urls in
        invoke.resolve(GrantedOne(file: urls?.first.map { self.grant($0) }))
      }
    }
  }

  /// Takes up a file the system handed the app (opened from Files, another app's share sheet).
  @objc public func adoptFile(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LinkArgs.self)
    guard let url = URL(string: args.url), url.isFileURL else {
      invoke.reject("not a file")
      return
    }
    DispatchQueue.main.async {
      invoke.resolve(GrantedOne(file: self.grant(url)))
    }
  }

  /// Finds a file again from its bookmark, with its grant. Fails with "gone" when it is no longer
  /// there (or the bookmark no longer says where).
  @objc public func resolveBookmark(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(BookmarkArgs.self)
    guard let data = Data(base64Encoded: args.bookmark), !data.isEmpty else {
      invoke.reject("gone")
      return
    }
    DispatchQueue.main.async {
      var stale = false
      guard let url = try? URL(resolvingBookmarkData: data, bookmarkDataIsStale: &stale) else {
        invoke.reject("gone")
        return
      }
      let granted = self.grant(url)
      guard FileManager.default.fileExists(atPath: url.path) else {
        invoke.reject("gone")
        return
      }
      // a stale bookmark still found the file; `granted` carries a fresh one
      invoke.resolve(GrantedOne(file: granted))
    }
  }

  /// Puts `source` (a finished file in the app's own folder) in `target`'s place, telling the
  /// system and the file's storage provider that it is being written (iCloud Drive syncs it then).
  @objc public func replaceFile(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ReplaceArgs.self)
    let target = URL(fileURLWithPath: args.target)
    let source = URL(fileURLWithPath: args.source)
    DispatchQueue.global(qos: .userInitiated).async {
      var coordinating: NSError?
      var failure: Error?
      NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: target, options: .forReplacing, error: &coordinating) { url in
        do {
          try RodeoNativePlugin.put(source, over: url)
        } catch {
          failure = error
        }
      }
      if let error = coordinating ?? (failure as NSError?) {
        try? FileManager.default.removeItem(at: source)
        invoke.reject(error.localizedDescription)
      } else {
        invoke.resolve()
      }
    }
  }

  /// `source` in `target`'s place, in one step where the storage allows it. Where it does not (a
  /// provider that gives the app the one file and nothing beside it), the bytes are written over
  /// the file where it is.
  private static func put(_ source: URL, over target: URL) throws {
    let files = FileManager.default
    do {
      _ = try files.replaceItemAt(target, withItemAt: source)
      return
    } catch {
      // falls through to writing over the file
    }
    guard let input = FileHandle(forReadingAtPath: source.path) else {
      throw CocoaError(.fileReadNoSuchFile)
    }
    defer { try? input.close() }
    if !files.fileExists(atPath: target.path) {
      files.createFile(atPath: target.path, contents: nil)
    }
    let output = try FileHandle(forWritingTo: target)
    defer { try? output.close() }
    try output.truncate(atOffset: 0)
    while true {
      let piece = try input.read(upToCount: 4 << 20) ?? Data()
      if piece.isEmpty { break }
      try output.write(contentsOf: piece)
    }
    try output.synchronize()
    try? files.removeItem(at: source)
  }

  // MARK: sending out

  /// The share sheet for a finished file (an export): Save to Files, AirDrop, Mail, another app.
  @objc public func share(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PathArgs.self)
    let url = URL(fileURLWithPath: args.path)
    DispatchQueue.main.async {
      guard let host = self.front() else {
        invoke.reject("no window")
        return
      }
      let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      sheet.completionWithItemsHandler = { _, completed, _, _ in
        invoke.resolve(Shared(completed: completed))
      }
      // an iPad shows it as a popover, which must be told where it comes from: the middle of the screen
      if let popover = sheet.popoverPresentationController {
        popover.sourceView = host.view
        popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
        popover.permittedArrowDirections = []
      }
      host.present(sheet, animated: true)
    }
  }

  // MARK: signing in

  /// The system's sign-in sheet: a browser the app can't see into, which shares Safari's sign-ins,
  /// showing `url` until the page there sends the person back to an address of the app's own
  /// `scheme`. Answers with that address; "cancelled" when the sheet was put away.
  @objc public func webSignIn(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SignInArgs.self)
    guard let url = URL(string: args.url) else {
      invoke.reject("the sign-in address is not valid")
      return
    }
    DispatchQueue.main.async {
      self.signIn?.cancel()
      let session = ASWebAuthenticationSession(url: url, callbackURLScheme: args.scheme) { arrived, _ in
        self.signIn = nil
        if let arrived = arrived {
          invoke.resolve(Arrived(url: arrived.absoluteString))
        } else {
          invoke.reject("cancelled")
        }
      }
      session.presentationContextProvider = self
      session.prefersEphemeralWebBrowserSession = false
      self.signIn = session
      if !session.start() {
        self.signIn = nil
        invoke.reject("the sign-in page could not be shown")
      }
    }
  }

  /// Puts the sign-in sheet away, if it is showing (the sign-in ended another way, or was called off).
  @objc public func webSignInCancel(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.signIn?.cancel()
      self.signIn = nil
      invoke.resolve()
    }
  }

  // MARK: the Keychain

  private static let keychainService = "build.rodeo.app"

  private static func keychainQuery(_ key: String) -> [String: Any] {
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: key,
    ]
  }

  /// Keeps a small secret (the account's refresh token) in the Keychain, replacing what was there.
  /// It can be read once the device has been unlocked since it started, and never leaves the device.
  @objc public func secretSet(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SecretArgs.self)
    guard let data = (args.value ?? "").data(using: .utf8) else {
      invoke.reject("the value is not text")
      return
    }
    SecItemDelete(RodeoNativePlugin.keychainQuery(args.key) as CFDictionary)
    var item = RodeoNativePlugin.keychainQuery(args.key)
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(item as CFDictionary, nil)
    if status == errSecSuccess {
      invoke.resolve()
    } else {
      invoke.reject("the Keychain refused (\(status))")
    }
  }

  /// The secret kept under a key, or none.
  @objc public func secretGet(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SecretArgs.self)
    var query = RodeoNativePlugin.keychainQuery(args.key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecSuccess, let data = found as? Data {
      invoke.resolve(Secret(value: String(data: data, encoding: .utf8)))
    } else if status == errSecItemNotFound {
      invoke.resolve(Secret(value: nil))
    } else {
      invoke.reject("the Keychain refused (\(status))")
    }
  }

  /// Forgets the secret kept under a key.
  @objc public func secretDelete(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SecretArgs.self)
    SecItemDelete(RodeoNativePlugin.keychainQuery(args.key) as CFDictionary)
    invoke.resolve()
  }

  /// Opens an https: or mailto: link outside the app (the shell has already checked it is one).
  @objc public func openLink(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LinkArgs.self)
    guard let url = URL(string: args.url) else {
      invoke.reject("the link is not a valid address")
      return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { opened in
        if opened {
          invoke.resolve()
        } else {
          invoke.reject("the link could not be opened")
        }
      }
    }
  }
}

@available(iOS 14.0, *)
extension RodeoNativePlugin: ASWebAuthenticationPresentationContextProviding {
  /// The window the sign-in sheet comes up over.
  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    return manager.viewController?.view.window ?? ASPresentationAnchor()
  }
}

@_cdecl("init_plugin_rodeo_native")
func initPlugin() -> Plugin {
  if #available(iOS 14.0, *) {
    return RodeoNativePlugin()
  }
  // never reached: the app does not install on a system this old
  return Plugin()
}
