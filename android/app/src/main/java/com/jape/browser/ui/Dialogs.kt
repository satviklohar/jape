package com.jape.browser.ui

import android.net.http.SslCertificate
import android.text.format.Formatter
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserDialog
import com.jape.browser.browser.PermissionKind
import com.jape.browser.browser.Screen
import com.jape.browser.browser.originOf
import com.jape.browser.core.Sites
import com.jape.browser.core.UrlParts
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import com.jape.browser.core.TabLogic
import java.text.DateFormat

@Composable
fun Dialogs(b: BrowserController) {
    when (val d = b.dialog) {
        null -> Unit
        BrowserDialog.Menu -> MenuSheet(b)
        BrowserDialog.SiteInfo -> SiteInfoSheet(b)
        is BrowserDialog.LinkMenu -> LinkMenuSheet(b, d)
        is BrowserDialog.Permission -> PermissionDialog(b, d)
        is BrowserDialog.ExternalApp -> ExternalAppDialog(b, d)
        is BrowserDialog.Download -> DownloadDialog(b, d)
        is BrowserDialog.ConfirmCloseAll -> ConfirmCloseAllDialog(b, d)
        is BrowserDialog.MoveToGroup -> MoveToGroupDialog(b, d)
        BrowserDialog.NewGroup -> NewGroupDialog(b)
        is BrowserDialog.EditGroup -> EditGroupDialog(b, d)
        BrowserDialog.ClearData -> ClearDataDialog(b)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(b: BrowserController, content: @Composable () -> Unit) {
    val c = Jape.colors
    ModalBottomSheet(
        onDismissRequest = { b.dialog = null },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = c.surface,
        contentColor = c.text,
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 8.dp)) {
            content()
        }
    }
}

@Composable
private fun SheetItem(
    icon: ImageVector,
    label: String,
    onClick: (() -> Unit)?,
    enabled: Boolean = true,
    subtitle: String? = null,
    tint: androidx.compose.ui.graphics.Color? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val c = Jape.colors
    Row(
        Modifier.fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        JIcon(icon, null, tint = if (!enabled) c.muted.copy(alpha = 0.4f) else tint ?: c.text, size = 20.dp)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(label, color = if (enabled) c.text else c.muted.copy(alpha = 0.6f), style = MaterialTheme.typography.bodyMedium)
            if (subtitle != null) Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall)
        }
        trailing?.invoke()
    }
}

@Composable
private fun MenuSheet(b: BrowserController) {
    val c = Jape.colors
    val tab = b.current
    val web = tab != null && !tab.onStartPage && tab.isWeb
    Sheet(b) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            IconBtn(JapeIcons.Back, "Back", { b.dialog = null; b.handleBack() }, enabled = tab != null && (tab.canGoBack || tab.interstitial != null))
            IconBtn(JapeIcons.Forward, "Forward", { b.dialog = null; b.goForward() }, enabled = tab?.canGoForward == true)
            IconBtn(
                if (tab?.bookmarked == true) JapeIcons.BookmarkFilled else JapeIcons.Bookmark,
                if (tab?.bookmarked == true) "Remove bookmark" else "Bookmark this page",
                { b.toggleBookmark() }, enabled = web, selected = tab?.bookmarked == true,
            )
            IconBtn(JapeIcons.Reload, "Reload", { b.dialog = null; b.reloadOrStop() }, enabled = tab != null && !tab.onStartPage)
            IconBtn(JapeIcons.Share, "Share page", { b.dialog = null; tab?.let { b.share(it.url, it.title) } }, enabled = web)
        }
        Spacer(Modifier.height(4.dp))
        RowDivider(0.dp)
        SheetItem(JapeIcons.Plus, "New tab", { b.dialog = null; b.newTab() })
        SheetItem(JapeIcons.Private, "New private tab", { b.dialog = null; b.newTab(private = true) }, tint = c.private)
        RowDivider(56.dp)
        SheetItem(JapeIcons.Bookmark, "Bookmarks", { b.openScreen(Screen.Bookmarks) })
        SheetItem(JapeIcons.Clock, "History", { b.openScreen(Screen.History) })
        SheetItem(JapeIcons.Download, "Downloads", { b.openScreen(Screen.Downloads) })
        RowDivider(56.dp)
        SheetItem(JapeIcons.Find, "Find in page", { b.startFind() }, enabled = web)
        SheetItem(JapeIcons.Desktop, "Desktop site", { b.toggleDesktopMode() }, enabled = web) {
            JSwitch(tab?.desktopMode == true, onCheckedChange = if (web) ({ _ -> b.toggleDesktopMode() }) else null, enabled = web)
        }
        val site = tab?.let { Sites.registrableDomain(it.pageHost) } ?: ""
        val siteOn = web && b.prefs.adBlock && site !in b.prefs.adBlockOffSites
        SheetItem(
            JapeIcons.Shield, "Block ads & trackers here", { b.toggleSiteBlocking() },
            enabled = web && b.prefs.adBlock,
            subtitle = when {
                !b.prefs.adBlock -> "Turned off in Settings"
                !web -> null
                siteOn -> "${tab!!.blockedCount} blocked on this page"
                else -> "Off for $site"
            },
        ) {
            JSwitch(siteOn, onCheckedChange = if (web && b.prefs.adBlock) ({ _ -> b.toggleSiteBlocking() }) else null, enabled = web && b.prefs.adBlock)
        }
        RowDivider(56.dp)
        SheetItem(JapeIcons.Settings, "Settings", { b.openScreen(Screen.Settings) })
    }
}

@Composable
private fun SiteInfoSheet(b: BrowserController) {
    val c = Jape.colors
    val tab = b.current ?: return
    val host = UrlParts.displayHost(tab.url)
    val origin = originOf(tab.url)
    @Suppress("UNUSED_VARIABLE") val refresh = b.privateVersion
    val perms = b.permissionsFor(tab, origin)
    Sheet(b) {
        Row(Modifier.padding(horizontal = 20.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            SiteIcon(tab.favicon, tab.title, tab.url, size = 28.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(host.ifEmpty { tab.url }, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (tab.title.isNotBlank()) Text(tab.title, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(8.dp))
        RowDivider(0.dp)
        if (tab.isSecure) {
            val cert = tab.webView?.certificate
            SheetItem(JapeIcons.Lock, "Connection is secure", null, subtitle = certificateSummary(cert), tint = c.success)
        } else {
            SheetItem(
                JapeIcons.Warning, "Connection is not secure", null, tint = c.warning,
                subtitle = "Don't enter passwords, payment details or other sensitive information on this site.",
            )
        }
        val site = Sites.registrableDomain(tab.pageHost)
        val siteOn = b.prefs.adBlock && site !in b.prefs.adBlockOffSites
        SheetItem(
            JapeIcons.Shield, "Ads & trackers blocked: ${if (siteOn) tab.blockedCount else 0}", { b.toggleSiteBlocking() },
            enabled = b.prefs.adBlock,
            subtitle = if (!b.prefs.adBlock) "Blocking is off in Settings" else if (siteOn) "Blocking is on for $site" else "Blocking is off for $site",
        ) {
            JSwitch(siteOn, onCheckedChange = if (b.prefs.adBlock) ({ _ -> b.toggleSiteBlocking() }) else null, enabled = b.prefs.adBlock)
        }
        if (perms.isNotEmpty()) {
            RowDivider(56.dp)
            Text("Permissions", Modifier.padding(start = 20.dp, top = 10.dp, bottom = 2.dp), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            perms.forEach { (kind, allowed) ->
                SheetItem(kindIcon(kind), kind.label, null, subtitle = if (allowed) "Allowed" else "Blocked") {
                    TextAction("Reset", { b.forgetPermission(tab, origin, kind.key) }, color = c.accent)
                }
            }
        }
        if (tab.isPrivate) {
            Text(
                "Private tab: permissions you give are forgotten when you close your last private tab.",
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp), color = c.muted, style = MaterialTheme.typography.bodySmall,
            )
        } else {
            RowDivider(56.dp)
            SheetItem(JapeIcons.Settings, "All site permissions", { b.openScreen(Screen.SitePermissions) })
        }
    }
}

private fun certificateSummary(cert: SslCertificate?): String {
    cert ?: return "Your connection to this site is encrypted."
    val issuer = cert.issuedBy?.oName?.takeIf { it.isNotBlank() } ?: cert.issuedBy?.cName ?: "unknown"
    val until = cert.validNotAfterDate?.let { DateFormat.getDateInstance(DateFormat.MEDIUM).format(it) }
    return "Certificate issued by $issuer" + (until?.let { ", valid until $it" } ?: "") + "."
}

fun kindIcon(kind: PermissionKind): ImageVector = when (kind) {
    PermissionKind.CAMERA -> JapeIcons.Camera
    PermissionKind.MICROPHONE -> JapeIcons.Mic
    PermissionKind.LOCATION -> JapeIcons.Location
    PermissionKind.PROTECTED_MEDIA -> JapeIcons.Film
}

@Composable
private fun LinkMenuSheet(b: BrowserController, d: BrowserDialog.LinkMenu) {
    val c = Jape.colors
    val link = d.linkUrl
    val image = d.imageUrl?.takeIf { UrlParts.isWeb(it) || it.startsWith("data:") }
    Sheet(b) {
        Text(
            (link ?: image ?: "").let { if (it.startsWith("data:")) "Image" else it },
            Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
            color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        RowDivider(0.dp)
        if (link != null) {
            SheetItem(JapeIcons.Plus, "Open in new tab", {
                b.dialog = null
                val opened = b.newTab(link, private = d.tab.isPrivate, openerId = d.tab.id, select = false)
                b.message("Opened in a new tab", "Switch") { if (b.tabs.contains(opened)) b.select(opened) }
            })
            if (!d.tab.isPrivate) SheetItem(JapeIcons.Private, "Open in private tab", { b.dialog = null; b.newTab(link, private = true) }, tint = c.private)
            SheetItem(JapeIcons.Copy, "Copy link", { b.dialog = null; b.copyToClipboard("Link", link) })
            SheetItem(JapeIcons.Share, "Share link", { b.dialog = null; b.share(link) })
        }
        if (image != null) {
            if (link != null) RowDivider(56.dp)
            if (UrlParts.isWeb(image)) SheetItem(JapeIcons.Image, "Open image in new tab", { b.dialog = null; b.newTab(image, private = d.tab.isPrivate, openerId = d.tab.id) })
            SheetItem(JapeIcons.Download, "Download image", { b.downloadImage(d.tab, image) })
            if (UrlParts.isWeb(image)) SheetItem(JapeIcons.Copy, "Copy image link", { b.dialog = null; b.copyToClipboard("Image link", image) })
        }
    }
}

@Composable
private fun PermissionDialog(b: BrowserController, d: BrowserDialog.Permission) {
    val c = Jape.colors
    var remember by remember(d) { mutableStateOf(true) }
    AlertDialog(
        onDismissRequest = { d.onDecision(false, false) },
        containerColor = c.surface,
        icon = { JIcon(kindIcon(d.kinds.first()), null, tint = c.text, size = 24.dp) },
        title = { Text("${UrlParts.displayHost(d.origin)} wants to", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                d.kinds.forEach { k ->
                    Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        JIcon(kindIcon(k), null, tint = c.muted, size = 18.dp)
                        Spacer(Modifier.width(10.dp))
                        Text(k.request.replaceFirstChar { it.uppercase() }, color = c.text, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { remember = !remember },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(remember, { remember = it }, colors = CheckboxDefaults.colors(checkedColor = c.accent, uncheckedColor = c.muted))
                    Text(
                        if (d.isPrivate) "Remember until I close private tabs" else "Remember for this site",
                        color = c.text, style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        },
        confirmButton = { InkButton("Allow", { d.onDecision(true, remember) }) },
        dismissButton = { QuietButton("Block", { d.onDecision(false, remember) }) },
    )
}

@Composable
private fun ExternalAppDialog(b: BrowserController, d: BrowserDialog.ExternalApp) {
    val c = Jape.colors
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        icon = { JIcon(JapeIcons.External, null, tint = c.text, size = 24.dp) },
        title = { Text("Open another app?", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                Text(d.description, color = c.text, style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(6.dp))
                Text(
                    "${UrlParts.displayHost(d.tab.url).ifEmpty { "This page" }} wants to open something outside Jape.",
                    color = c.muted, style = MaterialTheme.typography.bodySmall,
                )
            }
        },
        confirmButton = { InkButton("Open", { b.openExternally(d) }) },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun DownloadDialog(b: BrowserController, d: BrowserDialog.Download) {
    val c = Jape.colors
    val ctx = LocalContext.current
    val r = d.request
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        icon = { JIcon(JapeIcons.Download, null, tint = c.text, size = 24.dp) },
        title = { Text("Download file?", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                Text(r.fileName, color = c.text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 3, overflow = TextOverflow.Ellipsis)
                val parts = listOfNotNull(
                    r.contentLength.takeIf { it > 0 }?.let { Formatter.formatShortFileSize(ctx, it) },
                    UrlParts.displayHost(r.url).takeIf { it.isNotEmpty() },
                )
                if (parts.isNotEmpty()) Text(parts.joinToString(" · "), color = c.muted, style = MaterialTheme.typography.bodySmall)
                if (r.isPrivate) {
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "This file will be saved to your Downloads folder and stays there after you close private tabs.",
                        color = c.privateInk, style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        },
        confirmButton = { InkButton("Download", { b.startDownload(r) }) },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun ConfirmCloseAllDialog(b: BrowserController, d: BrowserDialog.ConfirmCloseAll) {
    val c = Jape.colors
    val n = b.tabs.count { it.isPrivate == d.private }
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        title = { Text(if (d.private) "Close all private tabs?" else "Close all $n tabs?", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Text(
                if (d.private) "Their cookies and site data will be deleted." else "You can find the pages again in History.",
                color = c.muted, style = MaterialTheme.typography.bodyMedium,
            )
        },
        confirmButton = {
            InkButton("Close all", {
                b.dialog = null
                b.closeAll(d.private)
            }, color = c.danger)
        },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun ClearDataDialog(b: BrowserController) {
    val c = Jape.colors
    var history by remember { mutableStateOf(true) }
    var cookies by remember { mutableStateOf(true) }
    var cache by remember { mutableStateOf(true) }
    var permissions by remember { mutableStateOf(false) }
    var tabs by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        title = { Text("Clear browsing data", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                Text("From all time. Private tabs aren't affected.", color = c.muted, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(6.dp))
                CheckRow("History", "Pages you visited", history) { history = it }
                CheckRow("Cookies and site data", "Signs you out of most sites", cookies) { cookies = it }
                CheckRow("Cached images and files", "Pages may load more slowly next time", cache) { cache = it }
                CheckRow("Site permissions", "Camera, microphone, location…", permissions) { permissions = it }
                CheckRow("Open tabs", "Closes all normal tabs", tabs) { tabs = it }
            }
        },
        confirmButton = {
            InkButton("Clear data", { b.clearBrowsingData(history, cookies, cache, permissions, tabs) }, color = c.danger, enabled = history || cookies || cache || permissions || tabs)
        },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun CheckRow(title: String, subtitle: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val c = Jape.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { onChange(!checked) }.padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked, onChange, colors = CheckboxDefaults.colors(checkedColor = c.accent, uncheckedColor = c.muted))
        Column {
            Text(title, color = c.text, style = MaterialTheme.typography.bodyMedium)
            Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

// ------------------------------------------------------------------------------------------- tab groups

@Composable
private fun GroupNameField(value: String, onChange: (String) -> Unit, placeholder: String, onDone: () -> Unit) {
    val c = Jape.colors
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Box(
        Modifier.fillMaxWidth().height(48.dp).clip(RoundedCornerShape(10.dp)).background(c.surface2)
            .border(1.dp, c.border, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (value.isEmpty()) Text(placeholder, color = c.muted, style = MaterialTheme.typography.bodyMedium)
        BasicTextField(
            value = value,
            onValueChange = { onChange(it.take(TabLogic.MAX_GROUP_NAME)) },
            singleLine = true,
            textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.text),
            cursorBrush = SolidColor(c.accent),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
            modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = placeholder },
        )
    }
}

@Composable
private fun MoveToGroupDialog(b: BrowserController, d: BrowserDialog.MoveToGroup) {
    val c = Jape.colors
    val groups = b.groupNames()
    var name by remember { mutableStateOf("") }
    val move: (String) -> Unit = { g ->
        b.dialog = null
        b.moveToGroup(d.tab, g)
    }
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        title = { Text("Move to group", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for (g in groups) {
                    GroupOption(g, groupColor(g), selected = d.tab.group == g) { move(g) }
                }
                if (d.tab.group.isNotEmpty()) GroupOption("No group", null, selected = false) { move("") }
                Spacer(Modifier.height(12.dp))
                GroupNameField(name, { name = it }, "New group name") { if (TabLogic.cleanGroupName(name).isNotEmpty()) move(name) }
            }
        },
        confirmButton = { InkButton("Create", { move(name) }, enabled = TabLogic.cleanGroupName(name).isNotEmpty()) },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun GroupOption(label: String, color: androidx.compose.ui.graphics.Color?, selected: Boolean, onClick: () -> Unit) {
    val c = Jape.colors
    Row(
        Modifier.fillMaxWidth().height(48.dp).clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (color != null) Box(Modifier.size(12.dp).clip(CircleShape).background(color)) else JIcon(JapeIcons.Close, null, tint = c.muted, size = 14.dp)
        Spacer(Modifier.width(12.dp))
        Text(label, Modifier.weight(1f), color = c.text, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (selected) JIcon(JapeIcons.Check, "Current group", tint = c.accent, size = 18.dp)
    }
}

@Composable
private fun NewGroupDialog(b: BrowserController) {
    val c = Jape.colors
    var name by remember { mutableStateOf("") }
    val create = {
        val g = TabLogic.cleanGroupName(name)
        if (g.isNotEmpty()) {
            b.dialog = null
            b.switcherGroup = g
            b.showSwitcher = false
            b.newTab(group = g)
        }
    }
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        title = { Text("New tab group", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                Text("Keep related tabs together, like Work, Shopping or a trip. Long-press any tab to move it into a group.", color = c.muted, style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(14.dp))
                GroupNameField(name, { name = it }, "Group name") { create() }
            }
        },
        confirmButton = { InkButton("Create", { create() }, enabled = TabLogic.cleanGroupName(name).isNotEmpty()) },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}

@Composable
private fun EditGroupDialog(b: BrowserController, d: BrowserDialog.EditGroup) {
    val c = Jape.colors
    var name by remember { mutableStateOf(d.name) }
    val rename = {
        val g = TabLogic.cleanGroupName(name)
        if (g.isNotEmpty()) {
            b.dialog = null
            b.tabs.filter { !it.isPrivate && it.group == d.name }.forEach { b.moveToGroup(it, g) }
            if (b.switcherGroup == d.name) b.switcherGroup = g
        }
    }
    AlertDialog(
        onDismissRequest = { b.dialog = null },
        containerColor = c.surface,
        title = { Text("Edit group", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column {
                GroupNameField(name, { name = it }, "Group name") { rename() }
                Spacer(Modifier.height(10.dp))
                TextAction("Ungroup tabs (they stay open)", { b.dialog = null; b.ungroup(d.name) }, color = c.danger)
            }
        },
        confirmButton = { InkButton("Save", { rename() }, enabled = TabLogic.cleanGroupName(name).isNotEmpty()) },
        dismissButton = { QuietButton("Cancel", { b.dialog = null }) },
    )
}
