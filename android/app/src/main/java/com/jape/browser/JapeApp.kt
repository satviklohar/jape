package com.jape.browser

import android.app.Application
import android.content.Context
import android.util.Log
import androidx.core.content.edit
import com.jape.browser.core.Blocklist
import com.jape.browser.core.KeyValueStore
import com.jape.browser.core.SettingsRepository
import com.jape.browser.data.AndroidDb
import com.jape.browser.data.BookmarkRepository
import com.jape.browser.data.HistoryRepository
import com.jape.browser.data.PermissionRepository
import com.jape.browser.data.TabRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** App-wide singletons: storage, settings and the ad & tracker blocklist. */
class JapeApp : Application() {
    lateinit var settings: SettingsRepository
        private set
    lateinit var history: HistoryRepository
        private set
    lateinit var bookmarks: BookmarkRepository
        private set
    lateinit var savedTabs: TabRepository
        private set
    lateinit var permissions: PermissionRepository
        private set

    /** Database and file work runs here, one job at a time, off the main thread. */
    @OptIn(ExperimentalCoroutinesApi::class)
    val io = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Empty until the bundled list has loaded (a fraction of a second after start). */
    @Volatile
    var blocklist: Blocklist = Blocklist.EMPTY
        private set

    override fun onCreate() {
        super.onCreate()
        settings = SettingsRepository(SharedPrefsStore(this))
        val db = AndroidDb(this)
        history = HistoryRepository(db)
        bookmarks = BookmarkRepository(db)
        savedTabs = TabRepository(db)
        permissions = PermissionRepository(db)
        CoroutineScope(Dispatchers.Default).launch {
            try {
                blocklist = assets.open("blocklist.txt").bufferedReader().useLines { Blocklist.parse(it) }
            } catch (e: Exception) {
                Log.e("Jape", "Couldn't load the blocklist", e)
            }
        }
    }
}

private class SharedPrefsStore(context: Context) : KeyValueStore {
    private val prefs = context.getSharedPreferences("jape-settings", Context.MODE_PRIVATE)
    override fun getString(key: String): String? = prefs.getString(key, null)
    override fun putString(key: String, value: String?) {
        prefs.edit { if (value == null) remove(key) else putString(key, value) }
    }
}

val Context.japeApp: JapeApp get() = applicationContext as JapeApp
