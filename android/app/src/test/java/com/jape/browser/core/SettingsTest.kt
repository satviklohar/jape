package com.jape.browser.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsTest {
    @Test fun defaults() {
        val p = SettingsRepository(MapStore()).current
        assertEquals(Prefs(), p)
        assertEquals(SearchEngine.GOOGLE, p.searchEngine)
        assertTrue(p.adBlock)
        assertTrue(p.httpsOnly)
        assertTrue(p.blockThirdPartyCookies)
        assertEquals(100, p.textZoom)
    }

    @Test fun changesPersistAcrossInstances() {
        val store = MapStore()
        val repo = SettingsRepository(store)
        val sc = SearchShortcut("w", "Wiktionary", "https://en.wiktionary.org/w/index.php?search=%s")
        repo.update {
            it.copy(
                searchEngine = SearchEngine.ECOSIA, adBlock = false, httpsOnly = false, textZoom = 130, darkPages = false,
                restoreTabs = false, securePrivateScreens = false, blockThirdPartyCookies = false,
                adBlockOffSites = setOf("example.com", "news.org"), totalBlocked = 4321, customShortcuts = listOf(sc),
                defaultCardDismissed = true, setupDone = true, tabsListView = true,
            )
        }
        val reloaded = SettingsRepository(store).current
        assertEquals(repo.current, reloaded)
        assertEquals(SearchEngine.ECOSIA, reloaded.searchEngine)
        assertEquals(listOf(sc), reloaded.customShortcuts)
        assertEquals(4321L, reloaded.totalBlocked)
        assertEquals("ecosia", store.getString(SettingsRepository.K_ENGINE))
    }

    @Test fun onlyChangedKeysAreWritten() {
        val store = MapStore()
        SettingsRepository(store).update { it.copy(httpsOnly = false) }
        assertEquals("false", store.getString(SettingsRepository.K_HTTPS))
        assertEquals(null, store.getString(SettingsRepository.K_ADBLOCK))
    }

    @Test fun invalidStoredValuesFallBackToDefaults() {
        val store = MapStore(
            mutableMapOf(
                SettingsRepository.K_ENGINE to "altavista",
                SettingsRepository.K_ADBLOCK to "maybe",
                SettingsRepository.K_TEXT_ZOOM to "900",
                SettingsRepository.K_TOTAL_BLOCKED to "-5",
                SettingsRepository.K_SHORTCUTS to "ok\tOK\thttps://ok.example/?q=%s\nBAD KEY\tx\thttps://x/?q=%s\nnourl\tNo\tnotaurl\nok\tDup\thttps://dup.example/?q=%s",
            ),
        )
        val p = SettingsRepository(store).current
        assertEquals(SearchEngine.GOOGLE, p.searchEngine)
        assertTrue(p.adBlock)
        assertEquals(Prefs.MAX_TEXT_ZOOM, p.textZoom)
        assertEquals(0L, p.totalBlocked)
        assertEquals(listOf(SearchShortcut("ok", "OK", "https://ok.example/?q=%s")), p.customShortcuts)
    }

    @Test fun updateSanitizes() {
        val repo = SettingsRepository(MapStore())
        val p = repo.update {
            it.copy(
                textZoom = 10,
                customShortcuts = listOf(
                    SearchShortcut("a", "A", "https://a.example/?q=%s"),
                    SearchShortcut("a", "A2", "https://a2.example/?q=%s"),
                    SearchShortcut("Bad!", "B", "https://b.example/?q=%s"),
                ),
            )
        }
        assertEquals(Prefs.MIN_TEXT_ZOOM, p.textZoom)
        assertEquals(listOf("a"), p.customShortcuts.map { it.key })
    }

    @Test fun perSiteBlocking() {
        val p = Prefs(adBlockOffSites = setOf("example.com"))
        assertFalse(p.isAdBlockOn("www.example.com"))
        assertFalse(p.isAdBlockOn("shop.example.com"))
        assertTrue(p.isAdBlockOn("other.com"))
        assertFalse(p.copy(adBlock = false).isAdBlockOn("other.com"))
    }

    @Test fun shortcutCodecRoundTrip() {
        val list = listOf(SearchShortcut("x", "X Search", "https://x.example/s?q=%s&lang=en"))
        assertEquals(list, SettingsRepository.decodeShortcuts(SettingsRepository.encodeShortcuts(list)))
        assertEquals(emptyList<SearchShortcut>(), SettingsRepository.decodeShortcuts(null))
    }
}
