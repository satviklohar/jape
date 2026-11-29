package com.jape.browser.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class BlocklistTest {
    private val list = Blocklist.parse(
        sequenceOf(
            "# comment",
            "",
            "doubleclick.net",
            "Tracker.Example",
            "cdn-analytics.com 3p",
            "weird.org unknown-flag",
        ),
    )

    @Test fun blocksDomainsAndSubdomains() {
        assertTrue(list.isBlocked("doubleclick.net", "news.com"))
        assertTrue(list.isBlocked("ad.g.doubleclick.net", "news.com"))
        assertTrue(list.isBlocked("TRACKER.example", null))
        assertFalse(list.isBlocked("notdoubleclick.net", "news.com"))
        assertFalse(list.isBlocked("net", "news.com"))
        assertFalse(list.isBlocked("", "news.com"))
        assertFalse(list.isBlocked("weird.org", "news.com"))
        assertEquals(3, list.size)
    }

    @Test fun thirdPartyOnlyRules() {
        assertTrue(list.isBlocked("cdn-analytics.com", "news.com"))
        assertTrue(list.isBlocked("x.cdn-analytics.com", "news.com"))
        assertFalse(list.isBlocked("cdn-analytics.com", "www.cdn-analytics.com"))
        assertFalse(list.isBlocked("cdn-analytics.com", null))
    }

    @Test fun bundledListLoadsAndBlocksKnownTrackers() {
        val file = listOf(File("src/main/assets/blocklist.txt"), File("app/src/main/assets/blocklist.txt")).first { it.isFile }
        val bundled = file.useLines { Blocklist.parse(it) }
        assertTrue("size ${bundled.size}", bundled.size > 50_000)
        for (h in listOf("www.googletagmanager.com", "ad.doubleclick.net", "pagead2.googlesyndication.com", "ib.adnxs.com", "c.amazon-adsystem.com")) {
            assertTrue(h, bundled.isBlocked(h, "example.com"))
        }
        for (h in listOf("en.wikipedia.org", "github.com", "www.google.com", "fonts.googleapis.com", "upload.wikimedia.org", "cdn.jsdelivr.net")) {
            assertFalse(h, bundled.isBlocked(h, "example.com"))
        }
        // Third-party-only trackers are allowed on their own site.
        assertTrue(bundled.isBlocked("www.google-analytics.com", "example.com"))
        assertFalse(bundled.isBlocked("www.google-analytics.com", "analytics.google-analytics.com"))
        val header = file.useLines { it.first() }
        assertTrue(header.contains("EasyList"))
    }
}
