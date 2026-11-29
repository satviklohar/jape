package com.jape.browser.ui.screens

import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserDialog
import com.jape.browser.browser.Screen
import com.jape.browser.core.UrlParts
import com.jape.browser.data.Bookmark
import com.jape.browser.data.HistoryEntry
import com.jape.browser.ui.EmptyState
import com.jape.browser.ui.FilterField
import com.jape.browser.ui.IconBtn
import com.jape.browser.ui.InkButton
import com.jape.browser.ui.JIcon
import com.jape.browser.ui.QuietButton
import com.jape.browser.ui.ScreenScaffold
import com.jape.browser.ui.SiteIcon
import com.jape.browser.ui.TextAction
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

@Composable
fun ScreenHost(b: BrowserController, screen: Screen) {
    val back = { b.handleBack(); Unit }
    when (screen) {
        Screen.Bookmarks -> BookmarksScreen(b, back)
        Screen.History -> HistoryScreen(b, back)
        Screen.Downloads -> DownloadsScreen(b, back)
        Screen.Settings -> SettingsScreen(b, back)
        Screen.SearchEngine -> SearchEngineScreen(b, back)
        Screen.Shortcuts -> ShortcutsScreen(b, back)
        Screen.SitePermissions -> SitePermissionsScreen(b, back)
        Screen.BlockingExceptions -> BlockingExceptionsScreen(b, back)
        Screen.About -> AboutScreen(b, back)
        Screen.Licences -> LicencesScreen(b, back)
        Screen.PrivacyPolicy -> PrivacyPolicyScreen(b, back)
    }
}

// ------------------------------------------------------------------------------------------- bookmarks

@Composable
private fun BookmarksScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    var query by remember { mutableStateOf("") }
    var items by remember { mutableStateOf<List<Bookmark>?>(null) }
    var version by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf<Bookmark?>(null) }
    LaunchedEffect(query, version) {
        delay(if (query.isEmpty()) 0 else 120)
        items = withContext(Dispatchers.IO) { b.app.bookmarks.list(query) }
    }
    ScreenScaffold("Bookmarks", onBack) {
        FilterField(query, { query = it }, "Search bookmarks")
        val list = items ?: return@ScreenScaffold
        if (list.isEmpty()) {
            EmptyState(
                JapeIcons.Bookmark,
                if (query.isEmpty()) "No bookmarks yet" else "No matches",
                if (query.isEmpty()) "Tap ⋮ then the bookmark icon on any page to save it here." else "Try different words.",
            )
            return@ScreenScaffold
        }
        LazyColumn(Modifier.fillMaxSize()) {
            items(list, key = { it.id }) { bm ->
                LibraryRow(
                    title = bm.title.ifBlank { UrlParts.pretty(bm.url) },
                    subtitle = UrlParts.pretty(bm.url),
                    url = bm.url,
                    onClick = { b.openFromScreen(bm.url) },
                    menu = listOf(
                        "Open in new tab" to { b.openInNewTab(bm.url) },
                        "Open in private tab" to { b.openInNewTab(bm.url, private = true) },
                        "Share" to { b.share(bm.url, bm.title) },
                        "Rename" to { editing = bm },
                        "Delete" to {
                            b.app.io.launch {
                                b.app.bookmarks.remove(bm.id)
                                withContext(Dispatchers.Main) {
                                    version++
                                    b.tabs.filter { it.url == bm.url }.forEach { it.bookmarked = false }
                                    b.message("Bookmark deleted", "Undo") {
                                        b.app.io.launch {
                                            b.app.bookmarks.add(bm.url, bm.title, bm.created)
                                            withContext(Dispatchers.Main) { version++ }
                                        }
                                    }
                                }
                            }
                            Unit
                        },
                    ),
                )
            }
        }
    }
    editing?.let { bm ->
        var name by remember(bm) { mutableStateOf(bm.title) }
        AlertDialog(
            onDismissRequest = { editing = null },
            containerColor = c.surface,
            title = { Text("Rename bookmark", style = MaterialTheme.typography.titleMedium, color = c.text) },
            text = {
                OutlinedTextField(
                    name, { name = it.take(200) }, singleLine = true, label = { Text("Name") },
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = c.accent, focusedLabelColor = c.accent, cursorColor = c.accent),
                )
            },
            confirmButton = {
                InkButton("Save", {
                    val newName = name.trim()
                    editing = null
                    b.app.io.launch {
                        b.app.bookmarks.rename(bm.id, newName)
                        withContext(Dispatchers.Main) { version++ }
                    }
                }, enabled = name.isNotBlank())
            },
            dismissButton = { QuietButton("Cancel", { editing = null }) },
        )
    }
}

// ------------------------------------------------------------------------------------------- history

@Composable
private fun HistoryScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    var query by remember { mutableStateOf("") }
    var limit by remember { mutableIntStateOf(PAGE) }
    var version by remember { mutableIntStateOf(0) }
    var items by remember { mutableStateOf<List<HistoryEntry>?>(null) }
    LaunchedEffect(query, limit, version, b.dialog) {
        delay(if (query.isEmpty()) 0 else 120)
        items = withContext(Dispatchers.IO) { b.app.history.list(query, limit) }
    }
    ScreenScaffold("History", onBack, actions = {
        IconBtn(JapeIcons.Trash, "Clear browsing data", { b.dialog = BrowserDialog.ClearData })
    }) {
        FilterField(query, { query = it; limit = PAGE }, "Search history")
        val list = items ?: return@ScreenScaffold
        if (list.isEmpty()) {
            EmptyState(
                JapeIcons.Clock,
                if (query.isEmpty()) "No history" else "No matches",
                if (query.isEmpty()) "Pages you visit in normal tabs appear here. Private tabs are never saved." else "Try different words.",
            )
            return@ScreenScaffold
        }
        val grouped = list.groupBy { dayLabel(it.lastVisit) }
        LazyColumn(Modifier.fillMaxSize()) {
            grouped.forEach { (day, entries) ->
                item(key = "h-$day") {
                    Text(day, Modifier.padding(start = 20.dp, top = 16.dp, bottom = 4.dp), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                items(entries, key = { it.id }) { h ->
                    LibraryRow(
                        title = h.title.ifBlank { UrlParts.pretty(h.url) },
                        subtitle = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(h.lastVisit)) + "  ·  " + UrlParts.displayHost(h.url),
                        url = h.url,
                        onClick = { b.openFromScreen(h.url) },
                        menu = listOf(
                            "Open in new tab" to { b.openInNewTab(h.url) },
                            "Open in private tab" to { b.openInNewTab(h.url, private = true) },
                            "Copy link" to { b.copyToClipboard("Link", h.url) },
                            "Delete" to {
                                b.app.io.launch {
                                    b.app.history.delete(h.id)
                                    withContext(Dispatchers.Main) { version++ }
                                }
                                Unit
                            },
                        ),
                    )
                }
            }
            if (list.size >= limit) {
                item(key = "more") {
                    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                        QuietButton("Show more", { limit += PAGE })
                    }
                }
            }
        }
    }
}

private const val PAGE = 200

private fun dayLabel(ts: Long): String {
    val start = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    return when {
        ts >= start -> "Today"
        ts >= start - DateUtils.DAY_IN_MILLIS -> "Yesterday"
        else -> DateFormat.getDateInstance(DateFormat.FULL).format(Date(ts))
    }
}

@Composable
private fun LibraryRow(title: String, subtitle: String, url: String, onClick: () -> Unit, menu: List<Pair<String, () -> Unit>>) {
    val c = Jape.colors
    var open by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 20.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SiteIcon(null, title, url, size = 28.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box {
            IconBtn(JapeIcons.More, "More actions", { open = true }, tint = c.muted)
            DropdownMenu(open, { open = false }, containerColor = c.surface) {
                menu.forEach { (label, action) ->
                    DropdownMenuItem(
                        text = { Text(label, color = if (label == "Delete") c.danger else c.text, style = MaterialTheme.typography.bodyMedium) },
                        onClick = { open = false; action() },
                    )
                }
            }
        }
    }
}

// ------------------------------------------------------------------------------------------- downloads

private data class DownloadItem(
    val id: Long, val title: String, val status: Int, val reason: Int, val done: Long, val total: Long, val modified: Long, val mime: String?, val uri: String?,
)

private fun queryDownloads(context: Context): List<DownloadItem> {
    val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    val out = mutableListOf<DownloadItem>()
    val cursor: Cursor = dm.query(DownloadManager.Query()) ?: return out
    cursor.use { cur ->
        fun col(name: String) = cur.getColumnIndex(name)
        while (cur.moveToNext()) {
            out += DownloadItem(
                id = cur.getLong(col(DownloadManager.COLUMN_ID)),
                title = cur.getString(col(DownloadManager.COLUMN_TITLE)) ?: "Download",
                status = cur.getInt(col(DownloadManager.COLUMN_STATUS)),
                reason = cur.getInt(col(DownloadManager.COLUMN_REASON)),
                done = cur.getLong(col(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                total = cur.getLong(col(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
                modified = cur.getLong(col(DownloadManager.COLUMN_LAST_MODIFIED_TIMESTAMP)),
                mime = cur.getString(col(DownloadManager.COLUMN_MEDIA_TYPE)),
                uri = cur.getString(col(DownloadManager.COLUMN_URI)),
            )
        }
    }
    return out.sortedByDescending { it.modified }
}

@Composable
private fun DownloadsScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    val ctx = LocalContext.current
    var items by remember { mutableStateOf<List<DownloadItem>?>(null) }
    var version by remember { mutableIntStateOf(0) }
    LaunchedEffect(version) {
        while (true) {
            items = withContext(Dispatchers.IO) { queryDownloads(ctx) }
            val active = items.orEmpty().any { it.status == DownloadManager.STATUS_RUNNING || it.status == DownloadManager.STATUS_PENDING }
            delay(if (active) 700 else 2500)
        }
    }
    val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    ScreenScaffold("Downloads", onBack, actions = {
        IconBtn(JapeIcons.Folder, "Open Downloads folder", {
            if (!b.activity.startSafely(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) {
                b.message("No app on this phone shows downloads.")
            }
        })
    }) {
        val list = items ?: return@ScreenScaffold
        if (list.isEmpty()) {
            EmptyState(JapeIcons.Download, "No downloads", "Files you download in Jape appear here and in your phone's Downloads folder.")
            return@ScreenScaffold
        }
        LazyColumn(Modifier.fillMaxSize().padding(top = 4.dp)) {
            items(list, key = { it.id }) { d ->
                val open = {
                    val uri = dm.getUriForDownloadedFile(d.id)
                    if (uri == null) {
                        b.message("This file was moved or deleted.")
                    } else {
                        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, d.mime ?: dm.getMimeTypeForDownloadedFile(d.id) ?: "*/*")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        try {
                            b.activity.startActivity(view)
                        } catch (e: ActivityNotFoundException) {
                            b.message("No app on this phone can open this file.")
                        }
                    }
                }
                val complete = d.status == DownloadManager.STATUS_SUCCESSFUL
                var menuOpen by remember { mutableStateOf(false) }
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = complete) { open() }.padding(start = 20.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(36.dp).clip(RoundedCornerShape(9.dp)).background(c.surface2), contentAlignment = Alignment.Center) {
                        JIcon(JapeIcons.File, null, tint = if (d.status == DownloadManager.STATUS_FAILED) c.danger else c.muted, size = 18.dp)
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(d.title, color = c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(statusLine(ctx, d), color = if (d.status == DownloadManager.STATUS_FAILED) c.danger else c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
                        if (d.status == DownloadManager.STATUS_RUNNING || d.status == DownloadManager.STATUS_PENDING) {
                            Spacer(Modifier.height(6.dp))
                            if (d.total > 0) {
                                LinearProgressIndicator(progress = { d.done.toFloat() / d.total }, Modifier.fillMaxWidth().height(3.dp), color = c.accent, trackColor = c.surface2, drawStopIndicator = {})
                            } else {
                                LinearProgressIndicator(Modifier.fillMaxWidth().height(3.dp), color = c.accent, trackColor = c.surface2)
                            }
                        }
                    }
                    Box {
                        IconBtn(JapeIcons.More, "More actions", { menuOpen = true }, tint = c.muted)
                        DropdownMenu(menuOpen, { menuOpen = false }, containerColor = c.surface) {
                            if (complete) DropdownMenuItem(text = { Text("Open", color = c.text) }, onClick = { menuOpen = false; open() })
                            if (d.status == DownloadManager.STATUS_FAILED && d.uri != null && UrlParts.isWeb(d.uri)) {
                                DropdownMenuItem(text = { Text("Try again", color = c.text) }, onClick = {
                                    menuOpen = false
                                    dm.remove(d.id)
                                    b.current?.let { t -> b.onDownloadRequested(t, d.uri, null, null, d.mime, -1, confirm = false) }
                                    version++
                                })
                            }
                            DropdownMenuItem(
                                text = { Text(if (complete) "Delete file" else "Cancel download", color = c.danger) },
                                onClick = {
                                    menuOpen = false
                                    dm.remove(d.id)
                                    version++
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun statusLine(ctx: Context, d: DownloadItem): String {
    fun size(n: Long) = Formatter.formatShortFileSize(ctx, n)
    return when (d.status) {
        DownloadManager.STATUS_SUCCESSFUL -> listOf(
            if (d.total > 0) size(d.total) else null,
            DateUtils.getRelativeTimeSpanString(d.modified, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString(),
        ).filterNotNull().joinToString(" · ")
        DownloadManager.STATUS_RUNNING -> if (d.total > 0) "${size(d.done)} of ${size(d.total)}" else "Downloading… ${size(d.done)}"
        DownloadManager.STATUS_PENDING -> "Starting…"
        DownloadManager.STATUS_PAUSED -> when (d.reason) {
            DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "Waiting for network"
            DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "Waiting for Wi-Fi"
            DownloadManager.PAUSED_WAITING_TO_RETRY -> "Waiting to retry"
            else -> "Paused"
        }
        DownloadManager.STATUS_FAILED -> when (d.reason) {
            DownloadManager.ERROR_INSUFFICIENT_SPACE -> "Failed: not enough storage"
            DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "Failed: file already exists"
            DownloadManager.ERROR_CANNOT_RESUME -> "Failed: couldn't resume"
            in 400..599 -> "Failed: server error ${d.reason}"
            else -> "Failed"
        }
        else -> ""
    }
}
