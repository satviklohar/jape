package com.jape.browser.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.browser.BrowserController
import com.jape.browser.core.SearchEngine
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons

/**
 * First-launch setup: what Jape does, the search engine, making Jape the default browser and
 * signing in to a Google account. Every step can be skipped; it never shows again once finished.
 */
@Composable
fun WelcomeSetup(b: BrowserController) {
    val c = Jape.colors
    var step by rememberSaveable { mutableIntStateOf(0) }
    val last = 3
    BackHandler(enabled = step > 0) { step-- }
    Column(
        Modifier.fillMaxSize().background(c.chrome).statusBarsPadding().navigationBarsPadding(),
    ) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(start = 8.dp)) {
                for (i in 0..last) {
                    Box(Modifier.size(width = if (i == step) 22.dp else 8.dp, height = 8.dp).clip(CircleShape).background(if (i <= step) c.accent else c.border))
                }
            }
            Spacer(Modifier.weight(1f))
            if (step < last) TextAction("Skip", { b.finishSetup() }, color = c.muted)
        }
        AnimatedContent(
            step,
            transitionSpec = {
                val dir = if (targetState > initialState) 1 else -1
                (slideInHorizontally { it / 4 * dir } + fadeIn()) togetherWith (slideOutHorizontally { -it / 4 * dir } + fadeOut())
            },
            modifier = Modifier.weight(1f).fillMaxWidth(),
            label = "welcome",
        ) { s ->
            when (s) {
                0 -> Page(
                    primary = "Get started" to { step = 1 },
                ) {
                    JapeMark(88.dp)
                    Spacer(Modifier.height(24.dp))
                    Heading("Welcome to Jape")
                    Spacer(Modifier.height(10.dp))
                    Body("A fast, private browser. Here's what's switched on for you:")
                    Spacer(Modifier.height(24.dp))
                    Feature(JapeIcons.Shield, "Ads and trackers blocked", "Pages load faster and follow you less.")
                    Feature(JapeIcons.Lock, "HTTPS-Only", "A clear warning before an insecure page.")
                    Feature(JapeIcons.Tabs, "Tabs your way", "Swipe the address bar to switch tabs, group them, and swipe to close.")
                }
                1 -> Page(
                    primary = "Next" to { step = 2 },
                    secondary = "Back" to { step = 0 },
                ) {
                    Heading("Choose a search engine")
                    Spacer(Modifier.height(8.dp))
                    Body("Used when you type words into the address bar. You can change it later in Settings.")
                    Spacer(Modifier.height(18.dp))
                    Column(
                        Modifier.widthIn(max = 480.dp).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.surface)
                            .border(1.dp, c.border, RoundedCornerShape(14.dp)),
                    ) {
                        SearchEngine.entries.forEachIndexed { i, e ->
                            if (i > 0) RowDivider()
                            val selected = b.prefs.searchEngine == e
                            Row(
                                Modifier.fillMaxWidth().height(52.dp).clickable(role = Role.RadioButton) { b.updatePrefs { it.copy(searchEngine = e) } }.padding(horizontal = 16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(e.label, Modifier.weight(1f), color = c.text, style = MaterialTheme.typography.bodyLarge)
                                Box(
                                    Modifier.size(22.dp).clip(CircleShape).border(2.dp, if (selected) c.accent else c.border, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) { if (selected) Box(Modifier.size(11.dp).clip(CircleShape).background(c.accent)) }
                            }
                        }
                    }
                }
                2 -> Page(
                    primary = (if (b.activity.isDefaultBrowser) "Next" else "Set as default") to {
                        if (b.activity.isDefaultBrowser) step = 3 else { b.activity.requestDefaultBrowser(); step = 3 }
                    },
                    secondary = (if (b.activity.isDefaultBrowser) "Back" else "Not now") to { if (b.activity.isDefaultBrowser) step = 1 else step = 3 },
                ) {
                    IconTile(JapeIcons.Browser)
                    Spacer(Modifier.height(20.dp))
                    Heading(if (b.activity.isDefaultBrowser) "Jape is your default browser" else "Make Jape your default browser")
                    Spacer(Modifier.height(8.dp))
                    Body("Links you tap in other apps, like messages and email, will open in Jape with ads and trackers blocked.")
                }
                else -> Page(
                    primary = "Sign in to Google" to {
                        b.finishSetup()
                        b.signInToGoogle()
                    },
                    secondary = "Maybe later" to { b.finishSetup() },
                ) {
                    IconTile(JapeIcons.User)
                    Spacer(Modifier.height(20.dp))
                    Heading("Link your Google account")
                    Spacer(Modifier.height(8.dp))
                    Body("Sign in once and you're signed in to Gmail, YouTube, Drive and other Google sites in Jape.")
                    Spacer(Modifier.height(14.dp))
                    Body("You sign in on Google's own page. Jape never sees your password, and your account stays on this phone. You can sign in later from Settings.", small = true)
                }
            }
        }
    }
}

@Composable
private fun Page(
    primary: Pair<String, () -> Unit>,
    secondary: Pair<String, () -> Unit>? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            content = content,
        )
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            InkButton(primary.first, primary.second, Modifier.widthIn(max = 480.dp).fillMaxWidth())
            if (secondary != null) QuietButton(secondary.first, secondary.second, Modifier.widthIn(max = 480.dp).fillMaxWidth())
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(
        text, color = Jape.colors.text, fontSize = 26.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp,
        textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun Body(text: String, small: Boolean = false) {
    Text(
        text, color = Jape.colors.muted, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 420.dp),
        style = if (small) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyLarge,
    )
}

@Composable
private fun IconTile(icon: androidx.compose.ui.graphics.vector.ImageVector) {
    val c = Jape.colors
    Box(Modifier.size(72.dp).clip(RoundedCornerShape(20.dp)).background(c.surface).border(1.dp, c.border, RoundedCornerShape(20.dp)), contentAlignment = Alignment.Center) {
        JIcon(icon, null, tint = c.accent, size = 34.dp)
    }
}

@Composable
private fun Feature(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, text: String) {
    val c = Jape.colors
    Row(Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
            JIcon(icon, null, tint = c.accent, size = 20.dp)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall)
            Text(text, color = c.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}
