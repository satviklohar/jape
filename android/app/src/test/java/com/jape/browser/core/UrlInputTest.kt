package com.jape.browser.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Expected values match desktop Jape's toUrl (src/ui/util.js) run in Node. */
class UrlInputTest {
    private fun url(s: String?, engine: SearchEngine = SearchEngine.GOOGLE, custom: List<SearchShortcut> = emptyList()) =
        UrlInput.toUrl(s, engine, custom)

    private val g = "https://www.google.com/search?q="

    @Test fun blankInputGivesNull() {
        assertNull(url(""))
        assertNull(url("   \t "))
        assertNull(url(null))
        assertNull(url(" 　﻿"))
    }

    @Test fun webAddressesPassThrough() {
        assertEquals("https://Example.com/x?y=1", url("https://Example.com/x?y=1"))
        assertEquals("HTTP://foo", url("HTTP://foo"))
        assertEquals("about:blank", url("about:blank"))
        assertEquals("file:///sdcard/a.html", url("file:///sdcard/a.html"))
        assertEquals("https://example.com", url("  https://example.com  "))
    }

    @Test fun localAddressesGetHttp() {
        assertEquals("http://localhost", url("localhost"))
        assertEquals("http://localhost:3000", url("localhost:3000"))
        assertEquals("http://localhost/app", url("LOCALHOST/app".lowercase()))
        assertEquals("http://192.168.1.1/admin", url("192.168.1.1/admin"))
        assertEquals("http://10.0.0.2:8080", url("10.0.0.2:8080"))
    }

    @Test fun bareDomainsGetHttps() {
        assertEquals("https://example.com", url("example.com"))
        assertEquals("https://en.wikipedia.org/wiki/Kotlin", url("en.wikipedia.org/wiki/Kotlin"))
        assertEquals("https://example.co.uk:8443/a b".replace(" b", "b"), url("example.co.uk:8443/ab"))
        assertEquals("https://例え.jp", url("例え.jp"))
        assertEquals("https://user@example.com", url("user@example.com"))
    }

    @Test fun otherTextIsSearched() {
        assertEquals(g + "a%20quick%20question", url("a quick question"))
        assertEquals(g + "example.c", url("example.c"))
        assertEquals(g + "localhostfoo", url("localhostfoo"))
        assertEquals(g + "C%2B%2B%20tips", url("C++ tips"))
        assertEquals(g + "foo.bar%20baz", url("foo.bar baz"))
        assertEquals(g + "yt", url("yt"))
        assertEquals(g + "javascript%3Aalert(1)", url("javascript:alert(1)"))
    }

    @Test fun searchEngines() {
        assertEquals("https://duckduckgo.com/?q=hello%20world", url("hello world", SearchEngine.DUCKDUCKGO))
        assertEquals("https://search.yahoo.com/search?p=x%20y", url("x y", SearchEngine.YAHOO))
        assertEquals("https://www.startpage.com/do/search?q=q%20r", url("q r", SearchEngine.STARTPAGE))
        assertEquals(9, SearchEngine.entries.size)
        assertEquals(SearchEngine.GOOGLE, SearchEngine.fromId("nope"))
        assertEquals(SearchEngine.MOJEEK, SearchEngine.fromId("mojeek"))
    }

    @Test fun builtInShortcuts() {
        assertEquals("https://www.youtube.com/results?search_query=lofi%20beats", url("yt lofi beats"))
        assertEquals("https://www.youtube.com/results?search_query=Cats", url("YT Cats"))
        assertEquals("https://en.wikipedia.org/w/index.php?search=paris", url("@wiki paris"))
        assertEquals("https://github.com/search?q=kotlin", url("gh   kotlin  "))
        assertEquals("https://www.google.com/maps/search/coffee%20near%20me", url("maps coffee near me"))
        assertEquals("https://www.google.com/search?tbm=isch&q=red%20panda", url("img red panda"))
        assertEquals("https://www.amazon.com/s?k=usb-c%20cable", url("amz usb-c cable"))
        assertEquals("https://www.reddit.com/search/?q=android", url("reddit android"))
        assertEquals("https://stackoverflow.com/search?q=npe", url("stack npe"))
        assertEquals("https://www.npmjs.com/search?q=react", url("npm react"))
        assertEquals("https://developer.mozilla.org/en-US/search?q=fetch", url("mdn fetch"))
        assertEquals("https://translate.google.com/?sl=auto&tl=en&text=hola&op=translate", url("tr hola"))
        assertEquals("https://duckduckgo.com/?q=privacy", url("ddg privacy"))
        // JavaScript's \s includes the no-break space.
        assertEquals("https://www.youtube.com/results?search_query=cats", url("yt cats"))
        assertEquals(12, Shortcuts.BUILTIN.size)
    }

    @Test fun unknownKeywordIsSearched() {
        assertEquals(g + "xyz%20hello", url("xyz hello"))
        assertEquals(g + "a%20quick", url("a quick"))
    }

    @Test fun shortcutsWinOverDomainsOnlyWithSpace() {
        assertEquals("https://wiki.example.com", url("wiki.example.com"))
    }

    @Test fun customShortcutsOverrideBuiltIn() {
        val custom = listOf(
            SearchShortcut("yt", "Invidious", "https://yewtu.be/search?q=%s"),
            SearchShortcut("w", "Wiktionary", "https://en.wiktionary.org/w/index.php?search=%s&x=%s"),
        )
        assertEquals("https://yewtu.be/search?q=cats", url("yt cats", custom = custom))
        // Like JavaScript's String.replace, only the first %s is filled in.
        assertEquals("https://en.wiktionary.org/w/index.php?search=word&x=%s", url("w word", custom = custom))
        assertEquals("https://github.com/search?q=x", url("gh x", custom = custom))
    }

    @Test fun encodeUriComponentMatchesJavaScript() {
        assertEquals("a%20b%26c%3Dd%2F%C3%A9", UrlInput.encodeURIComponent("a b&c=d/é"))
        assertEquals("!~*'()-_.", UrlInput.encodeURIComponent("!~*'()-_."))
        assertEquals("%F0%9F%98%80", UrlInput.encodeURIComponent("😀"))
        assertEquals("%23%3F%2B%24%2C%3B%40", UrlInput.encodeURIComponent("#?+$,;@"))
    }

    @Test fun jsTrimTrimsUnicodeSpaces() {
        assertEquals("x", UrlInput.jsTrim("﻿ x 　"))
        assertEquals("a b", UrlInput.jsTrim(" a b "))
        assertEquals("\u0085x", UrlInput.jsTrim("\u0085x")) // NEL isn't whitespace in JavaScript
    }

    @Test fun looksLikeUrl() {
        assertTrue(UrlInput.looksLikeUrl("example.com"))
        assertTrue(UrlInput.looksLikeUrl("yt cats"))
        assertFalse(UrlInput.looksLikeUrl("hello world"))
    }

    @Test fun urlParts() {
        assertEquals("example.com", UrlParts.host("https://user:pw@Example.COM:8443/path?q#f"))
        assertEquals("::1", UrlParts.host("http://[::1]:8080/"))
        assertEquals("", UrlParts.host("mailto:someone@example.com"))
        assertEquals("example.com", UrlParts.displayHost("https://www.example.com/"))
        assertEquals("example.com/a", UrlParts.pretty("https://www.example.com/a/"))
        assertEquals("https", UrlParts.scheme("HTTPS://x"))
        assertTrue(UrlParts.isWeb("http://x.y"))
        assertFalse(UrlParts.isWeb("intent://x#Intent;end"))
    }

    @Test fun shortcutValidation() {
        assertTrue(Shortcuts.isValidKey("yt"))
        assertTrue(Shortcuts.isValidKey("my-search1"))
        assertFalse(Shortcuts.isValidKey("-yt"))
        assertFalse(Shortcuts.isValidKey("thirteenchars"))
        assertFalse(Shortcuts.isValidKey("YT"))
        assertTrue(Shortcuts.isValidTemplate("https://example.com/?q=%s"))
        assertFalse(Shortcuts.isValidTemplate("https://example.com/?q="))
        assertFalse(Shortcuts.isValidTemplate("ftp://example.com/?q=%s"))
        assertFalse(Shortcuts.isValidTemplate("https://example.com/?q=%s&r=%s"))
    }
}
