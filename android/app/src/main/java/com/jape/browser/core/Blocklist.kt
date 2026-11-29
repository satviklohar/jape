package com.jape.browser.core

/**
 * Ad & tracker blocking by hostname. A listed domain also blocks its subdomains
 * ("doubleclick.net" blocks "ad.doubleclick.net"). Domains marked third-party-only are blocked only
 * when a page on a different site loads them, so a site's own pages keep working.
 *
 * The bundled list (assets/blocklist.txt) is generated from EasyList + EasyPrivacy by
 * tools/update_blocklist.py. Line format: "example.com" or "example.com 3p"; "#" starts a comment.
 */
class Blocklist private constructor(
    private val everywhere: Set<String>,
    private val thirdPartyOnly: Set<String>,
) {
    val size: Int get() = everywhere.size + thirdPartyOnly.size

    /**
     * True when a request to [requestHost] made by a page on [pageHost] should be blocked.
     * [pageHost] may be null when the page isn't known yet (then third-party-only rules don't apply).
     */
    fun isBlocked(requestHost: String, pageHost: String?): Boolean {
        val host = HttpsOnly.normalizeHost(requestHost)
        if (host.isEmpty()) return false
        var thirdParty: Boolean? = null
        var candidate = host
        while (true) {
            if (candidate in everywhere) return true
            if (candidate in thirdPartyOnly) {
                if (thirdParty == null) thirdParty = !pageHost.isNullOrEmpty() && !Sites.sameSite(host, pageHost)
                if (thirdParty) return true
            }
            val dot = candidate.indexOf('.')
            if (dot < 0) return false
            candidate = candidate.substring(dot + 1)
            if (!candidate.contains('.')) return false // never match a bare TLD
        }
    }

    companion object {
        val EMPTY = Blocklist(emptySet(), emptySet())

        fun parse(lines: Sequence<String>): Blocklist {
            val everywhere = HashSet<String>(100_000)
            val third = HashSet<String>(8_000)
            for (raw in lines) {
                val line = raw.trim()
                if (line.isEmpty() || line.startsWith("#")) continue
                val space = line.indexOf(' ')
                if (space < 0) {
                    everywhere += line.lowercase()
                } else if (line.substring(space + 1).trim() == "3p") {
                    third += line.substring(0, space).lowercase()
                }
            }
            return Blocklist(everywhere, third)
        }

        fun of(everywhere: Collection<String>, thirdPartyOnly: Collection<String> = emptyList()) =
            Blocklist(everywhere.map { it.lowercase() }.toSet(), thirdPartyOnly.map { it.lowercase() }.toSet())
    }
}
