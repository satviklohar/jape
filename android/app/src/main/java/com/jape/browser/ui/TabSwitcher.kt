package com.jape.browser.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.BrowserDialog
import com.jape.browser.browser.BrowserTab
import com.jape.browser.core.TabInfo
import com.jape.browser.core.TabLogic
import com.jape.browser.core.UrlParts
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.sign

/** Colours for tab groups, picked by name (see [TabLogic.colorIndex]). */
private val GroupColors = listOf(
    Color(0xFF2563EB), Color(0xFF16A34A), Color(0xFFDB2777), Color(0xFFEA580C),
    Color(0xFF7C3AED), Color(0xFF0891B2), Color(0xFFCA8A04), Color(0xFFDC2626),
)

fun groupColor(name: String): Color = GroupColors[TabLogic.colorIndex(name, GroupColors.size)]

private fun info(t: BrowserTab) = TabInfo(t.id, t.title, if (t.onStartPage) "" else t.url, t.group)

@Composable
fun TabSwitcher(b: BrowserController) {
    val c = Jape.colors
    val private = b.switcherPrivate
    val group = if (private) "" else b.switcherGroup
    var query by remember { mutableStateOf("") }
    val ofKind = b.tabs.filter { it.isPrivate == private }
    val inGroup = if (group.isEmpty()) ofKind else ofKind.filter { it.group == group }
    val list = TabLogic.search(inGroup, query, ::info)
    val normalCount = b.tabs.count { !it.isPrivate }
    val privateCount = b.tabs.size - normalCount
    val groups = if (private) emptyList() else b.groupNames()
    val listView = b.prefs.tabsListView
    val close: (BrowserTab) -> Unit = { b.closeTab(it, undoable = true) }
    val open: (BrowserTab) -> Unit = { b.select(it); b.showSwitcher = false }

    Column(
        Modifier
            .fillMaxSize()
            .background(if (private) c.privateTint(c.chrome, 0.07f) else c.chrome)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.clip(RoundedCornerShape(10.dp)).background(c.surface2).padding(3.dp)) {
                Segment("Tabs", normalCount, selected = !private, accent = c.text) { b.switcherPrivate = false; query = "" }
                Segment("Private", privateCount, selected = private, accent = c.privateInk, icon = true) { b.switcherPrivate = true; query = "" }
            }
            Spacer(Modifier.weight(1f))
            IconBtn(
                if (listView) JapeIcons.Grid else JapeIcons.ListView,
                if (listView) "Show tabs as a grid" else "Show tabs as a list",
                { b.updatePrefs { it.copy(tabsListView = !it.tabsListView) } },
            )
            if (ofKind.isNotEmpty()) TextAction("Close all", { b.dialog = BrowserDialog.ConfirmCloseAll(private) }, color = c.danger)
        }

        if (ofKind.size > 1) FilterField(query, { query = it }, if (private) "Search private tabs" else "Search tabs")

        if (!private && normalCount > 0) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GroupChip("All", normalCount, null, selected = group.isEmpty(), onClick = { b.switcherGroup = "" })
                for (g in groups) {
                    GroupChip(
                        g, ofKind.count { it.group == g }, groupColor(g), selected = g == group,
                        onClick = { b.switcherGroup = g },
                        onLongClick = { b.dialog = BrowserDialog.EditGroup(g) },
                    )
                }
                GroupChip("New group", null, null, selected = false, add = true, onClick = { b.dialog = BrowserDialog.NewGroup })
            }
        }

        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                list.isEmpty() && query.isNotBlank() -> EmptyState(JapeIcons.Search, "No matching tabs", "No open tab has “${query.trim()}” in its title or address.")
                list.isEmpty() && private -> EmptyState(
                    JapeIcons.Private, "No private tabs",
                    "Private tabs don't save history, and their cookies and site data are deleted when you close the last one.",
                )
                list.isEmpty() -> EmptyState(JapeIcons.Tabs, "No open tabs", "Open a new tab to start browsing.")
                listView -> LazyColumn(
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(list, key = { it.id }) { t ->
                        SwipeToClose(t.id, { close(t) }) {
                            TabRow(t, selected = t.id == b.currentId, showGroup = group.isEmpty(), onOpen = { open(t) }, onClose = { close(t) },
                                onLongClick = { if (!t.isPrivate) b.dialog = BrowserDialog.MoveToGroup(t) })
                        }
                    }
                }
                else -> LazyVerticalGrid(
                    columns = GridCells.Adaptive(150.dp),
                    contentPadding = PaddingValues(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(list, key = { it.id }) { t ->
                        SwipeToClose(t.id, { close(t) }) {
                            TabCard(t, selected = t.id == b.currentId, onOpen = { open(t) }, onClose = { close(t) },
                                onLongClick = { if (!t.isPrivate) b.dialog = BrowserDialog.MoveToGroup(t) })
                        }
                    }
                }
            }
        }

        Row(
            Modifier.fillMaxWidth().background(c.surface).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            InkButton(
                when {
                    private -> "New private tab"
                    group.isNotEmpty() -> "New tab in $group"
                    else -> "New tab"
                },
                { b.showSwitcher = false; b.newTab(private = private, group = group) },
                Modifier.weight(1f),
                icon = JapeIcons.Plus,
                color = if (private) c.private else null,
            )
            QuietButton("Done", {
                // "Done" returns to the current tab, or to one in this section if the current is elsewhere.
                val cur = b.current
                if (cur == null || cur.isPrivate != private || (group.isNotEmpty() && cur.group != group)) inGroup.lastOrNull()?.let { b.select(it) }
                b.showSwitcher = false
            }, enabled = inGroup.isNotEmpty() || b.current != null)
        }
    }
}

/** Swipe a tab sideways to close it. */
@Composable
private fun SwipeToClose(key: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    val offset = remember(key) { Animatable(0f) }
    var width by remember { mutableIntStateOf(1) }
    val flingSpeed = with(LocalDensity.current) { 900.dp.toPx() } // per second
    Box(
        Modifier
            .onSizeChanged { width = it.width.coerceAtLeast(1) }
            .graphicsLayer {
                translationX = offset.value
                alpha = 1f - (abs(offset.value) / width).coerceIn(0f, 1f) * 0.85f
            }
            .pointerInput(key) {
                val velocity = VelocityTracker()
                detectHorizontalDragGestures(
                    onDragStart = { velocity.resetTracking() },
                    onDragEnd = {
                        val v = velocity.calculateVelocity().x
                        // Far enough, or a quick flick in the direction it's already moving.
                        val flung = abs(v) > flingSpeed && sign(v) == sign(offset.value) && abs(offset.value) > width * 0.08f
                        scope.launch {
                            if (abs(offset.value) > width * 0.35f || flung) {
                                offset.animateTo(sign(offset.value) * width * 1.2f, tween(160))
                                onClose()
                            } else {
                                offset.animateTo(0f, spring())
                            }
                        }
                    },
                    onDragCancel = { scope.launch { offset.animateTo(0f, spring()) } },
                ) { change, dx ->
                    change.consume()
                    velocity.addPosition(change.uptimeMillis, change.position)
                    scope.launch { offset.snapTo(offset.value + dx) }
                }
            },
    ) { content() }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GroupChip(label: String, count: Int?, color: Color?, selected: Boolean, add: Boolean = false, onClick: () -> Unit, onLongClick: (() -> Unit)? = null) {
    val c = Jape.colors
    Row(
        Modifier
            .height(36.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(if (selected) c.ink else c.surface)
            .border(1.dp, if (selected) c.ink else c.border, RoundedCornerShape(18.dp))
            .combinedClickable(role = Role.Tab, onClick = onClick, onLongClick = onLongClick, onLongClickLabel = if (onLongClick != null) "Edit group" else null)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (add) {
            JIcon(JapeIcons.Plus, null, tint = c.text, size = 15.dp)
            Spacer(Modifier.width(6.dp))
        } else if (color != null) {
            Box(Modifier.size(9.dp).clip(CircleShape).background(color))
            Spacer(Modifier.width(7.dp))
        }
        Text(label, color = if (selected) c.onInk else c.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        if (count != null) {
            Spacer(Modifier.width(6.dp))
            Text(count.toString(), color = if (selected) c.onInk.copy(alpha = 0.7f) else c.muted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun Segment(label: String, count: Int, selected: Boolean, accent: Color, icon: Boolean = false, onClick: () -> Unit) {
    val c = Jape.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) c.surface else Color.Transparent)
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon) {
            JIcon(JapeIcons.Private, null, tint = if (selected) accent else c.muted, size = 16.dp)
            Spacer(Modifier.width(6.dp))
        }
        Text(label, color = if (selected) accent else c.muted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.width(6.dp))
        Text(count.toString(), color = c.muted, fontSize = 12.sp)
    }
}

private fun titleOf(t: BrowserTab) = when {
    t.onStartPage -> if (t.isPrivate) "Private tab" else "New tab"
    else -> t.title.ifBlank { UrlParts.displayHost(t.url).ifEmpty { t.url } }
}

private fun Modifier.tabActions(t: BrowserTab, title: String, onClose: () -> Unit, onLongClick: () -> Unit) = semantics {
    contentDescription = "Tab: $title"
    customActions = listOfNotNull(
        CustomAccessibilityAction("Close tab") { onClose(); true },
        if (!t.isPrivate) CustomAccessibilityAction("Move to group") { onLongClick(); true } else null,
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TabCard(t: BrowserTab, selected: Boolean, onOpen: () -> Unit, onClose: () -> Unit, onLongClick: () -> Unit) {
    val c = Jape.colors
    val ring = when {
        selected && t.isPrivate -> c.private
        selected -> c.accent
        else -> c.border
    }
    val title = titleOf(t)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(c.surface)
            .border(if (selected) 2.dp else 1.dp, ring, RoundedCornerShape(14.dp))
            .combinedClickable(onClick = onOpen, onLongClick = onLongClick)
            .tabActions(t, title, onClose, onLongClick),
    ) {
        if (t.group.isNotEmpty()) Box(Modifier.fillMaxWidth().height(4.dp).background(groupColor(t.group)))
        Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            if (t.onStartPage) {
                JIcon(if (t.isPrivate) JapeIcons.Private else JapeIcons.Home, null, tint = if (t.isPrivate) c.privateInk else c.muted, size = 16.dp)
            } else {
                SiteIcon(t.favicon, t.title, t.url, size = 16.dp)
            }
            Spacer(Modifier.width(8.dp))
            Text(title, Modifier.weight(1f), color = c.text, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(9.dp)).clickable(onClick = onClose), contentAlignment = Alignment.Center) {
                JIcon(JapeIcons.Close, "Close tab", tint = c.muted, size = 16.dp)
            }
        }
        Box(
            Modifier.fillMaxWidth().aspectRatio(0.82f).padding(start = 4.dp, end = 4.dp, bottom = 4.dp).clip(RoundedCornerShape(10.dp))
                .background(if (t.isPrivate) c.privateTint(c.surface2, 0.12f) else c.surface2),
            contentAlignment = Alignment.Center,
        ) {
            val thumb = t.thumbnail
            when {
                thumb != null && !t.onStartPage -> Image(thumb, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
                t.onStartPage && !t.isPrivate -> JapeMark(36.dp)
                t.onStartPage -> JIcon(JapeIcons.Private, null, tint = c.privateInk, size = 30.dp)
                else -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    SiteIcon(t.favicon, t.title, t.url, size = 36.dp)
                    Spacer(Modifier.height(8.dp))
                    Text(UrlParts.displayHost(t.url), color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TabRow(t: BrowserTab, selected: Boolean, showGroup: Boolean, onOpen: () -> Unit, onClose: () -> Unit, onLongClick: () -> Unit) {
    val c = Jape.colors
    val title = titleOf(t)
    val ring = when {
        selected && t.isPrivate -> c.private
        selected -> c.accent
        else -> c.border
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(64.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface)
            .border(if (selected) 2.dp else 1.dp, ring, RoundedCornerShape(12.dp))
            .combinedClickable(onClick = onOpen, onLongClick = onLongClick)
            .tabActions(t, title, onClose, onLongClick)
            .padding(start = 14.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (t.onStartPage) {
            JIcon(if (t.isPrivate) JapeIcons.Private else JapeIcons.Home, null, tint = if (t.isPrivate) c.privateInk else c.muted, size = 20.dp)
        } else {
            SiteIcon(t.favicon, t.title, t.url, size = 20.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (showGroup && t.group.isNotEmpty()) {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(groupColor(t.group)))
                    Spacer(Modifier.width(5.dp))
                    Text(t.group, color = c.muted, fontSize = 12.sp, maxLines = 1)
                    Text(" · ", color = c.muted, fontSize = 12.sp)
                }
                Text(if (t.onStartPage) "Start page" else UrlParts.displayHost(t.url), color = c.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onClose), contentAlignment = Alignment.Center) {
            JIcon(JapeIcons.Close, "Close tab", tint = c.muted, size = 18.dp)
        }
    }
}
