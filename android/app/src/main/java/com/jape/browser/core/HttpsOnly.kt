package com.jape.browser.core

/**
 * HTTPS-Only mode: which http:// addresses get upgraded and when a failed https:// attempt means
 * "this site doesn't do https". Same rules as desktop Jape (src/security/https-rules.ts), except
 * that "Continue to HTTP" is allowed once per site for the current tab instead of saved forever.
 */
object HttpsOnly {
    /** Lower-case, without a trailing dot or IPv6 brackets: "Example.COM." → "example.com". */
    fun normalizeHost(host: String?): String {
        var h = (host ?: "").trim().lowercase()
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length - 1)
        return h.trimEnd('.')
    }

    private val LOCAL_SUFFIXES = listOf(".localhost", ".local", ".internal", ".lan", ".home.arpa")
    private val IPV4 = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")

    fun ipv4(host: String): IntArray? {
        val m = IPV4.matchEntire(host) ?: return null
        val parts = m.groupValues.drop(1).map { it.toInt() }
        return if (parts.all { it <= 255 }) parts.toIntArray() else null
    }

    /**
     * True for addresses on this device or the local network, where https:// usually isn't set up
     * and can't be: localhost, loopback, private and link-local ranges, single-label intranet names
     * and local-only domains (.local, .localhost, .internal, .lan, .home.arpa).
     */
    fun isLocalOrPrivateHost(rawHost: String): Boolean {
        val host = normalizeHost(rawHost)
        if (host.isEmpty()) return true
        if (host == "localhost" || LOCAL_SUFFIXES.any { host.endsWith(it) }) return true
        val v4 = ipv4(host)
        if (v4 != null) {
            val a = v4[0]
            val b = v4[1]
            return a == 127 || a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) ||
                (a == 169 && b == 254) || (a == 100 && b in 64..127) || a == 0
        }
        if (host.contains(':')) {
            if (host == "::1" || host == "::") return true
            if (Regex("^f[cd][0-9a-f]{2}:").containsMatchIn(host) || Regex("^fe[89ab][0-9a-f]:").containsMatchIn(host)) return true
            val mapped = Regex("^::ffff:(\\d+\\.\\d+\\.\\d+\\.\\d+)$").find(host)
            return mapped != null && isLocalOrPrivateHost(mapped.groupValues[1])
        }
        return !host.contains('.')
    }

    /** An allowance for example.com also covers www.example.com and other subdomains. */
    fun isAllowed(host: String, allowedSites: Collection<String>): Boolean {
        val h = normalizeHost(host)
        return allowedSites.any { h == it || h.endsWith(".$it") }
    }

    /** The site an allowance is stored for: the registrable domain, or the host itself for IPs. */
    fun siteFor(host: String): String = Sites.registrableDomain(host)

    /** The https:// form of an http:// URL (same host, path and query; port 80 dropped), or null. */
    fun httpsUrl(url: String): String? {
        if (!url.regionMatches(0, "http://", 0, 7, ignoreCase = true)) return null
        val rest = url.substring(7)
        val authEnd = rest.indexOfAny(charArrayOf('/', '?', '#')).let { if (it < 0) rest.length else it }
        var authority = rest.substring(0, authEnd)
        if (authority.endsWith(":80")) authority = authority.removeSuffix(":80")
        if (authority.isEmpty()) return null
        return "https://" + authority + rest.substring(authEnd)
    }

    /**
     * The URL to load instead of [url] when HTTPS-Only mode is on, or null to load [url] as it is
     * (mode off, not http://, a local address, or the user chose "Continue to HTTP" for the site).
     */
    fun upgradeFor(url: String, enabled: Boolean, allowedSites: Collection<String> = emptyList()): String? {
        if (!enabled || !url.regionMatches(0, "http://", 0, 7, ignoreCase = true)) return null
        val host = UrlParts.host(url)
        if (host.isEmpty() || isLocalOrPrivateHost(host) || isAllowed(host, allowedSites)) return null
        return httpsUrl(url)
    }

    /**
     * True when a failed main-frame https:// load means "this site doesn't do https" (refused,
     * certificate, TLS, reset…). Offline, DNS failures and aborted loads would fail over http:// too,
     * so they show the normal error page instead. [errorCode] is a WebViewClient.ERROR_* value and
     * [description] Chromium's "net::ERR_…" text.
     */
    fun isHttpsFallbackError(errorCode: Int, description: String?): Boolean {
        if (errorCode == ERROR_HOST_LOOKUP) return false
        val d = description ?: ""
        return NOT_HTTPS_SPECIFIC.none { d.contains(it) }
    }

    /** WebViewClient.ERROR_HOST_LOOKUP (kept here so this file has no Android dependency). */
    const val ERROR_HOST_LOOKUP = -2

    private val NOT_HTTPS_SPECIFIC = listOf(
        "ERR_ABORTED", "ERR_NETWORK_CHANGED", "ERR_NAME_NOT_RESOLVED", "ERR_INTERNET_DISCONNECTED",
        "ERR_NAME_RESOLUTION_FAILED", "ERR_ADDRESS_UNREACHABLE", "ERR_NETWORK_ACCESS_DENIED",
    )
}

/** Site = registrable domain (eTLD+1), approximated with the common multi-part public suffixes. */
object Sites {
    // Second-level public suffixes in wide use. A full Public Suffix List isn't bundled; for other
    // suffixes the last two labels are used, which errs towards treating more hosts as one site.
    private val MULTI_PART = setOf(
        "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk", "nhs.uk",
        "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au",
        "co.nz", "org.nz", "net.nz", "govt.nz", "ac.nz",
        "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "gr.jp",
        "co.kr", "or.kr", "go.kr", "ac.kr",
        "com.br", "net.br", "org.br", "gov.br", "com.mx", "org.mx", "gob.mx", "com.ar", "com.co", "com.pe", "com.ve", "com.ec", "com.uy",
        "co.in", "net.in", "org.in", "gov.in", "ac.in", "firm.in", "gen.in", "ind.in",
        "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "com.hk", "org.hk", "edu.hk", "gov.hk", "com.tw", "org.tw", "edu.tw",
        "com.sg", "edu.sg", "gov.sg", "org.sg", "com.my", "org.my", "gov.my", "com.ph", "com.vn", "co.th", "or.th", "ac.th", "go.th", "co.id", "or.id", "ac.id", "go.id",
        "com.pk", "com.bd", "com.np", "com.lk", "com.sa", "com.eg", "com.ng", "com.gh", "com.tr", "gov.tr", "edu.tr", "org.tr", "com.ua", "co.il", "org.il", "ac.il", "gov.il",
        "co.za", "org.za", "gov.za", "ac.za", "co.ke", "or.ke", "co.tz", "co.ug",
        "com.pl", "net.pl", "org.pl", "co.at", "or.at", "com.es", "com.pt", "com.gr", "com.cy", "com.mt", "co.hu",
        "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app", "netlify.app", "herokuapp.com", "web.app", "firebaseapp.com",
        "appspot.com", "blogspot.com", "azurewebsites.net", "cloudfront.net", "s3.amazonaws.com", "fly.dev", "onrender.com", "glitch.me",
    )

    fun registrableDomain(rawHost: String): String {
        val host = HttpsOnly.normalizeHost(rawHost)
        if (host.isEmpty() || HttpsOnly.ipv4(host) != null || host.contains(':')) return host
        val labels = host.split('.')
        if (labels.size <= 2) return host
        val lastTwo = labels.takeLast(2).joinToString(".")
        val lastThree = labels.takeLast(3).joinToString(".")
        return when {
            labels.size >= 4 && labels.takeLast(3).joinToString(".") in MULTI_PART -> labels.takeLast(4).joinToString(".")
            lastTwo in MULTI_PART -> lastThree
            else -> lastTwo
        }
    }

    fun sameSite(a: String, b: String): Boolean = registrableDomain(a) == registrableDomain(b)
}
