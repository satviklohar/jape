package com.jape.browser.browser

import android.webkit.WebView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap

/** Something shown in place of the page: Jape's own warning and error screens. */
sealed interface Interstitial {
    /** HTTPS-Only: the https:// version of [httpUrl] didn't work. */
    data class HttpsUnavailable(val httpUrl: String, val host: String) : Interstitial

    /** The site's certificate isn't valid. There's deliberately no way past this. */
    data class CertificateError(val url: String, val host: String, val reason: String) : Interstitial

    data class LoadError(val url: String, val title: String, val detail: String) : Interstitial

    /** The page's renderer process stopped (out of memory or crashed). */
    data class Crashed(val url: String) : Interstitial
}

/** One tab. Fields read by the UI are Compose state; the WebView is created when first needed. */
class BrowserTab(
    val id: String,
    val isPrivate: Boolean,
    url: String = "",
    title: String = "",
    /** The tab that opened this one (link with target=_blank), so Back can return to it. */
    val openerId: String? = null,
) {
    /** The page's address; "" while the tab shows the start page. */
    var url by mutableStateOf(url)
    var title by mutableStateOf(title)
    var progress by mutableIntStateOf(100)
    var loading by mutableStateOf(false)
    var canGoBack by mutableStateOf(false)
    var canGoForward by mutableStateOf(false)
    var favicon by mutableStateOf<ImageBitmap?>(null)
    var thumbnail by mutableStateOf<ImageBitmap?>(null)
    var blockedCount by mutableIntStateOf(0)
    var desktopMode by mutableStateOf(false)
    var interstitial by mutableStateOf<Interstitial?>(null)
    var bookmarked by mutableStateOf(false)
    /** The tab group (normal tabs only); "" when the tab isn't in one. */
    var group by mutableStateOf("")
    /** True until the first navigation, and again never: new tabs show Jape's start page. */
    var onStartPage by mutableStateOf(url.isEmpty())

    /** Compose state so the page area re-attaches when a WebView is created or discarded. */
    var webView by mutableStateOf<WebView?>(null)
    var lastUsed: Long = System.currentTimeMillis()

    // Read from WebView's network thread in shouldInterceptRequest.
    @Volatile var pageHost: String = ""
    @Volatile var adBlockActive: Boolean = true

    /** The main-frame URL being loaded, to tell a page's certificate error from a subresource's. */
    @Volatile var loadingUrl: String = ""

    /** The http:// URL Jape upgraded to https:// for the load in progress (HTTPS-Only). */
    var upgradedFrom: String? = null

    /** Sites the user chose "Continue to HTTP site" for, in this tab only. */
    val httpAllowedSites = mutableSetOf<String>()

    val isSecure: Boolean get() = url.startsWith("https://", ignoreCase = true)
    val isWeb: Boolean get() = url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)
}
