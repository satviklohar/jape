package com.jape.browser.data

data class HistoryEntry(val id: Long, val url: String, val title: String, val visits: Long, val lastVisit: Long)
data class Bookmark(val id: Long, val url: String, val title: String, val created: Long)
data class SavedTab(val id: String, val url: String, val title: String, val position: Int, val selected: Boolean, val group: String = "")
data class SitePermission(val origin: String, val kind: String, val allowed: Boolean, val updated: Long)

/** Pages visited in normal (not private) tabs. */
class HistoryRepository(private val db: Db) {
    fun recordVisit(url: String, title: String, now: Long = System.currentTimeMillis()) {
        if (url.isBlank() || url.length > MAX_URL) return
        db.transaction {
            val existing = db.query("SELECT id FROM history WHERE url = ?", url) { it.long(0) }.firstOrNull()
            if (existing != null) {
                db.execute(
                    "UPDATE history SET visits = visits + 1, last_visit = ?, title = CASE WHEN ? <> '' THEN ? ELSE title END WHERE id = ?",
                    now, title, title, existing,
                )
            } else {
                db.insert("INSERT INTO history (url, title, visits, last_visit) VALUES (?, ?, 1, ?)", url, title, now)
            }
        }
    }

    fun updateTitle(url: String, title: String) {
        if (title.isNotBlank()) db.execute("UPDATE history SET title = ? WHERE url = ?", title, url)
    }

    /** Newest first. With a [query], every word must appear in the title or URL. */
    fun list(query: String = "", limit: Int = 200, offset: Int = 0): List<HistoryEntry> {
        val (where, args) = filter(query)
        return db.query(
            "SELECT id, url, title, visits, last_visit FROM history $where ORDER BY last_visit DESC LIMIT ${limit.coerceIn(1, 1000)} OFFSET ${offset.coerceAtLeast(0)}",
            *args,
        ) { HistoryEntry(it.long(0), it.string(1)!!, it.string(2) ?: "", it.long(3), it.long(4)) }
    }

    /** For address-bar suggestions: most visited first. */
    fun suggest(query: String, limit: Int = 6): List<HistoryEntry> {
        if (words(query).isEmpty()) return emptyList()
        val (where, args) = filter(query)
        return db.query(
            "SELECT id, url, title, visits, last_visit FROM history $where ORDER BY visits DESC, last_visit DESC LIMIT ${limit.coerceIn(1, 50)}",
            *args,
        ) { HistoryEntry(it.long(0), it.string(1)!!, it.string(2) ?: "", it.long(3), it.long(4)) }
    }

    fun delete(id: Long) = db.execute("DELETE FROM history WHERE id = ?", id)
    fun clear() = db.execute("DELETE FROM history")
    fun count(): Long = db.query("SELECT COUNT(*) FROM history") { it.long(0) }.first()

    companion object {
        const val MAX_URL = 8192
    }
}

class BookmarkRepository(private val db: Db) {
    /** Adds a bookmark, or renames it when the URL is already bookmarked. */
    fun add(url: String, title: String, now: Long = System.currentTimeMillis()): Long = db.transaction {
        val existing = db.query("SELECT id FROM bookmarks WHERE url = ?", url) { it.long(0) }.firstOrNull()
        if (existing != null) {
            db.execute("UPDATE bookmarks SET title = ? WHERE id = ?", title, existing)
            existing
        } else {
            db.insert("INSERT INTO bookmarks (url, title, created) VALUES (?, ?, ?)", url, title, now)
        }
    }

    fun isBookmarked(url: String): Boolean = db.query("SELECT 1 FROM bookmarks WHERE url = ?", url) { 1 }.isNotEmpty()
    fun removeUrl(url: String) = db.execute("DELETE FROM bookmarks WHERE url = ?", url)
    fun remove(id: Long) = db.execute("DELETE FROM bookmarks WHERE id = ?", id)
    fun rename(id: Long, title: String) = db.execute("UPDATE bookmarks SET title = ? WHERE id = ?", title.trim(), id)

    /** Newest first; with a [query], every word must appear in the title or URL. */
    fun list(query: String = "", limit: Int = 500): List<Bookmark> {
        val (where, args) = filter(query)
        return db.query(
            "SELECT id, url, title, created FROM bookmarks $where ORDER BY created DESC, id DESC LIMIT ${limit.coerceIn(1, 5000)}",
            *args,
        ) { Bookmark(it.long(0), it.string(1)!!, it.string(2) ?: "", it.long(3)) }
    }
}

/** The normal tabs that were open, so they come back on the next launch. Private tabs are never saved. */
class TabRepository(private val db: Db) {
    fun saveAll(tabs: List<SavedTab>) = db.transaction {
        db.execute("DELETE FROM tabs")
        tabs.forEachIndexed { i, t ->
            db.execute(
                "INSERT INTO tabs (id, url, title, position, selected, group_name) VALUES (?, ?, ?, ?, ?, ?)",
                t.id, t.url, t.title, i, if (t.selected) 1 else 0, t.group,
            )
        }
    }

    fun loadAll(): List<SavedTab> = db.query("SELECT id, url, title, position, selected, group_name FROM tabs ORDER BY position") {
        SavedTab(it.string(0)!!, it.string(1)!!, it.string(2) ?: "", it.long(3).toInt(), it.long(4) != 0L, it.string(5) ?: "")
    }

    fun clear() = db.execute("DELETE FROM tabs")
}

/** Remembered per-site answers to camera, microphone, location and protected-media prompts. */
class PermissionRepository(private val db: Db) {
    fun get(origin: String, kind: String): Boolean? =
        db.query("SELECT allowed FROM permissions WHERE origin = ? AND kind = ?", origin, kind) { it.long(0) != 0L }.firstOrNull()

    fun set(origin: String, kind: String, allowed: Boolean, now: Long = System.currentTimeMillis()) = db.transaction {
        db.execute("DELETE FROM permissions WHERE origin = ? AND kind = ?", origin, kind)
        db.execute("INSERT INTO permissions (origin, kind, allowed, updated) VALUES (?, ?, ?, ?)", origin, kind, if (allowed) 1 else 0, now)
    }

    fun list(): List<SitePermission> = db.query("SELECT origin, kind, allowed, updated FROM permissions ORDER BY origin, kind") {
        SitePermission(it.string(0)!!, it.string(1)!!, it.long(2) != 0L, it.long(3))
    }

    fun forOrigin(origin: String): List<SitePermission> = list().filter { it.origin == origin }
    fun remove(origin: String, kind: String) = db.execute("DELETE FROM permissions WHERE origin = ? AND kind = ?", origin, kind)
    fun removeOrigin(origin: String) = db.execute("DELETE FROM permissions WHERE origin = ?", origin)
    fun clear() = db.execute("DELETE FROM permissions")
}

private fun filter(query: String): Pair<String, Array<Any>> {
    val ws = words(query)
    if (ws.isEmpty()) return "" to emptyArray()
    val clause = ws.joinToString(" AND ", prefix = "WHERE ") { "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(url) LIKE ? ESCAPE '\\')" }
    val args = ws.flatMap { listOf(likeContains(it), likeContains(it)) }
    return clause to args.toTypedArray<Any>()
}
