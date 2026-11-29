package com.jape.browser.core

/** What the tab switcher and the address-bar swipe need to know about a tab. */
data class TabInfo(val id: String, val title: String, val url: String, val group: String = "")

/** Tab ordering, search and groups: plain functions so they can be unit-tested. */
object TabLogic {
    const val MAX_GROUP_NAME = 24

    /** The tab [delta] places from [currentId] in [ids] (no wrapping), or null at either end. */
    fun neighbor(ids: List<String>, currentId: String?, delta: Int): String? {
        val i = ids.indexOf(currentId)
        if (i < 0) return null
        return ids.getOrNull(i + delta)
    }

    /** Tabs whose title or address contains every word of [query] (case-insensitive). */
    fun <T> search(tabs: List<T>, query: String, info: (T) -> TabInfo): List<T> {
        val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return tabs
        return tabs.filter { t ->
            val i = info(t)
            val hay = (i.title + " " + i.url).lowercase()
            words.all { it in hay }
        }
    }

    /** Group names in first-use order. */
    fun groups(tabs: List<TabInfo>): List<String> = tabs.map { it.group }.filter { it.isNotEmpty() }.distinct()

    /** A group name as typed: trimmed, single-line, at most [MAX_GROUP_NAME] characters; "" means no group. */
    fun cleanGroupName(name: String): String =
        name.replace(Regex("\\s+"), " ").trim().take(MAX_GROUP_NAME).trim()

    /** A stable colour index for a group, so it keeps its colour between launches. */
    fun colorIndex(group: String, colors: Int): Int {
        if (colors <= 0) return 0
        var h = 0
        for (ch in group.lowercase()) h = h * 31 + ch.code
        return Math.floorMod(h, colors)
    }
}
