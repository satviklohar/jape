package com.jape.browser.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.BuildConfig
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserDialog
import com.jape.browser.browser.PermissionKind
import com.jape.browser.browser.Screen
import com.jape.browser.core.Prefs
import com.jape.browser.core.SearchEngine
import com.jape.browser.core.SearchShortcut
import com.jape.browser.core.SettingsRepository
import com.jape.browser.core.Shortcuts
import com.jape.browser.core.UrlParts
import com.jape.browser.ui.EmptyState
import com.jape.browser.ui.Group
import com.jape.browser.ui.IconBtn
import com.jape.browser.ui.InkButton
import com.jape.browser.ui.JapeMark
import com.jape.browser.ui.QuietButton
import com.jape.browser.ui.RowDivider
import com.jape.browser.ui.ScreenScaffold
import com.jape.browser.ui.SectionLabel
import com.jape.browser.ui.SettingRow
import com.jape.browser.ui.SwitchRow
import com.jape.browser.ui.TextAction
import com.jape.browser.ui.kindIcon
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import java.text.NumberFormat
import kotlin.math.roundToInt

@Composable
fun SettingsScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    val p = b.prefs
    ScreenScaffold("Settings", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            if (!b.activity.isDefaultBrowser) {
                Spacer(Modifier.height(8.dp))
                Group {
                    SettingRow(
                        "Make Jape your default browser", subtitle = "Open links from other apps in Jape",
                        icon = JapeIcons.Browser, iconTint = c.text,
                    ) { InkButton("Set", { b.activity.requestDefaultBrowser() }) }
                }
            }

            SectionLabel("Google account")
            Group {
                SettingRow(
                    "Sign in to Google", subtitle = "Gmail, YouTube, Drive and other Google sites, signed in inside Jape",
                    icon = JapeIcons.User, onClick = { b.signInToGoogle() },
                ) { Chevron() }
                RowDivider(50.dp)
                SettingRow(
                    "Welcome setup", subtitle = "Search engine, default browser and Google account",
                    icon = JapeIcons.Info, onClick = { b.screens.clear(); b.updatePrefs { it.copy(setupDone = false) } },
                ) { Chevron() }
            }

            SectionLabel("Search")
            Group {
                SettingRow("Search engine", subtitle = p.searchEngine.label, icon = JapeIcons.Search, onClick = { b.openScreen(Screen.SearchEngine) }) { Chevron() }
                RowDivider(50.dp)
                SettingRow(
                    "Search shortcuts", subtitle = "${Shortcuts.BUILTIN.size} built in" + if (p.customShortcuts.isNotEmpty()) " · ${p.customShortcuts.size} yours" else "",
                    icon = JapeIcons.Bolt, onClick = { b.openScreen(Screen.Shortcuts) },
                ) { Chevron() }
            }

            SectionLabel("Privacy & security")
            Group {
                SwitchRow(
                    "Block ads & trackers", p.adBlock, { on -> b.updatePrefs { it.copy(adBlock = on) } },
                    subtitle = "${NumberFormat.getIntegerInstance().format(p.totalBlocked)} blocked so far · EasyList & EasyPrivacy",
                    icon = JapeIcons.Shield,
                )
                RowDivider(50.dp)
                SettingRow(
                    "Sites where blocking is off", subtitle = if (p.adBlockOffSites.isEmpty()) "None" else "${p.adBlockOffSites.size} sites",
                    icon = JapeIcons.ShieldOff, onClick = { b.openScreen(Screen.BlockingExceptions) },
                ) { Chevron() }
                RowDivider(50.dp)
                SwitchRow(
                    "HTTPS-Only mode", p.httpsOnly, { on -> b.updatePrefs { it.copy(httpsOnly = on) } },
                    subtitle = "Use secure connections, and warn before opening a site that doesn't support them",
                    icon = JapeIcons.Lock,
                )
                RowDivider(50.dp)
                SwitchRow(
                    "Block third-party cookies", p.blockThirdPartyCookies, { on -> b.updatePrefs { it.copy(blockThirdPartyCookies = on) } },
                    subtitle = "Stops sites from tracking you across other sites. Some embedded content may need it.",
                    icon = JapeIcons.Globe,
                )
                RowDivider(50.dp)
                SettingRow(
                    "Safe Browsing", subtitle = "Always on. Android System WebView warns you about dangerous and deceptive sites (Google Safe Browsing).",
                    icon = JapeIcons.Shield,
                )
                RowDivider(50.dp)
                SettingRow(
                    "Private tabs",
                    subtitle = if (b.profiles.isolated) "Isolated storage profile — deleted when you close your last private tab"
                    else "Limited: this WebView can't isolate storage, so cookies and site storage are off in private tabs. Update Android System WebView for full isolation.",
                    icon = JapeIcons.Private, iconTint = c.private,
                )
                RowDivider(50.dp)
                SwitchRow(
                    "Hide private tabs from screenshots", p.securePrivateScreens, { on -> b.updatePrefs { it.copy(securePrivateScreens = on) } },
                    subtitle = "Also hides them in the recent-apps preview",
                    icon = JapeIcons.Image,
                )
                RowDivider(50.dp)
                SettingRow("Site permissions", subtitle = "Camera, microphone, location, protected content", icon = JapeIcons.Camera, onClick = { b.openScreen(Screen.SitePermissions) }) { Chevron() }
                RowDivider(50.dp)
                SettingRow("Clear browsing data", subtitle = "History, cookies, cache…", icon = JapeIcons.Trash, onClick = { b.dialog = BrowserDialog.ClearData }) { Chevron() }
            }

            SectionLabel("Web pages")
            Group {
                TextSizeRow(p.textZoom) { z -> b.updatePrefs { it.copy(textZoom = z) } }
                RowDivider(50.dp)
                SwitchRow(
                    "Darken pages in dark theme", p.darkPages, { on -> b.updatePrefs { it.copy(darkPages = on) } },
                    subtitle = "When your phone uses dark theme, sites without a dark design of their own are darkened",
                    icon = JapeIcons.Moon,
                )
                RowDivider(50.dp)
                SwitchRow(
                    "Reopen tabs on start", p.restoreTabs, { on -> b.updatePrefs { it.copy(restoreTabs = on) } },
                    subtitle = "Private tabs are never reopened", icon = JapeIcons.Tabs,
                )
            }

            SectionLabel("About")
            Group {
                SettingRow("About Jape", subtitle = "Version ${BuildConfig.VERSION_NAME}", icon = JapeIcons.Info, onClick = { b.openScreen(Screen.About) }) { Chevron() }
            }
        }
    }
}

@Composable
private fun Chevron() = com.jape.browser.ui.JIcon(JapeIcons.ChevronRight, null, tint = Jape.colors.muted, size = 18.dp)

@Composable
private fun TextSizeRow(zoom: Int, onChange: (Int) -> Unit) {
    val c = Jape.colors
    var value by remember(zoom) { mutableFloatStateOf(zoom.toFloat()) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            com.jape.browser.ui.JIcon(JapeIcons.TextSize, null, tint = c.muted)
            Spacer(Modifier.width(14.dp))
            Text("Text size", Modifier.weight(1f), color = c.text, style = MaterialTheme.typography.bodyMedium)
            Text("${value.roundToInt()}%", color = c.muted, style = MaterialTheme.typography.bodySmall)
            if (value.roundToInt() != 100) TextAction("Reset", { value = 100f; onChange(100) }, color = c.accent)
        }
        Slider(
            value = value,
            onValueChange = { value = (it / 10f).roundToInt() * 10f },
            onValueChangeFinished = { onChange(value.roundToInt()) },
            valueRange = Prefs.MIN_TEXT_ZOOM.toFloat()..Prefs.MAX_TEXT_ZOOM.toFloat(),
            steps = (Prefs.MAX_TEXT_ZOOM - Prefs.MIN_TEXT_ZOOM) / 10 - 1,
            colors = SliderDefaults.colors(thumbColor = c.accent, activeTrackColor = c.accent, inactiveTrackColor = c.surface2, activeTickColor = c.accent, inactiveTickColor = c.border),
        )
        Text(
            "Reading should be comfortable. This is how big text on web pages will be.",
            color = c.text, fontSize = (14f * value / 100f).sp, lineHeight = (20f * value / 100f).sp,
        )
    }
}

@Composable
fun SearchEngineScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    ScreenScaffold("Search engine", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 8.dp, bottom = 24.dp)) {
            Group {
                SearchEngine.entries.forEachIndexed { i, e ->
                    if (i > 0) RowDivider(56.dp)
                    Row(
                        Modifier.fillMaxWidth().clickable { b.updatePrefs { it.copy(searchEngine = e) } }.padding(horizontal = 8.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(b.prefs.searchEngine == e, { b.updatePrefs { it.copy(searchEngine = e) } }, colors = RadioButtonDefaults.colors(selectedColor = c.accent, unselectedColor = c.muted))
                        Column(Modifier.weight(1f).padding(start = 4.dp)) {
                            Text(e.label, color = c.text, style = MaterialTheme.typography.bodyMedium)
                            Text(UrlParts.displayHost(e.prefix), color = c.muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
            Text(
                "Searches go straight to the engine you choose. Jape doesn't see or keep them, except in your history in normal tabs.",
                Modifier.padding(horizontal = 20.dp, vertical = 12.dp), color = c.muted, style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
fun ShortcutsScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    var adding by remember { mutableStateOf(false) }
    val custom = b.prefs.customShortcuts
    ScreenScaffold("Search shortcuts", onBack, actions = { IconBtn(JapeIcons.Plus, "Add shortcut", { adding = true }) }) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            Text(
                "Type a keyword, a space and your search in the address bar — “yt lofi beats” searches YouTube. An @ in front works too: “@wiki Paris”.",
                Modifier.padding(horizontal = 20.dp, vertical = 12.dp), color = c.muted, style = MaterialTheme.typography.bodySmall,
            )
            SectionLabel("Your shortcuts")
            Group {
                if (custom.isEmpty()) {
                    SettingRow("No shortcuts of your own yet", subtitle = "Yours take priority over built-in ones with the same keyword", titleColor = c.muted)
                }
                custom.forEachIndexed { i, s ->
                    if (i > 0) RowDivider(16.dp)
                    ShortcutRow(s) {
                        IconBtn(JapeIcons.Trash, "Delete shortcut ${s.key}", { b.updatePrefs { p -> p.copy(customShortcuts = p.customShortcuts - s) } }, tint = c.muted)
                    }
                }
                RowDivider(0.dp)
                SettingRow("Add shortcut", icon = JapeIcons.Plus, iconTint = c.text, onClick = { adding = true })
            }
            SectionLabel("Built in")
            Group {
                Shortcuts.BUILTIN.forEachIndexed { i, s ->
                    if (i > 0) RowDivider(16.dp)
                    val overridden = custom.any { it.key == s.key }
                    ShortcutRow(s, dim = overridden)
                }
            }
        }
    }
    if (adding) AddShortcutDialog(b, onDone = { adding = false })
}

@Composable
private fun ShortcutRow(s: SearchShortcut, dim: Boolean = false, trailing: (@Composable () -> Unit)? = null) {
    val c = Jape.colors
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.clip(RoundedCornerShape(7.dp)).background(c.surface2).padding(horizontal = 8.dp, vertical = 3.dp)) {
            Text(s.key, color = if (dim) c.muted else c.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(s.name + if (dim) " (replaced by yours)" else "", color = if (dim) c.muted else c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(UrlParts.displayHost(s.url), color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
        }
        trailing?.invoke()
    }
}

@Composable
private fun AddShortcutDialog(b: BrowserController, onDone: () -> Unit) {
    val c = Jape.colors
    var key by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("https://") }
    val k = key.trim().lowercase().removePrefix("@")
    val candidate = SearchShortcut(k, name.trim(), url.trim())
    val keyOk = Shortcuts.isValidKey(k)
    val urlOk = Shortcuts.isValidTemplate(url.trim())
    val valid = SettingsRepository.isValid(candidate)
    val fieldColors = OutlinedTextFieldDefaults.colors(focusedBorderColor = c.accent, focusedLabelColor = c.accent, cursorColor = c.accent)
    AlertDialog(
        onDismissRequest = onDone,
        containerColor = c.surface,
        title = { Text("Add search shortcut", style = MaterialTheme.typography.titleMedium, color = c.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    key, { key = it.take(13) }, singleLine = true, label = { Text("Keyword") }, colors = fieldColors,
                    isError = key.isNotEmpty() && !keyOk,
                    supportingText = { Text("Letters, digits or dashes, up to 12", color = if (key.isNotEmpty() && !keyOk) c.danger else c.muted) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false),
                )
                OutlinedTextField(name, { name = it.take(40) }, singleLine = true, label = { Text("Name") }, colors = fieldColors)
                OutlinedTextField(
                    url, { url = it.take(500) }, singleLine = true, label = { Text("Search URL") }, colors = fieldColors,
                    isError = url.length > 8 && !urlOk,
                    supportingText = { Text("Use %s where the search goes, e.g. https://example.com/search?q=%s", color = if (url.length > 8 && !urlOk) c.danger else c.muted) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                )
            }
        },
        confirmButton = {
            InkButton("Add", {
                b.updatePrefs { p -> p.copy(customShortcuts = p.customShortcuts.filter { it.key != candidate.key } + candidate) }
                onDone()
            }, enabled = valid)
        },
        dismissButton = { QuietButton("Cancel", onDone) },
    )
}

@Composable
fun SitePermissionsScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    val all = b.savedPermissions()
    var confirmReset by remember { mutableStateOf(false) }
    ScreenScaffold("Site permissions", onBack, actions = {
        if (all.isNotEmpty()) TextAction("Reset all", { confirmReset = true }, color = c.danger)
    }) {
        if (all.isEmpty()) {
            EmptyState(JapeIcons.Camera, "No saved permissions", "When a site asks for your camera, microphone or location, your answer is remembered here.")
            return@ScreenScaffold
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            all.groupBy { it.origin }.forEach { (origin, perms) ->
                SectionLabel(UrlParts.displayHost(origin).ifEmpty { origin })
                Group {
                    perms.forEachIndexed { i, sp ->
                        if (i > 0) RowDivider(50.dp)
                        val kind = PermissionKind.fromKey(sp.kind)
                        SettingRow(
                            kind?.label ?: sp.kind,
                            subtitle = if (sp.allowed) "Allowed" else "Blocked",
                            icon = kind?.let { kindIcon(it) } ?: JapeIcons.Info,
                            onClick = { b.setSavedPermission(sp.origin, sp.kind, !sp.allowed) },
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                TextAction(if (sp.allowed) "Block" else "Allow", { b.setSavedPermission(sp.origin, sp.kind, !sp.allowed) }, color = c.accent)
                                IconBtn(JapeIcons.Close, "Forget", { b.forgetPermission(null, sp.origin, sp.kind) }, tint = c.muted)
                            }
                        }
                    }
                }
            }
            Text(
                "Sites can only ask over secure (HTTPS) connections. Android may also ask you to allow Jape itself to use the camera, microphone or location.",
                Modifier.padding(horizontal = 20.dp, vertical = 12.dp), color = c.muted, style = MaterialTheme.typography.bodySmall,
            )
        }
    }
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            containerColor = c.surface,
            title = { Text("Reset all site permissions?", style = MaterialTheme.typography.titleMedium, color = c.text) },
            text = { Text("Sites will ask again next time they need your camera, microphone or location.", color = c.muted) },
            confirmButton = { InkButton("Reset", { confirmReset = false; b.forgetAllPermissions() }, color = c.danger) },
            dismissButton = { QuietButton("Cancel", { confirmReset = false }) },
        )
    }
}

@Composable
fun BlockingExceptionsScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    val sites = b.prefs.adBlockOffSites.sorted()
    ScreenScaffold("Sites where blocking is off", onBack) {
        if (sites.isEmpty()) {
            EmptyState(JapeIcons.Shield, "Blocking is on everywhere", "If a site doesn't work properly, open its menu and turn off “Block ads & trackers here”.")
            return@ScreenScaffold
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 8.dp, bottom = 24.dp)) {
            Group {
                sites.forEachIndexed { i, site ->
                    if (i > 0) RowDivider(16.dp)
                    SettingRow(site, subtitle = "Ads and trackers allowed") {
                        TextAction("Block again", { b.updatePrefs { p -> p.copy(adBlockOffSites = p.adBlockOffSites - site) } }, color = c.accent)
                    }
                }
            }
        }
    }
}

@Composable
fun AboutScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    ScreenScaffold("About Jape", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                JapeMark(56.dp)
                Spacer(Modifier.height(12.dp))
                Text("Jape", color = c.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                Text("Version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", color = c.muted, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(6.dp))
                Text("A fast, private, professional browser.", color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
            Group {
                SettingRow("Engine", subtitle = "Android System WebView ${b.webViewVersion ?: ""} (Chromium)".replace("  ", " "), icon = JapeIcons.Globe)
                RowDivider(50.dp)
                SettingRow(
                    "Private tab isolation", subtitle = if (b.profiles.isolated) "Supported — separate WebView profile" else "Not supported by this WebView version",
                    icon = JapeIcons.Private, iconTint = c.private,
                )
                RowDivider(50.dp)
                SettingRow(
                    "Default browser", subtitle = if (b.activity.isDefaultBrowser) "Jape is your default browser" else "Another app is your default browser",
                    icon = JapeIcons.Browser,
                ) { if (!b.activity.isDefaultBrowser) TextAction("Change", { b.activity.requestDefaultBrowser() }, color = c.accent) }
            }
            Spacer(Modifier.height(16.dp))
            Group {
                SettingRow("Privacy policy", icon = JapeIcons.Lock, onClick = { b.openScreen(Screen.PrivacyPolicy) }) { Chevron() }
                RowDivider(50.dp)
                SettingRow("Open-source licences", subtitle = "Including the EasyList blocklists", icon = JapeIcons.File, onClick = { b.openScreen(Screen.Licences) }) { Chevron() }
                if (BuildConfig.WEBSITE_URL.isNotEmpty()) {
                    RowDivider(50.dp)
                    SettingRow("Website", subtitle = UrlParts.displayHost(BuildConfig.WEBSITE_URL), icon = JapeIcons.External, onClick = { b.openInNewTab(BuildConfig.WEBSITE_URL) }) { Chevron() }
                }
            }
        }
    }
}

@Composable
fun LicencesScreen(b: BrowserController, onBack: () -> Unit) {
    ScreenScaffold("Open-source licences", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            LicenceBlock(
                b, "EasyList and EasyPrivacy",
                "Jape's ad and tracker blocklist is derived from EasyList and EasyPrivacy by The EasyList authors, used under the " +
                    "Creative Commons Attribution-ShareAlike 3.0 licence. The derived domain list bundled with Jape is shared under the same licence.",
                listOf("EasyList" to "https://easylist.to/", "Licence (CC BY-SA 3.0)" to "https://creativecommons.org/licenses/by-sa/3.0/"),
            )
            LicenceBlock(
                b, "Android Jetpack (AndroidX), Jetpack Compose, Material 3",
                "Copyright The Android Open Source Project. Licensed under the Apache License, Version 2.0.",
                listOf("Apache License 2.0" to "https://www.apache.org/licenses/LICENSE-2.0"),
            )
            LicenceBlock(
                b, "Kotlin and kotlinx.coroutines",
                "Copyright JetBrains s.r.o. and Kotlin Programming Language contributors. Licensed under the Apache License, Version 2.0.",
                listOf("Apache License 2.0" to "https://www.apache.org/licenses/LICENSE-2.0"),
            )
            LicenceBlock(
                b, "Android System WebView (Chromium)",
                "Web pages are shown by your phone's Android System WebView, which is based on the Chromium project and updated by Google Play. " +
                    "It isn't part of the Jape app; its licences are listed in WebView's own app information.",
                emptyList(),
            )
        }
    }
}

@Composable
private fun LicenceBlock(b: BrowserController, title: String, text: String, links: List<Pair<String, String>>) {
    val c = Jape.colors
    SectionLabel(title)
    Group {
        Text(text, Modifier.padding(16.dp), color = c.text, style = MaterialTheme.typography.bodySmall)
        links.forEach { (label, url) ->
            RowDivider(16.dp)
            SettingRow(label, subtitle = UrlParts.pretty(url), onClick = { b.openInNewTab(url) }) { Chevron() }
        }
    }
}

@Composable
fun PrivacyPolicyScreen(b: BrowserController, onBack: () -> Unit) {
    val c = Jape.colors
    ScreenScaffold("Privacy policy", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp)) {
            PRIVACY_POLICY.forEach { (heading, body) ->
                Text(heading, color = c.text, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp))
                Text(body, color = c.text.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
            }
            if (BuildConfig.WEBSITE_URL.isNotEmpty()) {
                Spacer(Modifier.height(16.dp))
                QuietButton("Read it on the web", { b.openInNewTab(BuildConfig.WEBSITE_URL + "/privacy.html") }, icon = JapeIcons.External)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

private val PRIVACY_POLICY = listOf(
    "The short version" to "Jape for Android doesn't collect, sell or share your personal data. There are no Jape accounts, no analytics, no ads and no tracking SDKs. Everything Jape stores stays on your phone.",
    "What stays on your phone" to "Your history, bookmarks, open tabs, settings, site permission choices, cookies and cached files are stored only on your device, in Jape's private app storage. Private tabs keep nothing after you close them. You can delete this data at any time in Settings → Clear browsing data, or by uninstalling Jape.",
    "What leaves your phone" to "Like any browser, Jape connects to the websites you open and sends your searches to the search engine you choose; those services' own privacy policies apply. Downloads are handled by Android's download manager.",
    "Safe Browsing" to "Android System WebView checks pages against Google Safe Browsing to warn you about dangerous sites. This is provided by WebView, not by Jape; Google's privacy policy applies to it.",
    "Ad & tracker blocking" to "The blocklist is built into the app and checked on your phone. Jape doesn't report what you browse or what it blocks to anyone.",
    "Permissions" to "Jape asks Android for camera, microphone and location access only when a site you're using asks for it and you allow it. Storage access is requested only on Android 9 and older, to save downloads.",
    "Children" to "Jape is a general-purpose web browser and isn't designed for children under 13.",
    "Changes" to "If this policy changes, the new version will ship with an app update and be published on Jape's website.",
)
