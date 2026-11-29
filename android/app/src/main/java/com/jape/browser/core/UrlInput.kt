package com.jape.browser.core

import java.util.regex.Pattern

/** The search engines offered in Settings — the same list, names and URLs as desktop Jape. */
enum class SearchEngine(val id: String, val label: String, val prefix: String) {
    GOOGLE("google", "Google", "https://www.google.com/search?q="),
    DUCKDUCKGO("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="),
    BING("bing", "Bing", "https://www.bing.com/search?q="),
    BRAVE("brave", "Brave Search", "https://search.brave.com/search?q="),
    ECOSIA("ecosia", "Ecosia", "https://www.ecosia.org/search?q="),
    STARTPAGE("startpage", "Startpage", "https://www.startpage.com/do/search?q="),
    YAHOO("yahoo", "Yahoo", "https://search.yahoo.com/search?p="),
    QWANT("qwant", "Qwant", "https://www.qwant.com/?q="),
    MOJEEK("mojeek", "Mojeek", "https://www.mojeek.com/search?q=");

    companion object {
        fun fromId(id: String?): SearchEngine = entries.firstOrNull { it.id == id } ?: GOOGLE
    }
}

/** "yt lofi beats" searches YouTube. [url] contains `%s` where the encoded query goes. */
data class SearchShortcut(val key: String, val name: String, val url: String)

object Shortcuts {
    /** Built in, identical to desktop Jape. Keywords are distinctive so ordinary searches aren't hijacked. */
    val BUILTIN: List<SearchShortcut> = listOf(
        SearchShortcut("yt", "YouTube", "https://www.youtube.com/results?search_query=%s"),
        SearchShortcut("gh", "GitHub", "https://github.com/search?q=%s"),
        SearchShortcut("wiki", "Wikipedia", "https://en.wikipedia.org/w/index.php?search=%s"),
        SearchShortcut("maps", "Google Maps", "https://www.google.com/maps/search/%s"),
        SearchShortcut("img", "Google Images", "https://www.google.com/search?tbm=isch&q=%s"),
        SearchShortcut("amz", "Amazon", "https://www.amazon.com/s?k=%s"),
        SearchShortcut("reddit", "Reddit", "https://www.reddit.com/search/?q=%s"),
        SearchShortcut("stack", "Stack Overflow", "https://stackoverflow.com/search?q=%s"),
        SearchShortcut("npm", "npm", "https://www.npmjs.com/search?q=%s"),
        SearchShortcut("mdn", "MDN Web Docs", "https://developer.mozilla.org/en-US/search?q=%s"),
        SearchShortcut("tr", "Google Translate", "https://translate.google.com/?sl=auto&tl=en&text=%s&op=translate"),
        SearchShortcut("ddg", "DuckDuckGo", "https://duckduckgo.com/?q=%s"),
    )

    private val KEY = Pattern.compile("^[a-z0-9][a-z0-9-]{0,11}\\z")

    /** A keyword the address bar can recognise: 1–12 lower-case letters, digits or dashes. */
    fun isValidKey(key: String): Boolean = KEY.matcher(key).find()

    /** A search URL template: http(s), with exactly one `%s`, no whitespace. */
    fun isValidTemplate(url: String): Boolean {
        val u = url.trim()
        return (u.startsWith("https://") || u.startsWith("http://")) &&
            u.indexOf("%s") >= 0 && u.indexOf("%s") == u.lastIndexOf("%s") &&
            u.none { it.isWhitespace() } && UrlParts.host(u.replace("%s", "x")).isNotEmpty()
    }

    /** Custom shortcuts win over built-in ones with the same key, like on desktop. */
    fun find(key: String, custom: List<SearchShortcut>): SearchShortcut? =
        custom.firstOrNull { it.key == key } ?: BUILTIN.firstOrNull { it.key == key }
}

/**
 * Turns what someone typed into a URL: a web address, localhost, a search shortcut or a search.
 * This is a line-by-line port of `toUrl` in desktop Jape's src/ui/util.js, including JavaScript's
 * definitions of whitespace, `trim()` and `encodeURIComponent`, so both apps treat input the same.
 */
object UrlInput {
    // JavaScript's \s (WhiteSpace + LineTerminator), which is wider than Java's default \s.
    private const val WS = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"
    // JavaScript's `.` (anything but a line terminator).
    private const val DOT = "[^\\n\\r\\u2028\\u2029]"
    private const val I = Pattern.CASE_INSENSITIVE

    private val WEB_SCHEME = Pattern.compile("^https?://", I)
    private val ABOUT_OR_FILE = Pattern.compile("^(about|file):", I)
    private val LOCAL = Pattern.compile("^(localhost|\\d{1,3}(\\.\\d{1,3}){3})(:\\d+)?(/|\\z)", I)
    private val HAS_SPACE = Pattern.compile("[$WS]")
    private val DOMAIN = Pattern.compile("^[^$WS/]+\\.[a-z]{2,}(:\\d+)?(/$DOT*)?\\z", I)
    private val SHORTCUT = Pattern.compile("^@?([a-z0-9][a-z0-9-]{0,11})[$WS]+($DOT+)\\z", I)
    private val TRIM = Pattern.compile("^[$WS]+|[$WS]+\\z")

    /** JavaScript's String.prototype.trim. */
    fun jsTrim(s: String): String = TRIM.matcher(s).replaceAll("")

    /** The URL to open for [input], or null when it's blank. */
    fun toUrl(input: String?, engine: SearchEngine = SearchEngine.GOOGLE, custom: List<SearchShortcut> = emptyList()): String? {
        val s = jsTrim(input ?: "")
        if (s.isEmpty()) return null
        if (WEB_SCHEME.matcher(s).find() || ABOUT_OR_FILE.matcher(s).find()) return s
        if (LOCAL.matcher(s).find()) return "http://$s"
        if (!HAS_SPACE.matcher(s).find() && DOMAIN.matcher(s).find()) return "https://$s"
        return shortcutUrl(s, custom) ?: searchUrl(s, engine)
    }

    /** "yt cats" → the YouTube search URL; null when the input doesn't start with a shortcut. */
    fun shortcutUrl(input: String, custom: List<SearchShortcut> = emptyList()): String? {
        val m = matchShortcut(input, custom) ?: return null
        return m.first.url.replaceFirst("%s", encodeURIComponent(m.second))
    }

    /** The shortcut [input] starts with and the query after it, if any. */
    fun matchShortcut(input: String, custom: List<SearchShortcut> = emptyList()): Pair<SearchShortcut, String>? {
        val m = SHORTCUT.matcher(input)
        if (!m.find()) return null
        val key = m.group(1)!!.lowercase()
        val sc = Shortcuts.find(key, custom) ?: return null
        return sc to jsTrim(m.group(2)!!)
    }

    fun searchUrl(query: String, engine: SearchEngine = SearchEngine.GOOGLE): String = engine.prefix + encodeURIComponent(query)

    /** True when [input] would be opened as an address rather than searched for. */
    fun looksLikeUrl(input: String): Boolean {
        val url = toUrl(input) ?: return false
        return !url.startsWith(SearchEngine.GOOGLE.prefix)
    }

    /** JavaScript's encodeURIComponent (UTF-8; lone surrogates become U+FFFD instead of throwing). */
    fun encodeURIComponent(s: String): String {
        val out = StringBuilder(s.length + 16)
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xff
            if (c < 0x80 && isUnreserved(c.toChar())) {
                out.append(c.toChar())
            } else {
                out.append('%').append(HEX[c shr 4]).append(HEX[c and 0xf])
            }
        }
        return out.toString()
    }

    private const val HEX = "0123456789ABCDEF"
    private fun isUnreserved(c: Char) =
        c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "-_.!~*'()"
}

/** Small, dependency-free URL helpers (java.net.URI rejects many real-world URLs). */
object UrlParts {
    private val AUTHORITY = Pattern.compile("^([a-zA-Z][a-zA-Z0-9+.-]*):(//)?([^/?#]*)")

    fun scheme(url: String): String {
        val m = AUTHORITY.matcher(url.trim())
        return if (m.find()) m.group(1)!!.lowercase() else ""
    }

    /** Lower-case host without port, userinfo or IPv6 brackets; "" when there is none. */
    fun host(url: String): String {
        val m = AUTHORITY.matcher(url.trim())
        if (!m.find() || m.group(2) == null) return ""
        var auth = m.group(3)!!
        auth = auth.substringAfterLast('@')
        val host = if (auth.startsWith("[")) {
            auth.substringAfter('[').substringBefore(']')
        } else {
            auth.substringBefore(':')
        }
        return HttpsOnly.normalizeHost(host)
    }

    /** "www.example.com" → "example.com", for display. */
    fun displayHost(url: String): String = host(url).removePrefix("www.")

    fun isWeb(url: String?): Boolean = url != null && (scheme(url) == "http" || scheme(url) == "https")

    /** A short, readable form of a URL for the address bar: host + path, without "https://www.". */
    fun pretty(url: String): String {
        val s = url.trim()
        if (!isWeb(s)) return s
        val rest = s.substringAfter("://").removePrefix("www.")
        return rest.removeSuffix("/")
    }
}
