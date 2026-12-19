// Rodeo's own calls into Android for the shell's Rust (native/src/lib.rs): the system's document
// picker, documents read and written through their content addresses, the share sheet, links, the
// browser sign-in, and the documents other apps hand the app. The page is granted none of this.
//
// Android plugins cannot call back into Rust, so two calls are kept open until there is an answer:
// webSignIn (answered by the browser's return to build.rodeo.app:) and nextOpened (answered by the
// next document handed over). Rust calls those from threads of its own.

package build.rodeo.nativeplugin

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import java.io.File
import java.io.FileNotFoundException

/** The scheme the sign-in page sends the person back to (the app's own). */
private const val APP_SCHEME = "build.rodeo.app"

@InvokeArg
class PickArgs {
  var multiple: Boolean? = null
}

@InvokeArg
class NameArgs {
  lateinit var name: String
}

@InvokeArg
class UriArgs {
  lateinit var uri: String
}

@InvokeArg
class OpenFdArgs {
  lateinit var uri: String
  lateinit var mode: String
}

@InvokeArg
class ShareArgs {
  lateinit var path: String
  var name: String? = null
}

@InvokeArg
class UrlArgs {
  lateinit var url: String
  var scheme: String? = null
}

@TauriPlugin
class RodeoNativePlugin(private val activity: Activity) : Plugin(activity) {
  /** The browser sign-in waiting for its return, if any. */
  private var signIn: Invoke? = null
  /** nextOpened waiting for a document, if any. */
  private var opened: Invoke? = null
  /** Documents handed over before nextOpened was asked for. */
  private val queued = ArrayList<String>()

  override fun load(webView: WebView) {
    // the launch intent, when the app was started by a document or a sign-in link
    handleIntent(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    handleIntent(intent)
  }

  // ---- documents the user picks ------------------------------------------------------------

  @Command
  fun pickOpen(invoke: Invoke) {
    val args = invoke.parseArgs(PickArgs::class.java)
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = "*/*"
      putExtra(Intent.EXTRA_ALLOW_MULTIPLE, args.multiple ?: false)
    }
    startActivityForResult(invoke, intent, "pickResult")
  }

  @ActivityCallback
  fun pickResult(invoke: Invoke, result: ActivityResult) {
    val out = JSObject()
    val files = JSONArray()
    val data = result.data
    if (result.resultCode == Activity.RESULT_OK && data != null) {
      val uris = ArrayList<Uri>()
      data.data?.let { uris.add(it) }
      data.clipData?.let { clip ->
        for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
      }
      for (uri in uris) {
        keep(uri)
        try {
          files.put(describe(uri))
        } catch (e: Exception) {
          invoke.reject("the document could not be read: ${e.message}")
          return
        }
      }
    }
    out.put("files", files)
    invoke.resolve(out)
  }

  /** "Create document": a new empty document under `name`, where the user says. */
  @Command
  fun createDocument(invoke: Invoke) {
    val args = invoke.parseArgs(NameArgs::class.java)
    val extension = args.name.substringAfterLast('.', "").lowercase()
    val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = mime
      putExtra(Intent.EXTRA_TITLE, args.name)
    }
    startActivityForResult(invoke, intent, "createResult")
  }

  @ActivityCallback
  fun createResult(invoke: Invoke, result: ActivityResult) {
    val out = JSObject()
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) {
      // no "file": the Rust side reads that as cancelled
      invoke.resolve(out)
      return
    }
    keep(uri)
    try {
      out.put("file", describe(uri))
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject("the new document could not be read: ${e.message}")
    }
  }

  /** What the provider says of a document now; "gone" when it is not there or the grant was lost. */
  @Command
  fun stat(invoke: Invoke) {
    val args = invoke.parseArgs(UriArgs::class.java)
    try {
      val uri = Uri.parse(args.uri)
      val out = describe(uri)
      out.put("writable", writable(uri))
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject("gone")
    }
  }

  /** A descriptor on a document: "r" to read, "wt" to write it from the start (truncated). */
  @Command
  fun openFd(invoke: Invoke) {
    val args = invoke.parseArgs(OpenFdArgs::class.java)
    if (args.mode != "r" && args.mode != "wt") {
      invoke.reject("the mode is not r or wt")
      return
    }
    try {
      val descriptor = activity.contentResolver.openFileDescriptor(Uri.parse(args.uri), args.mode)
      if (descriptor == null) {
        invoke.reject("gone")
        return
      }
      // the number is handed over; Rust closes it (File::from_raw_fd)
      val out = JSObject()
      out.put("fd", descriptor.detachFd())
      invoke.resolve(out)
    } catch (e: FileNotFoundException) {
      invoke.reject("gone")
    } catch (e: SecurityException) {
      invoke.reject("gone")
    } catch (e: Exception) {
      invoke.reject(e.message ?: "the document could not be opened")
    }
  }

  // ---- sending out ----------------------------------------------------------------------------

  /** The share sheet for a file under the app's cache folder (an export). */
  @Command
  fun share(invoke: Invoke) {
    val args = invoke.parseArgs(ShareArgs::class.java)
    val file = File(args.path)
    if (!file.isFile) {
      invoke.reject("gone")
      return
    }
    try {
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
      val mime = MimeTypeMap.getSingleton()
        .getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(send, args.name ?: file.name)
      activity.startActivity(chooser)
      // Android does not say whether the chooser's target took the file; the chooser was shown
      val out = JSObject()
      out.put("completed", true)
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject("the file could not be shared: ${e.message}")
    }
  }

  /** Opens an https: or mailto: link in the system's apps. */
  @Command
  fun openLink(invoke: Invoke) {
    val args = invoke.parseArgs(UrlArgs::class.java)
    try {
      activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(args.url)))
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject("the link could not be opened: ${e.message}")
    }
  }

  // ---- sign-in -----------------------------------------------------------------------------------

  /**
   * Opens the sign-in page in the browser and keeps the call until the browser sends the person
   * back to build.rodeo.app: (handleIntent answers it with that address).
   */
  @Command
  fun webSignIn(invoke: Invoke) {
    val args = invoke.parseArgs(UrlArgs::class.java)
    synchronized(this) {
      signIn?.reject("cancelled")
      signIn = invoke
    }
    try {
      activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(args.url)))
    } catch (e: Exception) {
      synchronized(this) {
        if (signIn === invoke) signIn = null
      }
      invoke.reject("the sign-in page could not be shown: ${e.message}")
    }
  }

  /** Puts the sign-in away: the kept call is cancelled. */
  @Command
  fun webSignInCancel(invoke: Invoke) {
    synchronized(this) {
      signIn?.reject("cancelled")
      signIn = null
    }
    invoke.resolve()
  }

  // ---- documents handed over by other apps -------------------------------------------------------

  /**
   * The next documents the system handed the app (VIEW or SEND intents with content addresses).
   * Answers at once with those that arrived before; otherwise waits for the next.
   */
  @Command
  fun nextOpened(invoke: Invoke) {
    synchronized(this) {
      if (queued.isEmpty()) {
        opened?.reject("replaced")
        opened = invoke
        return
      }
      answerOpened(invoke)
    }
  }

  // ---- intents ----------------------------------------------------------------------------------

  private fun handleIntent(intent: Intent?) {
    if (intent == null) return
    val data = intent.data
    if (data != null && data.scheme == APP_SCHEME) {
      // a sign-in coming back; with no sign-in waiting, the address is simply not for anything
      synchronized(this) {
        val waiting = signIn ?: return
        signIn = null
        val out = JSObject()
        out.put("url", data.toString())
        waiting.resolve(out)
      }
      return
    }
    val uris = ArrayList<Uri>()
    when (intent.action) {
      Intent.ACTION_VIEW -> data?.let { uris.add(it) }
      Intent.ACTION_SEND -> {
        @Suppress("DEPRECATION")
        val stream = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        stream?.let { uris.add(it) }
      }
      else -> return
    }
    val addresses = uris.filter { it.scheme == "content" || it.scheme == "file" }
    if (addresses.isEmpty()) return
    for (uri in addresses) keep(uri)
    synchronized(this) {
      for (uri in addresses) queued.add(uri.toString())
      opened?.let {
        opened = null
        answerOpened(it)
      }
    }
  }

  /** Answers a nextOpened call with the queued addresses. Called with the lock held. */
  private fun answerOpened(invoke: Invoke) {
    val out = JSObject()
    val uris = JSONArray()
    for (uri in queued) uris.put(uri)
    out.put("uris", uris)
    queued.clear()
    invoke.resolve(out)
  }

  // ---- helpers ------------------------------------------------------------------------------------

  /** Takes the document's grant for after a restart: read and write, or read alone where that is all there is. */
  private fun keep(uri: Uri) {
    val resolver = activity.contentResolver
    try {
      resolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
      )
    } catch (e: SecurityException) {
      try {
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      } catch (ignored: RuntimeException) {
        // a grant that is not persistable lasts while the app is running
      }
    } catch (ignored: RuntimeException) {
      // see above
    }
  }

  /** name, size and modification time of a document, as its provider says them. */
  private fun describe(uri: Uri): JSObject {
    val columns = arrayOf(
      OpenableColumns.DISPLAY_NAME,
      OpenableColumns.SIZE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    )
    val cursor = activity.contentResolver.query(uri, columns, null, null, null)
      ?: throw FileNotFoundException("no document at $uri")
    cursor.use {
      if (!it.moveToFirst()) throw FileNotFoundException("no document at $uri")
      val name = it.column(OpenableColumns.DISPLAY_NAME)?.let { i -> it.getString(i) }
        ?: uri.lastPathSegment?.substringAfterLast('/')
        ?: "Untitled"
      val size = it.column(OpenableColumns.SIZE)?.let { i -> if (it.isNull(i)) 0L else it.getLong(i) } ?: 0L
      val modified = it.column(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
        ?.let { i -> if (it.isNull(i)) 0L else it.getLong(i) } ?: 0L
      val out = JSObject()
      out.put("uri", uri.toString())
      out.put("name", name)
      out.put("size", size)
      out.put("modified", modified)
      return out
    }
  }

  private fun writable(uri: Uri): Boolean {
    val columns = arrayOf(DocumentsContract.Document.COLUMN_FLAGS)
    val cursor = activity.contentResolver.query(uri, columns, null, null, null) ?: return false
    cursor.use {
      if (!it.moveToFirst()) return false
      val i = it.column(DocumentsContract.Document.COLUMN_FLAGS) ?: return false
      if (it.isNull(i)) return true
      return (it.getInt(i) and DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0
    }
  }
}

private fun android.database.Cursor.column(name: String): Int? {
  val i = getColumnIndex(name)
  return if (i < 0) null else i
}
