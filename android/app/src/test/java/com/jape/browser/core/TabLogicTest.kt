package com.jape.browser.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TabLogicTest {
    private val tabs = listOf(
        TabInfo("a", "Kotlin docs", "https://kotlinlang.org/docs/", "Work"),
        TabInfo("b", "Weather", "https://weather.com/", ""),
        TabInfo("c", "Pull requests", "https://github.com/pulls", "Work"),
        TabInfo("d", "Flights to Goa", "https://www.google.com/travel/flights", "Trip"),
    )

    @Test fun neighborStopsAtTheEnds() {
        val ids = listOf("a", "b", "c")
        assertEquals("b", TabLogic.neighbor(ids, "a", 1))
        assertEquals("a", TabLogic.neighbor(ids, "b", -1))
        assertNull(TabLogic.neighbor(ids, "c", 1))
        assertNull(TabLogic.neighbor(ids, "a", -1))
        assertNull(TabLogic.neighbor(ids, "zzz", 1))
        assertNull(TabLogic.neighbor(ids, null, 1))
    }

    @Test fun searchMatchesEveryWordInTitleOrAddress() {
        assertEquals(listOf("a"), TabLogic.search(tabs, "kotlin DOCS") { it }.map { it.id })
        assertEquals(listOf("c"), TabLogic.search(tabs, "github pull") { it }.map { it.id })
        assertEquals(tabs, TabLogic.search(tabs, "   ") { it })
        assertTrue(TabLogic.search(tabs, "nothing-like-this") { it }.isEmpty())
    }

    @Test fun groupsInFirstUseOrder() {
        assertEquals(listOf("Work", "Trip"), TabLogic.groups(tabs))
    }

    @Test fun groupNamesAreCleaned() {
        assertEquals("Side project", TabLogic.cleanGroupName("  Side \n  project "))
        assertEquals("", TabLogic.cleanGroupName("   "))
        assertEquals(TabLogic.MAX_GROUP_NAME, TabLogic.cleanGroupName("x".repeat(100)).length)
    }

    @Test fun groupColoursAreStable() {
        val i = TabLogic.colorIndex("Work", 8)
        assertEquals(i, TabLogic.colorIndex("work", 8))
        assertTrue(i in 0 until 8)
        assertEquals(0, TabLogic.colorIndex("Work", 0))
    }
}

class ClientHintsTest {
    @Test fun dropsOnlyTheWebViewBrand() {
        val brands = listOf("Not(A:Brand", "Android WebView", "Chromium")
        assertEquals(listOf("Not(A:Brand", "Chromium"), brands.filter { UserAgents.keepBrand(it) })
    }
}
