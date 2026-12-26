package io.github.wkdsteve.tasks

import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/** The clipboard, for the button that pastes a pairing link. Read when the button is pressed, never kept. */
@TauriPlugin
class ClipboardPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun text(invoke: Invoke) {
    val manager = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = manager.primaryClip
    val text = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(activity)?.toString()?.trim() else null
    val out = JSObject()
    // A pairing link is short; anything longer is not one and stays where it is.
    if (text != null && text.length <= 512) out.put("text", text)
    invoke.resolve(out)
  }
}
