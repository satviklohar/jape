package com.jape.browser.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.database.sqlite.SQLiteProgram

/** [Db] on Android's SQLite. */
class AndroidDb(context: Context) : Db {
    private val helper = object : SQLiteOpenHelper(context, "jape.db", null, Schema.VERSION) {
        override fun onCreate(db: SQLiteDatabase) = Schema.CREATE.forEach { db.execSQL(it) }
        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            Schema.CREATE.forEach { db.execSQL(it) }
            Schema.upgrades(oldVersion).forEach { db.execSQL(it) }
        }
    }
    private val db: SQLiteDatabase get() = helper.writableDatabase

    override fun execute(sql: String, vararg args: Any?) {
        db.compileStatement(sql).use { st ->
            bind(st, args)
            st.execute()
        }
    }

    override fun insert(sql: String, vararg args: Any?): Long = db.compileStatement(sql).use { st ->
        bind(st, args)
        st.executeInsert()
    }

    override fun <T> query(sql: String, vararg args: Any, map: (Row) -> T): List<T> {
        db.rawQuery(sql, args.map { it.toString() }.toTypedArray()).use { c ->
            val out = ArrayList<T>(c.count)
            val row = object : Row {
                override fun string(index: Int): String? = if (c.isNull(index)) null else c.getString(index)
                override fun long(index: Int): Long = c.getLong(index)
            }
            while (c.moveToNext()) out += map(row)
            return out
        }
    }

    override fun <T> transaction(block: () -> T): T {
        val d = db
        d.beginTransaction()
        try {
            val result = block()
            d.setTransactionSuccessful()
            return result
        } finally {
            d.endTransaction()
        }
    }

    private fun bind(st: SQLiteProgram, args: Array<out Any?>) {
        args.forEachIndexed { i, a ->
            when (a) {
                null -> st.bindNull(i + 1)
                is Long -> st.bindLong(i + 1, a)
                is Int -> st.bindLong(i + 1, a.toLong())
                is Boolean -> st.bindLong(i + 1, if (a) 1 else 0)
                else -> st.bindString(i + 1, a.toString())
            }
        }
    }
}
