package com.jape.browser.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import kotlinx.coroutines.launch
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserDialog
import com.jape.browser.browser.BrowserTab
import com.jape.browser.core.Shortcuts
import com.jape.browser.core.Suggestion
import com.jape.browser.core.Suggestions
import com.jape.browser.core.UrlParts
import com.jape.browser.ui.screens.ScreenHost
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BrowserApp(b: BrowserController) {
    val c = Jape.colors
    val tab = b.current
    val private = tab?.isPrivate == true

    val secure = b.prefs.securePrivateScreens && (private || (b.showSwitcher && b.switcherPrivate))
    LaunchedEffect(secure) { b.activity.setSecure(secure) }
    BackHandler(enabled = b.backEnabled) { b.handleBack() }

    var editValue by remember { mutableStateOf(TextFieldValue("")) }
    LaunchedEffect(b.editing) {
        if (b.editing) {
            val t = b.current
            val text = if (t == null || t.onStartPage) "" else t.url
            editValue = TextFieldValue(text, selection = TextRange(0, text.length))
        }
    }
    val imeVisible = WindowInsets.isImeVisible

    Box(Modifier.fillMaxSize().background(c.chrome)) {
        Column(Modifier.fillMaxSize().imePadding()) {
            Box(
                Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars)
                    .background(if (private) c.privateTint(c.surface, 0.09f) else c.surface),
            )
            Box(Modifier.weight(1f).fillMaxWidth()) {
                PageArea(b, tab)
                if (b.editing) SuggestionsPanel(b, editValue.text) { editValue = TextFieldValue(it, TextRange(it.length)) }
            }
            when {
                b.find != null -> FindBar(b)
                imeVisible && !b.editing -> Unit // typing into the page: give it the room
                else -> BottomBar(b, tab, editValue) { editValue = it }
            }
        }

        AnimatedVisibility(b.showSwitcher, enter = fadeIn() + scaleIn(initialScale = 0.96f), exit = fadeOut() + scaleOut(targetScale = 0.96f)) {
            TabSwitcher(b)
        }

        val screen = b.screens.lastOrNull()
        AnimatedVisibility(
            screen != null,
            enter = slideInHorizontally { it / 3 } + fadeIn(),
            exit = slideOutHorizontally { it / 3 } + fadeOut(),
        ) {
            val last = remember { mutableStateOf(screen) }
            if (screen != null) last.value = screen
            last.value?.let { ScreenHost(b, it) }
        }

        if (!b.prefs.setupDone) WelcomeSetup(b)

        Dialogs(b)

        // Above the tab switcher too, so "Tab closed · Undo" shows there.
        SnackbarHost(
            b.snackbar,
            Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 64.dp),
        ) { data ->
            Snackbar(data, shape = RoundedCornerShape(10.dp), containerColor = c.text, contentColor = c.surface, actionColor = c.surface)
        }

        b.fullscreenView?.let { view ->
            key(view) {
            AndroidView(
                factory = { ctx ->
                    FrameLayout(ctx).apply {
                        setBackgroundColor(android.graphics.Color.BLACK)
                        (view.parent as? ViewGroup)?.removeView(view)
                        addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
            }
        }
    }
}

@Composable
private fun PageArea(b: BrowserController, tab: BrowserTab?) {
    val c = Jape.colors
    when {
        tab == null -> Box(Modifier.fillMaxSize().background(c.chrome))
        tab.onStartPage -> if (tab.isPrivate) PrivateStartPage(b) else StartPage(b)
        else -> {
            key(tab.id) {
                val webView = tab.webView
                AndroidView(
                    factory = { ctx -> FrameLayout(ctx) },
                    modifier = Modifier.fillMaxSize().background(c.surface),
                    update = { frame ->
                        if (webView == null) {
                            frame.removeAllViews()
                        } else if (webView.parent !== frame) {
                            (webView.parent as? ViewGroup)?.removeView(webView)
                            frame.removeAllViews()
                            frame.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                        }
                    },
                )
            }
            tab.interstitial?.let { InterstitialView(b, tab, it) }
        }
    }
}

// ------------------------------------------------------------------------------------------- bottom bar

@Composable
private fun BottomBar(b: BrowserController, tab: BrowserTab?, editValue: TextFieldValue, onEdit: (TextFieldValue) -> Unit) {
    val c = Jape.colors
    val private = tab?.isPrivate == true
    val barBg = if (private) c.privateTint(c.surface, 0.09f) else c.surface
    Column(Modifier.fillMaxWidth().background(barBg).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().height(2.dp)) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(if (private) c.privateTint(c.border, 0.25f) else c.border))
            if (tab != null && tab.loading && !b.editing && !tab.onStartPage) {
                LinearProgressIndicator(
                    progress = { (tab.progress.coerceIn(5, 100)) / 100f },
                    modifier = Modifier.fillMaxWidth().height(2.dp),
                    color = if (private) c.private else c.accent,
                    trackColor = Color.Transparent,
                    drawStopIndicator = {},
                    gapSize = 0.dp,
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().height(58.dp).padding(start = 10.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (b.editing) {
                EditField(b, editValue, onEdit, Modifier.weight(1f))
                TextAction("Cancel", { b.editing = false })
            } else {
                AddressPill(b, tab, Modifier.weight(1f))
                Spacer(Modifier.width(4.dp))
                TabsButton(b)
                IconBtn(JapeIcons.More, "Menu", { b.dialog = BrowserDialog.Menu })
            }
        }
    }
}

@Composable
private fun AddressPill(b: BrowserController, tab: BrowserTab?, modifier: Modifier) {
    val c = Jape.colors
    val private = tab?.isPrivate == true
    val pillBg = if (private) c.privateTint(c.surface2, 0.12f) else c.surface2
    val onStart = tab == null || tab.onStartPage
    val (icon, tint, label) = when {
        onStart -> Triple(JapeIcons.Search, c.muted, "Site info")
        tab!!.interstitial is com.jape.browser.browser.Interstitial.CertificateError -> Triple(JapeIcons.Warning, c.danger, "Not secure")
        tab.isSecure -> Triple(JapeIcons.Lock, c.muted, "Connection is secure")
        tab.isWeb -> Triple(JapeIcons.Warning, c.warning, "Not secure")
        else -> Triple(JapeIcons.Globe, c.muted, "Site info")
    }
    // Swipe the address bar sideways to go to the next or previous tab.
    val scope = rememberCoroutineScope()
    val drag = remember { Animatable(0f) }
    val threshold = with(LocalDensity.current) { 56.dp.toPx() }
    Row(
        modifier
            .height(42.dp)
            .graphicsLayer { translationX = drag.value }
            .clip(RoundedCornerShape(12.dp))
            .background(pillBg)
            .pointerInput(Unit) {
                detectHorizontalDragGestures(
                    onDragEnd = {
                        val dx = drag.value
                        scope.launch {
                            val switched = when {
                                dx < -threshold -> b.switchRelative(+1)
                                dx > threshold -> b.switchRelative(-1)
                                else -> false
                            }
                            if (switched) drag.snapTo(-dx * 0.4f)
                            drag.animateTo(0f, spring(dampingRatio = 0.7f))
                        }
                    },
                    onDragCancel = { scope.launch { drag.animateTo(0f) } },
                ) { change, dx ->
                    change.consume()
                    scope.launch { drag.snapTo((drag.value + dx * 0.6f).coerceIn(-threshold * 1.6f, threshold * 1.6f)) }
                }
            }
            .clickable { b.editing = true }
            .semantics {
                contentDescription = "Address bar"
                customActions = listOf(
                    CustomAccessibilityAction("Next tab") { b.switchRelative(+1) },
                    CustomAccessibilityAction("Previous tab") { b.switchRelative(-1) },
                )
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).clickable {
                if (onStart) b.editing = true else b.dialog = BrowserDialog.SiteInfo
            },
            contentAlignment = Alignment.Center,
        ) {
            JIcon(icon, label, tint = tint, size = 17.dp)
        }
        val text = when {
            onStart -> if (private) "Search privately or type address" else "Search or type address"
            else -> UrlParts.displayHost(tab!!.url).ifEmpty { tab.url }
        }
        Text(
            text,
            Modifier.weight(1f),
            color = if (onStart) c.muted else c.text,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (!onStart && tab.adBlockActive && tab.blockedCount > 0) {
            Row(
                Modifier.padding(end = 2.dp).clip(RoundedCornerShape(8.dp)).clickable { b.dialog = BrowserDialog.SiteInfo }.padding(horizontal = 6.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                JIcon(JapeIcons.Shield, "Ads and trackers blocked", tint = c.muted, size = 15.dp)
                Spacer(Modifier.width(3.dp))
                Text(tab.blockedCount.toString(), color = c.muted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            }
        }
        if (!onStart) {
            Box(
                Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).clickable { b.reloadOrStop() },
                contentAlignment = Alignment.Center,
            ) {
                JIcon(if (tab.loading) JapeIcons.Close else JapeIcons.Reload, if (tab.loading) "Stop" else "Reload", size = 18.dp)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TabsButton(b: BrowserController) {
    val c = Jape.colors
    val tab = b.current
    val private = tab?.isPrivate == true
    val count = b.tabs.count { it.isPrivate == private }
    val color = if (private) c.private else c.text
    Box(
        Modifier
            .size(44.dp)
            .clip(RoundedCornerShape(10.dp))
            .combinedClickable(
                onClick = { b.openSwitcher() },
                onLongClick = { b.newTab(private = private) },
                onClickLabel = "Show tabs",
                onLongClickLabel = "New tab",
            )
            .semantics { contentDescription = "$count tabs" },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(24.dp).border(1.8.dp, color, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (count > 99) "99+" else count.toString(), color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

@Composable
private fun EditField(b: BrowserController, value: TextFieldValue, onEdit: (TextFieldValue) -> Unit, modifier: Modifier) {
    val c = Jape.colors
    val private = b.current?.isPrivate == true
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    Row(
        modifier
            .height(42.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface)
            .border(1.5.dp, if (private) c.private else c.accent, RoundedCornerShape(12.dp))
            .padding(start = 12.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f)) {
            if (value.text.isEmpty()) {
                Text(if (private) "Search privately or type address" else "Search or type address", color = c.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
            }
            BasicTextField(
                value = value,
                onValueChange = onEdit,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.text),
                cursorBrush = SolidColor(if (private) c.private else c.accent),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go, autoCorrectEnabled = false),
                keyboardActions = KeyboardActions(onGo = { if (value.text.isNotBlank()) b.submit(value.text) }),
                modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "Search or type address" },
            )
        }
        if (value.text.isNotEmpty()) {
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).clickable { onEdit(TextFieldValue("")) }, contentAlignment = Alignment.Center) {
                JIcon(JapeIcons.Close, "Clear", tint = c.muted, size = 16.dp)
            }
        }
    }
}

// ------------------------------------------------------------------------------------------- suggestions

@Composable
private fun SuggestionsPanel(b: BrowserController, text: String, onFill: (String) -> Unit) {
    val c = Jape.colors
    val prefs = b.prefs
    val primary = remember(text, prefs.searchEngine, prefs.customShortcuts) { Suggestions.primary(text, prefs.searchEngine, prefs.customShortcuts) }
    var saved by remember { mutableStateOf<List<Suggestion>>(emptyList()) }
    LaunchedEffect(text) {
        if (text.isBlank()) {
            saved = emptyList()
            return@LaunchedEffect
        }
        delay(80)
        saved = withContext(Dispatchers.IO) {
            Suggestions.merge(
                b.app.bookmarks.list(text, limit = 3).map { it.url to it.title },
                b.app.history.suggest(text, limit = 6).map { it.url to it.title },
                limit = 6,
            )
        }
    }
    Column(Modifier.fillMaxSize().background(c.surface).pointerInput(Unit) { detectTapGestures { b.editing = false } }) {
        if (text.isBlank()) {
            ShortcutHints(b, onFill)
            return@Column
        }
        LazyColumn(Modifier.fillMaxSize(), reverseLayout = true) {
            items(primary + saved, key = { it.kind.name + it.url }) { s ->
                SuggestionRow(s, onClick = { b.editing = false; b.current?.let { t -> b.load(t, s.url) } ?: b.newTab(s.url) }, onFill = onFill)
            }
        }
    }
}

@Composable
private fun SuggestionRow(s: Suggestion, onClick: () -> Unit, onFill: (String) -> Unit) {
    val c = Jape.colors
    val icon = when (s.kind) {
        Suggestion.Kind.SHORTCUT -> JapeIcons.Bolt
        Suggestion.Kind.GO -> JapeIcons.Globe
        Suggestion.Kind.SEARCH -> JapeIcons.Search
        Suggestion.Kind.BOOKMARK -> JapeIcons.Bookmark
        Suggestion.Kind.HISTORY -> JapeIcons.Clock
    }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 18.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        JIcon(icon, null, tint = c.muted, size = 18.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(s.title, color = c.text, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(s.subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (s.kind == Suggestion.Kind.BOOKMARK || s.kind == Suggestion.Kind.HISTORY || s.kind == Suggestion.Kind.GO) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).clickable { onFill(s.url) }, contentAlignment = Alignment.Center) {
                JIcon(JapeIcons.ArrowFill, "Edit this address", tint = c.muted, size = 16.dp)
            }
        }
    }
}

@Composable
private fun ColumnScope.ShortcutHints(b: BrowserController, onFill: (String) -> Unit) {
    val c = Jape.colors
    val all = b.prefs.customShortcuts + Shortcuts.BUILTIN.filter { bi -> b.prefs.customShortcuts.none { it.key == bi.key } }
    Spacer(Modifier.weight(1f))
    Text(
        "Search shortcuts — type a keyword, a space and your search",
        Modifier.padding(start = 18.dp, end = 18.dp, bottom = 8.dp),
        color = c.muted,
        style = MaterialTheme.typography.bodySmall,
    )
    LazyRow(Modifier.fillMaxWidth().padding(bottom = 12.dp), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp)) {
        items(all, key = { it.key }) { s ->
            Row(
                Modifier.padding(end = 8.dp).clip(RoundedCornerShape(9.dp)).background(c.surface2).clickable { onFill("${s.key} ") }
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(s.key, color = c.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.width(6.dp))
                Text(s.name, color = c.muted, fontSize = 13.sp)
            }
        }
    }
}

// ------------------------------------------------------------------------------------------- find in page

@Composable
private fun FindBar(b: BrowserController) {
    val c = Jape.colors
    val state = b.find ?: return
    val focus = remember { FocusRequester() }
    var text by remember { mutableStateOf(TextFieldValue(state.query)) }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Column(Modifier.fillMaxWidth().background(c.surface).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
        Row(Modifier.fillMaxWidth().height(58.dp).padding(start = 10.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).height(42.dp).clip(RoundedCornerShape(12.dp)).background(c.surface2).padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f)) {
                    if (text.text.isEmpty()) Text("Find in page", color = c.muted, style = MaterialTheme.typography.bodyMedium)
                    BasicTextField(
                        value = text,
                        onValueChange = {
                            text = it
                            b.findQuery(it.text)
                        },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.text),
                        cursorBrush = SolidColor(c.accent),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { b.findNext(true) }),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                    )
                }
                if (state.query.isNotEmpty()) {
                    Text(
                        if (state.total == 0 && state.done) "No matches" else "${state.active}/${state.total}",
                        color = c.muted, fontSize = 12.sp,
                    )
                }
            }
            IconBtn(JapeIcons.ChevronUp, "Previous match", { b.findNext(false) }, enabled = state.total > 0)
            IconBtn(JapeIcons.ChevronDown, "Next match", { b.findNext(true) }, enabled = state.total > 0)
            IconBtn(JapeIcons.Close, "Close find in page", { b.closeFind() })
        }
    }
}
