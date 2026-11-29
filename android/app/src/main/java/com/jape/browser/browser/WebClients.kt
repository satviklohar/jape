package com.jape.browser.browser

import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Message
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.createBitmap
import com.jape.browser.core.HttpsOnly
import com.jape.browser.core.UrlParts
import java.io.ByteArrayInputStream

/** Navigation, security and blocking for one tab's WebView. */
class JapeWebViewClient(private val c: BrowserController, private val tab: BrowserTab) : WebViewClient() {

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url.toString()
        val scheme = request.url.scheme?.lowercase() ?: return true
        if (!request.isForMainFrame) {
            // Frames may navigate on the web, never to apps or local files.
            return scheme != "http" && scheme != "https" && scheme != "about" && scheme != "data" && scheme != "blob"
        }
        when (scheme) {
            "https" -> {
                tab.loadingUrl = url
                return false
            }
            "http" -> {
                val upgraded = HttpsOnly.upgradeFor(url, c.prefs.httpsOnly, tab.httpAllowedSites)
                if (upgraded == null) {
                    tab.loadingUrl = url
                    return false
                }
                val host = UrlParts.host(url)
                val alreadyTried = tab.upgradedFrom?.let { UrlParts.host(it) == host } == true
                if (request.isRedirect && alreadyTried) {
                    // The https:// site redirects back to http://: it doesn't really support https.
                    view.stopLoading()
                    tab.loading = false
                    tab.interstitial = Interstitial.HttpsUnavailable(url, host)
                    return true
                }
                tab.upgradedFrom = url
                tab.loadingUrl = upgraded
                view.loadUrl(upgraded)
                return true
            }
            "about", "data", "javascript" -> return false
            "blob" -> return false
            "file", "content" -> {
                c.message("For your security, Jape doesn't open files from your phone's storage.")
                return true
            }
            else -> {
                // tel:, mailto:, intent://, market:// … ask before leaving the browser. Without a tap
                // (a page redirecting by itself) only ask if the page is still loading, as links
                // inside apps' sign-in flows do; never let pages launch apps silently.
                if (request.hasGesture() || tab.loading) c.askToOpenExternally(tab, url)
                return true
            }
        }
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        c.onPageCommitted(tab, url)
        if (favicon != null) tab.favicon = favicon.asImageBitmap()
    }

    override fun onPageFinished(view: WebView, url: String) {
        c.onPageFinished(tab)
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
        if (!isReload) c.onHistoryUpdated(tab, url) else c.updateNavState(tab)
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        if (request.isForMainFrame || !tab.adBlockActive) return null
        val host = request.url.host ?: return null
        if (!c.app.blocklist.isBlocked(host, tab.pageHost)) return null
        c.onBlocked(tab)
        return WebResourceResponse("text/plain", "utf-8", 403, "Blocked by Jape", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (!request.isForMainFrame) return
        val code = error.errorCode
        val desc = error.description?.toString() ?: ""
        if (desc.contains("ERR_ABORTED") || code == ERROR_UNSUPPORTED_SCHEME) return
        val url = request.url.toString()
        val host = request.url.host ?: ""
        tab.loading = false
        val upgraded = tab.upgradedFrom
        if (upgraded != null && UrlParts.host(upgraded) == host && HttpsOnly.isHttpsFallbackError(code, desc)) {
            tab.interstitial = Interstitial.HttpsUnavailable(upgraded, host)
            return
        }
        tab.interstitial = Interstitial.LoadError(url, errorTitle(code, desc), errorDetail(code, desc, host))
    }

    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
        // Never proceed: certificate errors have no bypass in Jape.
        handler.cancel()
        val url = error.url ?: return
        val host = UrlParts.host(url)
        val isMainFrame = url == tab.loadingUrl || (host.isNotEmpty() && host == UrlParts.host(tab.loadingUrl) && tab.loading)
        if (!isMainFrame) return
        tab.loading = false
        val upgraded = tab.upgradedFrom
        if (upgraded != null && UrlParts.host(upgraded) == host) {
            tab.interstitial = Interstitial.HttpsUnavailable(upgraded, host)
            return
        }
        tab.interstitial = Interstitial.CertificateError(url, host, certificateReason(error))
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        c.onRendererGone(tab)
        return true
    }

    private fun errorTitle(code: Int, desc: String): String = when {
        desc.contains("INTERNET_DISCONNECTED") -> "You're offline"
        code == ERROR_HOST_LOOKUP || desc.contains("NAME_NOT_RESOLVED") -> "Site not found"
        code == ERROR_TIMEOUT || desc.contains("TIMED_OUT") -> "The site took too long to respond"
        code == ERROR_CONNECT || desc.contains("CONNECTION_REFUSED") -> "The site refused to connect"
        code == ERROR_FAILED_SSL_HANDSHAKE -> "A secure connection couldn't be made"
        code == ERROR_TOO_MANY_REQUESTS -> "Too many requests"
        else -> "This page couldn't be loaded"
    }

    private fun errorDetail(code: Int, desc: String, host: String): String = when {
        desc.contains("INTERNET_DISCONNECTED") -> "Check your Wi-Fi or mobile data, then try again."
        code == ERROR_HOST_LOOKUP || desc.contains("NAME_NOT_RESOLVED") ->
            "Jape couldn't find $host. Check the address for typos, or check your connection."
        code == ERROR_FAILED_SSL_HANDSHAKE -> "$host uses an unsupported or misconfigured security protocol."
        else -> "$host didn't respond as expected. Try again in a moment." + if (desc.isNotEmpty()) " ($desc)" else ""
    }

    private fun certificateReason(error: SslError): String = when (error.primaryError) {
        SslError.SSL_EXPIRED -> "The site's security certificate has expired."
        SslError.SSL_NOTYETVALID -> "The site's security certificate isn't valid yet. Check that your phone's date and time are right."
        SslError.SSL_DATE_INVALID -> "The site's security certificate has an invalid date. Check that your phone's date and time are right."
        SslError.SSL_IDMISMATCH -> "The site's security certificate is for a different website."
        SslError.SSL_UNTRUSTED -> "The site's security certificate was issued by an authority your phone doesn't trust."
        else -> "The site's security certificate isn't valid."
    }
}

/** Page UI requests for one tab: progress, titles, new windows, permissions, uploads, fullscreen. */
class JapeChromeClient(private val c: BrowserController, private val tab: BrowserTab) : WebChromeClient() {

    override fun onProgressChanged(view: WebView, newProgress: Int) {
        tab.progress = newProgress
        if (newProgress >= 100) tab.loading = false
    }

    override fun onReceivedTitle(view: WebView, title: String?) {
        if (!title.isNullOrBlank()) c.onTitle(tab, title)
    }

    override fun onReceivedIcon(view: WebView, icon: Bitmap?) {
        if (icon != null) tab.favicon = icon.asImageBitmap()
    }

    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
        if (!isUserGesture) {
            c.message("Pop-up blocked")
            return false
        }
        val newTab = c.newTab(private = tab.isPrivate, openerId = tab.id)
        val wv = c.ensureWebView(newTab) ?: return false
        newTab.onStartPage = false
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        transport.webView = wv
        resultMsg.sendToTarget()
        return true
    }

    override fun onCloseWindow(window: WebView) {
        if (c.tabs.contains(tab)) c.closeTab(tab)
    }

    override fun onPermissionRequest(request: PermissionRequest) {
        val kinds = request.resources.mapNotNull { PermissionKind.fromWebResource(it) }.distinct()
        if (kinds.isEmpty() || kinds.size != request.resources.size) {
            request.deny()
            return
        }
        c.requestPermission(tab, originOf(request.origin.toString()), kinds, request) { allow ->
            if (allow) request.grant(kinds.mapNotNull { it.webResource }.toTypedArray()) else request.deny()
        }
    }

    override fun onPermissionRequestCanceled(request: PermissionRequest) {
        c.cancelPermissionPrompt(request)
    }

    override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
        c.requestPermission(tab, originOf(origin), listOf(PermissionKind.LOCATION), callback) { allow ->
            callback.invoke(origin, allow, false)
        }
    }

    override fun onGeolocationPermissionsHidePrompt() {
        val d = c.dialog
        if (d is BrowserDialog.Permission && d.kinds == listOf(PermissionKind.LOCATION)) c.dialog = null
    }

    override fun onShowFileChooser(webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, fileChooserParams: FileChooserParams): Boolean =
        c.showFileChooser(filePathCallback, fileChooserParams)

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        c.enterFullscreen(view, callback)
    }

    override fun onHideCustomView() {
        c.onFullscreenHidden()
    }

    override fun getDefaultVideoPoster(): Bitmap? =
        // A transparent poster instead of WebView's grey play button.
        createBitmap(1, 1)
}
