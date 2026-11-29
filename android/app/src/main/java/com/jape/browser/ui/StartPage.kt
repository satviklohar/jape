package com.jape.browser.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserTab
import com.jape.browser.browser.Interstitial
import com.jape.browser.core.UrlParts
import com.jape.browser.data.Bookmark
import com.jape.browser.data.HistoryEntry
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.NumberFormat

@Composable
fun StartPage(b: BrowserController) {
    val c = Jape.colors
    var favorites by remember { mutableStateOf<List<Bookmark>>(emptyList()) }
    var recent by remember { mutableStateOf<List<HistoryEntry>>(emptyList()) }
    LaunchedEffect(Unit) {
        val (f, r) = withContext(Dispatchers.IO) { b.app.bookmarks.list(limit = 8) to b.app.history.list(limit = 5) }
        favorites = f
        recent = r
    }
    Column(
        Modifier.fillMaxSize().background(c.chrome).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(56.dp))
        JapeMark(52.dp)
        Spacer(Modifier.height(14.dp))
        Text("Jape", color = c.text, fontSize = 26.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp)
        Spacer(Modifier.height(22.dp))
        Row(
            Modifier.widthIn(max = 560.dp).fillMaxWidth().height(48.dp).clip(RoundedCornerShape(12.dp)).background(c.surface)
                .border(1.dp, c.border, RoundedCornerShape(12.dp)).clickable { b.editing = true }.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            JIcon(JapeIcons.Search, null, tint = c.muted, size = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text("Search ${b.prefs.searchEngine.label} or type address", color = c.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        val blocked = b.prefs.totalBlocked
        if (b.prefs.adBlock && blocked > 0) {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                JIcon(JapeIcons.Shield, null, tint = c.muted, size = 15.dp)
                Spacer(Modifier.width(6.dp))
                Text("${NumberFormat.getIntegerInstance().format(blocked)} ads & trackers blocked", color = c.muted, fontSize = 12.sp)
            }
        }

        if (!b.activity.isDefaultBrowser && !b.prefs.defaultCardDismissed) {
            Spacer(Modifier.height(22.dp))
            Column(
                Modifier.widthIn(max = 560.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.surface)
                    .border(1.dp, c.border, RoundedCornerShape(12.dp)).padding(16.dp),
            ) {
                Text("Make Jape your default browser", color = c.text, style = MaterialTheme.typography.titleSmall)
                Spacer(Modifier.height(4.dp))
                Text("Links from other apps will open here, with ads and trackers blocked.", color = c.muted, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    InkButton("Set as default", { b.activity.requestDefaultBrowser() })
                    QuietButton("Not now", { b.updatePrefs { it.copy(defaultCardDismissed = true) } })
                }
            }
        }

        if (favorites.isNotEmpty()) {
            Spacer(Modifier.height(26.dp))
            Text("Bookmarks", Modifier.widthIn(max = 560.dp).fillMaxWidth(), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(10.dp))
            Column(Modifier.widthIn(max = 560.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                favorites.chunked(4).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { bm ->
                            Column(
                                Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable { b.current?.let { t -> b.load(t, bm.url) } }.padding(vertical = 8.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                SiteIcon(null, bm.title, bm.url, size = 40.dp)
                                Spacer(Modifier.height(6.dp))
                                Text(bm.title.ifBlank { UrlParts.displayHost(bm.url) }, color = c.text, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }

        if (recent.isNotEmpty()) {
            Spacer(Modifier.height(22.dp))
            Text("Recently visited", Modifier.widthIn(max = 560.dp).fillMaxWidth(), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(6.dp))
            Column(
                Modifier.widthIn(max = 560.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(12.dp)),
            ) {
                recent.forEachIndexed { i, h ->
                    if (i > 0) RowDivider(48.dp)
                    Row(
                        Modifier.fillMaxWidth().clickable { b.current?.let { t -> b.load(t, h.url) } }.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        SiteIcon(null, h.title, h.url, size = 22.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(h.title.ifBlank { UrlParts.pretty(h.url) }, color = c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(UrlParts.displayHost(h.url), color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(32.dp))
    }
}

@Composable
fun PrivateStartPage(b: BrowserController) {
    val c = Jape.colors
    Column(
        Modifier.fillMaxSize().background(c.privateTint(c.chrome, 0.06f)).verticalScroll(rememberScrollState()).padding(horizontal = 22.dp),
    ) {
        Spacer(Modifier.height(48.dp))
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).background(c.private.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            JIcon(JapeIcons.Private, null, tint = c.privateInk, size = 26.dp)
        }
        Spacer(Modifier.height(16.dp))
        Text("Private tab", color = c.text, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.4).sp)
        Spacer(Modifier.height(6.dp))
        Text(
            "Pages you open in private tabs aren't added to your history, and their cookies and site data are deleted when you close your last private tab.",
            color = c.muted, style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(18.dp))
        Row(
            Modifier.fillMaxWidth().height(48.dp).clip(RoundedCornerShape(12.dp)).background(c.surface)
                .border(1.5.dp, c.private.copy(alpha = 0.45f), RoundedCornerShape(12.dp)).clickable { b.editing = true }.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            JIcon(JapeIcons.Search, null, tint = c.muted, size = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text("Search privately or type address", color = c.muted, style = MaterialTheme.typography.bodyMedium)
        }
        Spacer(Modifier.height(18.dp))
        FactCard("Jape won't save", listOf("Pages you visit and your searches", "Cookies and site data", "Your open private tabs"))
        Spacer(Modifier.height(10.dp))
        FactCard("Still visible to", listOf("Websites you visit", "Your employer, school or network admin", "Your internet provider"))
        Spacer(Modifier.height(10.dp))
        val isolated = b.profiles.isolated
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                .background(if (isolated) c.surface else c.warning.copy(alpha = 0.10f))
                .border(1.dp, if (isolated) c.border else c.warning.copy(alpha = 0.4f), RoundedCornerShape(10.dp)).padding(14.dp),
        ) {
            JIcon(if (isolated) JapeIcons.Shield else JapeIcons.Warning, null, tint = if (isolated) c.privateInk else c.warning, size = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text(
                if (isolated) {
                    "Private tabs use their own isolated storage profile, separate from your normal tabs. Downloads are saved to your Downloads folder."
                } else {
                    "Your Android System WebView (${b.webViewVersion ?: "unknown version"}) doesn't support separate profiles, so private tabs can't have isolated storage. " +
                        "Instead, cookies and site storage are turned off while a private tab is in front — sites that need you to sign in won't work. " +
                        "Update Android System WebView from Google Play for full isolation."
                },
                color = c.text, style = MaterialTheme.typography.bodySmall,
            )
        }
        Spacer(Modifier.height(32.dp))
    }
}

@Composable
private fun FactCard(title: String, items: List<String>) {
    val c = Jape.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(10.dp)).padding(14.dp),
    ) {
        Text(title, color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp))
        items.forEach { Text("•  $it", color = c.text, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 1.dp)) }
    }
}

/** Jape's warning and error screens, shown over the page area. */
@Composable
fun InterstitialView(b: BrowserController, tab: BrowserTab, i: Interstitial) {
    val c = Jape.colors
    Column(
        Modifier.fillMaxSize().background(c.chrome).pointerInput(Unit) { detectTapGestures { } }
            .verticalScroll(rememberScrollState()).padding(horizontal = 24.dp),
    ) {
        Spacer(Modifier.height(56.dp))
        val (icon, tint) = when (i) {
            is Interstitial.CertificateError -> JapeIcons.Warning to c.danger
            is Interstitial.HttpsUnavailable -> JapeIcons.Lock to c.warning
            is Interstitial.Crashed -> JapeIcons.Warning to c.muted
            is Interstitial.LoadError -> JapeIcons.Globe to c.muted
        }
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).background(tint.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
            JIcon(icon, null, tint = tint, size = 24.dp)
        }
        Spacer(Modifier.height(18.dp))
        when (i) {
            is Interstitial.HttpsUnavailable -> {
                Title("Secure connection not available")
                Body("${i.host} doesn't support a secure (HTTPS) connection. HTTPS-Only mode stopped Jape from loading it over an insecure connection.")
                Body("On an insecure connection, people on the same network could see or change what you send and receive. Don't enter passwords, payment details or other sensitive information.")
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    InkButton("Go back", { b.goBack() })
                    QuietButton("Continue to HTTP site", { b.continueOverHttp(tab, i.httpUrl) }, textColor = c.warning)
                }
                Spacer(Modifier.height(10.dp))
                Text("Continuing allows ${i.host} over HTTP in this tab only.", color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
            is Interstitial.CertificateError -> {
                Title("This connection isn't private")
                Body("Jape stopped loading ${i.host} because its security certificate couldn't be verified. Someone could be trying to impersonate the site to steal your information.")
                Body(i.reason)
                Spacer(Modifier.height(20.dp))
                InkButton("Go back to safety", { b.goBack() })
                Spacer(Modifier.height(10.dp))
                Text("For your protection, Jape doesn't let you continue to sites with invalid certificates.", color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
            is Interstitial.LoadError -> {
                Title(i.title)
                Body(i.detail)
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (i.url.isNotEmpty()) InkButton("Try again", { b.load(tab, i.url) })
                    if (tab.webView?.canGoBack() == true) QuietButton("Go back", { b.goBack() })
                }
            }
            is Interstitial.Crashed -> {
                Title("This page stopped working")
                Body("The page used too much memory or crashed. Your other tabs aren't affected.")
                Spacer(Modifier.height(20.dp))
                InkButton("Reload", { b.load(tab, i.url) }, enabled = i.url.isNotEmpty())
            }
        }
        Spacer(Modifier.height(32.dp))
        Text(UrlParts.pretty(tab.upgradedFrom ?: tab.url), color = c.muted.copy(alpha = 0.8f), fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Start)
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun Title(text: String) {
    Text(text, color = Jape.colors.text, fontSize = 21.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp)
    Spacer(Modifier.height(10.dp))
}

@Composable
private fun Body(text: String) {
    Text(text, color = Jape.colors.text.copy(alpha = 0.85f), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 8.dp))
}
