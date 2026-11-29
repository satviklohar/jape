package com.jape.browser.core

/** One row under the address bar. */
data class Suggestion(val kind: Kind, val title: String, val subtitle: String, val url: String) {
    enum class Kind { SHORTCUT, GO, SEARCH, BOOKMARK, HISTORY }
}

object Suggestions {
    /**
     * The rows that come from the text itself, best first: the search shortcut it starts with
     * ("yt cats" → YouTube), the address it looks like, and a search with the chosen engine.
     */
    fun primary(input: String, engine: SearchEngine, custom: List<SearchShortcut>): List<Suggestion> {
        val text = UrlInput.jsTrim(input)
        if (text.isEmpty()) return emptyList()
        val out = mutableListOf<Suggestion>()
        val shortcut = UrlInput.matchShortcut(text, custom)
        if (shortcut != null) {
            out += Suggestion(
                Suggestion.Kind.SHORTCUT, "Search ${shortcut.first.name} for “${shortcut.second}”",
                "Shortcut “${shortcut.first.key}”", UrlInput.shortcutUrl(text, custom)!!,
            )
        }
        val url = UrlInput.toUrl(text, engine, custom)!!
        val isAddress = shortcut == null && !url.startsWith(engine.prefix)
        if (isAddress) out += Suggestion(Suggestion.Kind.GO, UrlParts.pretty(url), "Go to address", url)
        out += Suggestion(Suggestion.Kind.SEARCH, text, "Search with ${engine.label}", UrlInput.searchUrl(text, engine))
        return out
    }

    /** Bookmarks first, then history, without repeating a URL; at most [limit] rows. */
    fun merge(bookmarks: List<Pair<String, String>>, history: List<Pair<String, String>>, limit: Int = 8): List<Suggestion> {
        val seen = HashSet<String>()
        val out = mutableListOf<Suggestion>()
        for ((url, title) in bookmarks) if (seen.add(url)) out += Suggestion(Suggestion.Kind.BOOKMARK, title.ifBlank { UrlParts.pretty(url) }, UrlParts.pretty(url), url)
        for ((url, title) in history) if (seen.add(url)) out += Suggestion(Suggestion.Kind.HISTORY, title.ifBlank { UrlParts.pretty(url) }, UrlParts.pretty(url), url)
        return out.take(limit)
    }
}
