package com.jape.browser.data

/**
 * The few SQLite operations Jape needs. Android implements it with SQLiteDatabase
 * ([AndroidDb]); the JVM unit tests implement it with sqlite-jdbc, so the repositories and their
 * SQL are tested against a real SQLite engine.
 *
 * Arguments may be String, Long, Int or null. Query arguments must not be null.
 */
interface Db {
    fun execute(sql: String, vararg args: Any?)
    fun insert(sql: String, vararg args: Any?): Long
    fun <T> query(sql: String, vararg args: Any, map: (Row) -> T): List<T>
    fun <T> transaction(block: () -> T): T
}

interface Row {
    fun string(index: Int): String?
    fun long(index: Int): Long
}

/**
 * Schema version 2 (2: tab groups). Plain SQL that works on Android 8's SQLite (3.18): no UPSERT,
 * no window functions.
 */
object Schema {
    const val VERSION = 2

    val CREATE = listOf(
        """CREATE TABLE IF NOT EXISTS history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL DEFAULT '',
            visits INTEGER NOT NULL DEFAULT 1,
            last_visit INTEGER NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS history_last_visit ON history(last_visit)",
        """CREATE TABLE IF NOT EXISTS bookmarks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL DEFAULT '',
            created INTEGER NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS tabs (
            id TEXT PRIMARY KEY,
            url TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL,
            selected INTEGER NOT NULL DEFAULT 0,
            group_name TEXT NOT NULL DEFAULT '')""",
        """CREATE TABLE IF NOT EXISTS permissions (
            origin TEXT NOT NULL,
            kind TEXT NOT NULL,
            allowed INTEGER NOT NULL,
            updated INTEGER NOT NULL,
            PRIMARY KEY (origin, kind))""",
    )

    fun create(db: Db) = CREATE.forEach { db.execute(it) }

    /** Statements that bring a database at [from] up to [VERSION] (run after [CREATE]). */
    fun upgrades(from: Int): List<String> = buildList {
        if (from < 2) add("ALTER TABLE tabs ADD COLUMN group_name TEXT NOT NULL DEFAULT ''")
    }
}

/** Escapes % and _ for a LIKE … ESCAPE '\' pattern. */
internal fun likeContains(word: String): String =
    "%" + word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

internal fun words(query: String): List<String> = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(8)
