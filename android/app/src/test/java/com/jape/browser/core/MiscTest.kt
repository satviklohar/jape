package com.jape.browser.core

import com.jape.browser.browser.originOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MiscTest {
    private val webViewUa =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36"

    @Test fun mobileUserAgentDropsWebViewMarkers() {
        assertEquals(
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36",
            UserAgents.mobile(webViewUa),
        )
    }

    @Test fun desktopUserAgent() {
        assertEquals(
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Safari/537.36",
            UserAgents.desktop(webViewUa),
        )
    }

    @Test fun suggestions() {
        val s = Suggestions.primary("yt cats", SearchEngine.GOOGLE, emptyList())
        assertEquals(Suggestion.Kind.SHORTCUT, s[0].kind)
        assertEquals("https://www.youtube.com/results?search_query=cats", s[0].url)
        assertEquals(Suggestion.Kind.SEARCH, s.last().kind)

        val d = Suggestions.primary("example.com", SearchEngine.BING, emptyList())
        assertEquals(listOf(Suggestion.Kind.GO, Suggestion.Kind.SEARCH), d.map { it.kind })
        assertEquals("https://example.com", d[0].url)
        assertEquals("https://www.bing.com/search?q=example.com", d[1].url)

        assertTrue(Suggestions.primary("  ", SearchEngine.GOOGLE, emptyList()).isEmpty())
        val merged = Suggestions.merge(listOf("https://a.com" to "A"), listOf("https://a.com" to "A again", "https://b.com" to ""))
        assertEquals(listOf("https://a.com", "https://b.com"), merged.map { it.url })
        assertEquals("b.com", merged[1].title)
    }

    @Test fun origins() {
        assertEquals("https://meet.example.com", originOf("https://Meet.Example.com:443/room?x"))
        assertEquals("http://localhost:3000", originOf("http://localhost:3000/"))
        assertEquals("https://example.com:8443", originOf("https://example.com:8443/"))
        assertFalse(originOf("https://example.com/").endsWith("/"))
    }
}
