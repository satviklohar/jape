package com.jape.browser.core

/**
 * User-agent strings built from the system WebView's default. Jape is a full browser, not a web
 * view embedded in another app, so it drops WebView's "; wv" and "Version/4.0" markers (sites use
 * them to switch to cut-down "in-app browser" pages) and otherwise reports what Chrome does.
 */
object UserAgents {
    private val WV = Regex(";\\s*wv\\)")
    private val VERSION = Regex("\\s*Version/4\\.0")
    private val PLATFORM = Regex("\\(Linux; Android[^)]*\\)")

    fun mobile(defaultUa: String): String = defaultUa.replace(WV, ")").replace(VERSION, "").replace(Regex("\\s{2,}"), " ").trim()

    /** "Desktop site": a Linux desktop Chrome UA with the same Chrome version. */
    fun desktop(defaultUa: String): String =
        mobile(defaultUa).replace(PLATFORM, "(X11; Linux x86_64)").replace(" Mobile Safari/", " Safari/").replace(" Mobile ", " ")

    /** Client-hint brands to keep: everything except WebView's own "Android WebView". */
    fun keepBrand(brand: String): Boolean = !brand.contains("WebView", ignoreCase = true)
}
