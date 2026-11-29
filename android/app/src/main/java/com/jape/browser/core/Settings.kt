package com.jape.browser.core

/** Where settings are kept. Android uses SharedPreferences; tests use a map. */
interface KeyValueStore {
    fun getString(key: String): String?
    fun putString(key: String, value: String?)
}

class MapStore(private val map: MutableMap<String, String> = mutableMapOf()) : KeyValueStore {
    override fun getString(key: String) = map[key]
    override fun putString(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

/** Everything the user can change in Settings. Immutable; change it with [SettingsRepository.update]. */
data class Prefs(
    val searchEngine: SearchEngine = SearchEngine.GOOGLE,
    val customShortcuts: List<SearchShortcut> = emptyList(),
    val adBlock: Boolean = true,
    val httpsOnly: Boolean = true,
    /** Cookies set by sites other than the one in the address bar. */
    val blockThirdPartyCookies: Boolean = true,
    /** Text size for web pages, in percent (WebSettings.textZoom). */
    val textZoom: Int = 100,
    /** Darken sites that have no dark theme of their own while the phone uses dark theme. */
    val darkPages: Boolean = true,
    val restoreTabs: Boolean = true,
    /** Keep private tabs out of screenshots and the recent-apps preview. */
    val securePrivateScreens: Boolean = true,
    /** Sites (registrable domains) where ad & tracker blocking is turned off. */
    val adBlockOffSites: Set<String> = emptySet(),
    /** Ads and trackers blocked since install. */
    val totalBlocked: Long = 0,
    /** The "make Jape your default browser" card on the start page was dismissed. */
    val defaultCardDismissed: Boolean = false,
    /** The welcome setup (search engine, default browser, Google account) was finished or skipped. */
    val setupDone: Boolean = false,
    /** The tab switcher shows a compact list instead of a grid of previews. */
    val tabsListView: Boolean = false,
) {
    fun isAdBlockOn(host: String): Boolean = adBlock && Sites.registrableDomain(host) !in adBlockOffSites

    companion object {
        const val MIN_TEXT_ZOOM = 50
        const val MAX_TEXT_ZOOM = 200
    }
}

class SettingsRepository(private val store: KeyValueStore) {
    @Volatile
    var current: Prefs = load()
        private set

    fun load(): Prefs {
        val d = Prefs()
        return Prefs(
            searchEngine = SearchEngine.fromId(store.getString(K_ENGINE)),
            customShortcuts = decodeShortcuts(store.getString(K_SHORTCUTS)),
            adBlock = bool(K_ADBLOCK, d.adBlock),
            httpsOnly = bool(K_HTTPS, d.httpsOnly),
            blockThirdPartyCookies = bool(K_THIRD_PARTY_COOKIES, d.blockThirdPartyCookies),
            textZoom = (store.getString(K_TEXT_ZOOM)?.toIntOrNull() ?: d.textZoom).coerceIn(Prefs.MIN_TEXT_ZOOM, Prefs.MAX_TEXT_ZOOM),
            darkPages = bool(K_DARK_PAGES, d.darkPages),
            restoreTabs = bool(K_RESTORE, d.restoreTabs),
            securePrivateScreens = bool(K_SECURE_PRIVATE, d.securePrivateScreens),
            adBlockOffSites = store.getString(K_ADBLOCK_OFF)?.split('\n')?.map { it.trim() }?.filter { it.isNotEmpty() }?.toSet() ?: emptySet(),
            totalBlocked = store.getString(K_TOTAL_BLOCKED)?.toLongOrNull()?.coerceAtLeast(0) ?: 0,
            defaultCardDismissed = bool(K_DEFAULT_CARD, d.defaultCardDismissed),
            setupDone = bool(K_SETUP_DONE, d.setupDone),
            tabsListView = bool(K_TABS_LIST, d.tabsListView),
        )
    }

    /** Applies [change], saves what differs and returns the new settings. */
    @Synchronized
    fun update(change: (Prefs) -> Prefs): Prefs {
        val old = current
        val new = sanitize(change(old))
        if (new.searchEngine != old.searchEngine) store.putString(K_ENGINE, new.searchEngine.id)
        if (new.customShortcuts != old.customShortcuts) store.putString(K_SHORTCUTS, encodeShortcuts(new.customShortcuts))
        if (new.adBlock != old.adBlock) store.putString(K_ADBLOCK, new.adBlock.toString())
        if (new.httpsOnly != old.httpsOnly) store.putString(K_HTTPS, new.httpsOnly.toString())
        if (new.blockThirdPartyCookies != old.blockThirdPartyCookies) store.putString(K_THIRD_PARTY_COOKIES, new.blockThirdPartyCookies.toString())
        if (new.defaultCardDismissed != old.defaultCardDismissed) store.putString(K_DEFAULT_CARD, new.defaultCardDismissed.toString())
        if (new.textZoom != old.textZoom) store.putString(K_TEXT_ZOOM, new.textZoom.toString())
        if (new.darkPages != old.darkPages) store.putString(K_DARK_PAGES, new.darkPages.toString())
        if (new.restoreTabs != old.restoreTabs) store.putString(K_RESTORE, new.restoreTabs.toString())
        if (new.securePrivateScreens != old.securePrivateScreens) store.putString(K_SECURE_PRIVATE, new.securePrivateScreens.toString())
        if (new.adBlockOffSites != old.adBlockOffSites) store.putString(K_ADBLOCK_OFF, new.adBlockOffSites.sorted().joinToString("\n"))
        if (new.totalBlocked != old.totalBlocked) store.putString(K_TOTAL_BLOCKED, new.totalBlocked.toString())
        if (new.setupDone != old.setupDone) store.putString(K_SETUP_DONE, new.setupDone.toString())
        if (new.tabsListView != old.tabsListView) store.putString(K_TABS_LIST, new.tabsListView.toString())
        current = new
        return new
    }

    private fun sanitize(p: Prefs) = p.copy(
        textZoom = p.textZoom.coerceIn(Prefs.MIN_TEXT_ZOOM, Prefs.MAX_TEXT_ZOOM),
        customShortcuts = p.customShortcuts.filter { isValid(it) }.distinctBy { it.key },
        totalBlocked = p.totalBlocked.coerceAtLeast(0),
    )

    private fun bool(key: String, default: Boolean) = store.getString(key)?.toBooleanStrictOrNull() ?: default

    companion object {
        const val K_ENGINE = "search.engine"
        const val K_SHORTCUTS = "search.shortcuts"
        const val K_ADBLOCK = "privacy.adblock"
        const val K_HTTPS = "security.httpsOnly"
        const val K_THIRD_PARTY_COOKIES = "privacy.blockThirdPartyCookies"
        const val K_DEFAULT_CARD = "ui.defaultCardDismissed"
        const val K_TEXT_ZOOM = "content.textZoom"
        const val K_DARK_PAGES = "content.darkPages"
        const val K_RESTORE = "tabs.restore"
        const val K_SECURE_PRIVATE = "privacy.securePrivateScreens"
        const val K_ADBLOCK_OFF = "privacy.adblockOffSites"
        const val K_TOTAL_BLOCKED = "privacy.totalBlocked"
        const val K_SETUP_DONE = "ui.setupDone"
        const val K_TABS_LIST = "tabs.listView"

        fun isValid(s: SearchShortcut): Boolean =
            Shortcuts.isValidKey(s.key) && s.name.isNotBlank() && s.name.length <= 40 &&
                s.name.none { it == '\t' || it == '\n' } && Shortcuts.isValidTemplate(s.url)

        /** One shortcut per line: key TAB name TAB url. Invalid lines are dropped. */
        fun encodeShortcuts(list: List<SearchShortcut>): String =
            list.filter { isValid(it) }.joinToString("\n") { "${it.key}\t${it.name.trim()}\t${it.url.trim()}" }

        fun decodeShortcuts(text: String?): List<SearchShortcut> =
            (text ?: "").split('\n').mapNotNull { line ->
                val parts = line.split('\t')
                if (parts.size != 3) return@mapNotNull null
                SearchShortcut(parts[0], parts[1], parts[2]).takeIf { isValid(it) }
            }.distinctBy { it.key }
    }
}
