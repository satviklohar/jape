package com.jape.browser.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpsOnlyTest {
    @Test fun upgradesPublicHttp() {
        assertEquals("https://example.com/a?b=1#c", HttpsOnly.upgradeFor("http://example.com/a?b=1#c", true))
        assertEquals("https://example.com", HttpsOnly.upgradeFor("HTTP://example.com", true))
        assertEquals("https://example.com/x", HttpsOnly.upgradeFor("http://example.com:80/x", true))
        assertEquals("https://example.com:8080/x", HttpsOnly.upgradeFor("http://example.com:8080/x", true))
        assertEquals("https://example.com?q", HttpsOnly.upgradeFor("http://example.com?q", true))
        assertEquals("https://172.32.0.1/", HttpsOnly.upgradeFor("http://172.32.0.1/", true))
    }

    @Test fun leavesOthersAlone() {
        assertNull(HttpsOnly.upgradeFor("http://example.com", enabled = false))
        assertNull(HttpsOnly.upgradeFor("https://example.com", true))
        assertNull(HttpsOnly.upgradeFor("about:blank", true))
        assertNull(HttpsOnly.upgradeFor("data:text/plain,hi", true))
    }

    @Test fun localAddressesAreNotUpgraded() {
        for (u in listOf(
            "http://localhost:3000", "http://127.0.0.1", "http://10.1.2.3", "http://192.168.0.1", "http://172.16.0.1",
            "http://172.31.255.255", "http://169.254.1.1", "http://100.64.0.1", "http://router/", "http://nas.local",
            "http://printer.lan", "http://app.localhost", "http://svc.internal", "http://box.home.arpa", "http://[::1]:8000/",
            "http://[fd00::1]/", "http://[fe80::1]/",
        )) assertNull(u, HttpsOnly.upgradeFor(u, true))
        assertTrue(HttpsOnly.isLocalOrPrivateHost("::ffff:192.168.1.1"))
        assertFalse(HttpsOnly.isLocalOrPrivateHost("8.8.8.8"))
        assertFalse(HttpsOnly.isLocalOrPrivateHost("example.com"))
        assertFalse(HttpsOnly.isLocalOrPrivateHost("300.1.1.1.example"))
    }

    @Test fun continueOnceAllowanceCoversTheSite() {
        val allowed = setOf(HttpsOnly.siteFor("www.neverssl.com"))
        assertEquals(setOf("neverssl.com"), allowed)
        assertNull(HttpsOnly.upgradeFor("http://neverssl.com/", true, allowed))
        assertNull(HttpsOnly.upgradeFor("http://www.neverssl.com/x", true, allowed))
        assertEquals("https://notneverssl.com/", HttpsOnly.upgradeFor("http://notneverssl.com/", true, allowed))
    }

    @Test fun sites() {
        assertEquals("bbc.co.uk", Sites.registrableDomain("www.bbc.co.uk"))
        assertEquals("example.com", Sites.registrableDomain("a.b.example.com"))
        assertEquals("example.com", Sites.registrableDomain("Example.COM."))
        assertEquals("user.github.io", Sites.registrableDomain("user.github.io"))
        assertEquals("192.168.1.1", Sites.registrableDomain("192.168.1.1"))
        assertEquals("localhost", Sites.registrableDomain("localhost"))
        assertTrue(Sites.sameSite("cdn.example.com", "www.example.com"))
        assertFalse(Sites.sameSite("a.github.io", "b.github.io"))
    }

    @Test fun fallbackErrors() {
        assertTrue(HttpsOnly.isHttpsFallbackError(-6, "net::ERR_CONNECTION_REFUSED"))
        assertTrue(HttpsOnly.isHttpsFallbackError(-11, "net::ERR_SSL_PROTOCOL_ERROR"))
        assertTrue(HttpsOnly.isHttpsFallbackError(-8, "net::ERR_TIMED_OUT"))
        assertFalse(HttpsOnly.isHttpsFallbackError(-2, "net::ERR_NAME_NOT_RESOLVED"))
        assertFalse(HttpsOnly.isHttpsFallbackError(-1, "net::ERR_INTERNET_DISCONNECTED"))
        assertFalse(HttpsOnly.isHttpsFallbackError(-1, "net::ERR_ABORTED"))
    }

    @Test fun normalizeHost() {
        assertEquals("example.com", HttpsOnly.normalizeHost(" Example.COM. "))
        assertEquals("::1", HttpsOnly.normalizeHost("[::1]"))
        assertEquals("", HttpsOnly.normalizeHost(null))
    }
}
