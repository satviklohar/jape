package com.jape.browser.data

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.sql.Connection
import java.sql.DriverManager

/** The repositories' SQL, run against a real SQLite (sqlite-jdbc) instead of Android's. */
class JdbcDb(private val conn: Connection) : Db {
    override fun execute(sql: String, vararg args: Any?) {
        conn.prepareStatement(sql).use { st ->
            args.forEachIndexed { i, a -> st.setObject(i + 1, a) }
            st.execute()
        }
    }

    override fun insert(sql: String, vararg args: Any?): Long {
        execute(sql, *args)
        return conn.createStatement().use { st -> st.executeQuery("SELECT last_insert_rowid()").use { rs -> rs.next(); rs.getLong(1) } }
    }

    override fun <T> query(sql: String, vararg args: Any, map: (Row) -> T): List<T> =
        conn.prepareStatement(sql).use { st ->
            // Android binds query arguments as strings; do the same so the SQL is tested as it runs there.
            args.forEachIndexed { i, a -> st.setString(i + 1, a.toString()) }
            st.executeQuery().use { rs ->
                val row = object : Row {
                    override fun string(index: Int): String? = rs.getString(index + 1)
                    override fun long(index: Int): Long = rs.getLong(index + 1)
                }
                val out = mutableListOf<T>()
                while (rs.next()) out += map(row)
                out
            }
        }

    private var depth = 0
    override fun <T> transaction(block: () -> T): T {
        if (depth++ == 0) conn.autoCommit = false
        try {
            val r = block()
            if (depth == 1) conn.commit()
            return r
        } catch (e: Throwable) {
            if (depth == 1) conn.rollback()
            throw e
        } finally {
            if (--depth == 0) conn.autoCommit = true
        }
    }
}

class RepositoriesTest {
    private lateinit var conn: Connection
    private lateinit var db: JdbcDb

    @Before fun setUp() {
        conn = DriverManager.getConnection("jdbc:sqlite::memory:")
        db = JdbcDb(conn)
        Schema.create(db)
        Schema.create(db) // idempotent
    }

    @After fun tearDown() = conn.close()

    @Test fun historyRecordsVisits() {
        val h = HistoryRepository(db)
        h.recordVisit("https://a.com/", "A", now = 1000)
        h.recordVisit("https://b.com/", "Bee page", now = 2000)
        h.recordVisit("https://a.com/", "", now = 3000) // empty title keeps the old one
        val list = h.list()
        assertEquals(listOf("https://a.com/", "https://b.com/"), list.map { it.url })
        assertEquals(2L, list[0].visits)
        assertEquals("A", list[0].title)
        assertEquals(3000L, list[0].lastVisit)
        h.updateTitle("https://b.com/", "B")
        assertEquals("B", h.list().first { it.url == "https://b.com/" }.title)
        assertEquals(2L, h.count())
        h.recordVisit("", "ignored")
        assertEquals(2L, h.count())
    }

    @Test fun historySearchAndSuggest() {
        val h = HistoryRepository(db)
        h.recordVisit("https://kotlinlang.org/docs", "Kotlin Docs", 1)
        h.recordVisit("https://example.com/100%_off", "Sale", 2)
        h.recordVisit("https://example.com/100x", "Other", 3)
        repeat(3) { h.recordVisit("https://news.com/", "News", 10L + it) }
        assertEquals(listOf("https://kotlinlang.org/docs"), h.list("KOTLIN docs").map { it.url })
        assertEquals(listOf("https://example.com/100%_off"), h.list("100%_").map { it.url }) // % and _ are literal
        assertEquals(emptyList<String>(), h.list("kotlin news").map { it.url })
        assertEquals("https://news.com/", h.suggest("com").first().url) // most visited first
        assertTrue(h.suggest("   ").isEmpty())
        assertEquals(2, h.list(limit = 2).size)
        assertEquals(2, h.list(limit = 2, offset = 2).size)
    }

    @Test fun historyDelete() {
        val h = HistoryRepository(db)
        h.recordVisit("https://a.com/", "A", 1)
        h.recordVisit("https://b.com/", "B", 2)
        h.delete(h.list().first { it.url == "https://a.com/" }.id)
        assertEquals(listOf("https://b.com/"), h.list().map { it.url })
        h.clear()
        assertEquals(0L, h.count())
    }

    @Test fun bookmarks() {
        val b = BookmarkRepository(db)
        val id = b.add("https://a.com/", "A", now = 1)
        b.add("https://b.com/", "B site", now = 2)
        assertEquals(id, b.add("https://a.com/", "A renamed", now = 3)) // same URL: renamed, not duplicated
        assertEquals(listOf("https://b.com/", "https://a.com/"), b.list().map { it.url })
        assertEquals("A renamed", b.list().last().title)
        assertTrue(b.isBookmarked("https://a.com/"))
        assertEquals(listOf("https://b.com/"), b.list("site").map { it.url })
        b.rename(id, "  Alpha  ")
        assertEquals("Alpha", b.list("alpha").single().title)
        b.removeUrl("https://a.com/")
        assertFalse(b.isBookmarked("https://a.com/"))
        b.remove(b.list().single().id)
        assertTrue(b.list().isEmpty())
    }

    @Test fun tabsRoundTrip() {
        val t = TabRepository(db)
        t.saveAll(listOf(SavedTab("1", "https://a.com/", "A", 9, false), SavedTab("2", "", "", 9, true)))
        val loaded = t.loadAll()
        assertEquals(listOf("1", "2"), loaded.map { it.id })
        assertEquals(listOf(0, 1), loaded.map { it.position })
        assertTrue(loaded[1].selected)
        t.saveAll(listOf(SavedTab("3", "https://c.com/", "C", 0, true)))
        assertEquals(listOf("3"), t.loadAll().map { it.id })
        t.clear()
        assertTrue(t.loadAll().isEmpty())
    }

    @Test fun tabGroupsRoundTrip() {
        val t = TabRepository(db)
        t.saveAll(listOf(SavedTab("1", "https://a.com/", "A", 0, false, group = "Work"), SavedTab("2", "https://b.com/", "B", 1, true)))
        assertEquals(listOf("Work", ""), t.loadAll().map { it.group })
    }

    @Test fun upgradeFromVersion1AddsTabGroups() {
        val c = DriverManager.getConnection("jdbc:sqlite::memory:")
        try {
            val old = JdbcDb(c)
            old.execute("CREATE TABLE tabs (id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, selected INTEGER NOT NULL DEFAULT 0)")
            old.execute("INSERT INTO tabs (id, url, title, position, selected) VALUES ('1', 'https://a.com/', 'A', 0, 1)")
            Schema.create(old)
            Schema.upgrades(1).forEach { old.execute(it) }
            val t = TabRepository(old)
            assertEquals(listOf(SavedTab("1", "https://a.com/", "A", 0, true, "")), t.loadAll())
            assertTrue(Schema.upgrades(Schema.VERSION).isEmpty())
        } finally {
            c.close()
        }
    }

    @Test fun permissions() {
        val p = PermissionRepository(db)
        assertNull(p.get("https://meet.com", "camera"))
        p.set("https://meet.com", "camera", true, now = 1)
        p.set("https://meet.com", "microphone", false, now = 1)
        p.set("https://maps.com", "location", true, now = 1)
        assertEquals(true, p.get("https://meet.com", "camera"))
        p.set("https://meet.com", "camera", false, now = 2)
        assertEquals(false, p.get("https://meet.com", "camera"))
        assertEquals(3, p.list().size)
        assertEquals(listOf("camera", "microphone"), p.forOrigin("https://meet.com").map { it.kind })
        p.remove("https://meet.com", "camera")
        assertNull(p.get("https://meet.com", "camera"))
        p.removeOrigin("https://meet.com")
        assertEquals(listOf("https://maps.com"), p.list().map { it.origin })
        p.clear()
        assertTrue(p.list().isEmpty())
    }
}
