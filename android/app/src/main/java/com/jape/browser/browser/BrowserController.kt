package com.jape.browser.browser

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Rect
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.lifecycle.lifecycleScope
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.jape.browser.MainActivity
import com.jape.browser.core.HttpsOnly
import com.jape.browser.core.Prefs
import com.jape.browser.core.Sites
import com.jape.browser.core.UrlInput
import com.jape.browser.core.UrlParts
import com.jape.browser.core.UserAgents
import com.jape.browser.data.SavedTab
import com.jape.browser.data.SitePermission
import com.jape.browser.japeApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.jape.browser.core.TabInfo
import com.jape.browser.core.TabLogic
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/**
 * The browser: tabs and their WebViews, navigation, and everything the UI shows. Lives as long as
 * MainActivity (which handles configuration changes itself, so it isn't recreated on rotation).
 */
class BrowserController(val activity: MainActivity) {
    val app = activity.japeApp
    private val main = Handler(Looper.getMainLooper())
    val profiles = PrivateProfiles()

    var prefs by mutableStateOf(app.settings.current)
        private set

    val tabs = mutableStateListOf<BrowserTab>()
    var currentId by mutableStateOf<String?>(null)
        private set
    val current: BrowserTab? get() = tabs.firstOrNull { it.id == currentId }

    var showSwitcher by mutableStateOf(false)
    var switcherPrivate by mutableStateOf(false)
    /** The group the tab switcher is showing; "" shows every tab. */
    var switcherGroup by mutableStateOf("")
    val screens = mutableStateListOf<Screen>()
    var dialog by mutableStateOf<BrowserDialog?>(null)
    var editing by mutableStateOf(false)
    var find by mutableStateOf<FindState?>(null)
    var fullscreenView by mutableStateOf<View?>(null)
        private set
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    val snackbar = SnackbarHostState()

    /** Blocked-request count not yet written to settings (saved in batches). */
    private val unsavedBlocked = AtomicLong(0)
    private var saveTabsJob: Job? = null
    private val privateDecisions = mutableMapOf<String, Boolean>()
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    val webViewVersion: String? by lazy {
        try {
            WebViewCompat.getCurrentWebViewPackage(activity)?.versionName
        } catch (e: Exception) {
            null
        }
    }
    private val defaultUa: String by lazy {
        try {
            WebSettings.getDefaultUserAgent(activity)
        } catch (e: Exception) {
            ""
        }
    }

    // ---------------------------------------------------------------- start-up

    fun start(launchIntent: Intent?) {
        profiles.deleteLeftovers()
        val restoreUrl = urlFromIntent(launchIntent)
        if (prefs.restoreTabs) {
            app.io.launch {
                val saved = app.savedTabs.loadAll()
                withContext(Dispatchers.Main) {
                    restore(saved)
                    if (restoreUrl != null) newTab(restoreUrl) else if (tabs.isEmpty()) newTab()
                }
            }
        } else {
            app.io.launch { app.savedTabs.clear() }
            if (restoreUrl != null) newTab(restoreUrl) else newTab()
        }
    }

    private fun restore(saved: List<SavedTab>) {
        if (saved.isEmpty()) return
        for (s in saved) tabs += BrowserTab(s.id, isPrivate = false, url = s.url, title = s.title).also { it.group = TabLogic.cleanGroupName(s.group) }
        val selected = saved.firstOrNull { it.selected } ?: saved.last()
        tabs.firstOrNull { it.id == selected.id }?.let { select(it) }
        app.io.launch {
            for (t in tabs.toList()) {
                val f = thumbFile(t.id)
                if (f.isFile) {
                    val bmp = BitmapFactory.decodeFile(f.path) ?: continue
                    withContext(Dispatchers.Main) { t.thumbnail = bmp.asImageBitmap() }
                }
            }
        }
    }

    fun onNewIntent(intent: Intent?) {
        val url = urlFromIntent(intent) ?: return
        showSwitcher = false
        screens.clear()
        dialog = null
        newTab(url)
    }

    /** The page to open for a VIEW, WEB_SEARCH, SEND or PROCESS_TEXT intent, if any. */
    private fun urlFromIntent(intent: Intent?): String? {
        intent ?: return null
        val text = when (intent.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_WEB_SEARCH -> intent.getStringExtra("query")
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_PROCESS_TEXT -> intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
            else -> null
        } ?: return null
        if (intent.action == Intent.ACTION_VIEW) {
            return text.takeIf { UrlParts.isWeb(it) }
        }
        // Shared text may contain a link among other words: open the link if there is exactly one.
        val links = Regex("https?://\\S+").findAll(text).map { it.value }.toList()
        val input = if (links.size == 1) links[0] else text.take(500)
        return UrlInput.toUrl(input, prefs.searchEngine, prefs.customShortcuts)
    }

    // ---------------------------------------------------------------- tabs

    fun newTab(url: String? = null, private: Boolean = false, openerId: String? = null, select: Boolean = true, group: String? = null): BrowserTab {
        val tab = BrowserTab(UUID.randomUUID().toString(), private, openerId = openerId)
        // A link opened from a grouped tab stays in that group.
        if (!private) tab.group = group ?: openerId?.let { id -> tabs.firstOrNull { it.id == id }?.group } ?: ""
        val index = openerId?.let { id -> tabs.indexOfFirst { it.id == id }.takeIf { it >= 0 }?.plus(1) } ?: tabs.size
        tabs.add(index, tab)
        if (select) select(tab)
        if (url != null) load(tab, url)
        scheduleSaveTabs()
        return tab
    }

    fun select(tab: BrowserTab) {
        val old = current
        if (old?.id != tab.id) {
            old?.webView?.onPause()
            find?.let { closeFind() }
        }
        currentId = tab.id
        tab.lastUsed = System.currentTimeMillis()
        editing = false
        val wv = tab.webView
        if (wv == null && !tab.onStartPage && tab.url.isNotEmpty() && tab.interstitial == null) {
            load(tab, tab.url) // was restored or discarded: load it now
        } else {
            wv?.onResume()
        }
        applyCookiePolicy()
        trimLiveWebViews()
        refreshBookmarked(tab)
        scheduleSaveTabs()
    }

    /** Closes [tab]; a normal tab can be brought back with the "Undo" in the message that follows. */
    fun closeTab(tab: BrowserTab, undoable: Boolean = false) {
        val index = tabs.indexOfFirst { it.id == tab.id }
        if (index < 0) return
        if (undoable && !tab.isPrivate) {
            val closed = ClosedTab(tab.id, if (tab.onStartPage) "" else tab.url, tab.title, tab.group, tab.thumbnail, index, tab.id == currentId)
            message("Tab closed", action = "Undo") { reopen(closed) }
        }
        val wasCurrent = tab.id == currentId
        tabs.removeAt(index)
        destroyWebView(tab)
        if (!tab.isPrivate) app.io.launch { thumbFile(tab.id).delete() }
        if (tab.isPrivate && tabs.none { it.isPrivate }) endPrivateSession()
        if (wasCurrent) {
            val opener = tab.openerId?.let { id -> tabs.firstOrNull { it.id == id && it.isPrivate == tab.isPrivate } }
            val sameKind = tabs.withIndex().filter { it.value.isPrivate == tab.isPrivate }
            val next = opener
                ?: sameKind.firstOrNull { it.index >= index }?.value
                ?: sameKind.lastOrNull()?.value
                ?: tabs.lastOrNull()
            if (next != null) select(next) else newTab()
        }
        scheduleSaveTabs()
    }

    private data class ClosedTab(
        val id: String, val url: String, val title: String, val group: String,
        val thumbnail: ImageBitmap?, val index: Int, val wasCurrent: Boolean,
    )

    private fun reopen(c: ClosedTab) {
        if (tabs.any { it.id == c.id }) return
        val tab = BrowserTab(c.id, isPrivate = false, url = c.url, title = c.title)
        tab.group = c.group
        tab.thumbnail = c.thumbnail
        tabs.add(c.index.coerceIn(0, tabs.size), tab)
        // Closing the last tab opened an empty one in its place; it isn't needed any more.
        val others = tabs.filter { it.id != tab.id && !it.isPrivate }
        if (others.size == 1 && others[0].onStartPage && others[0].webView == null) tabs.remove(others[0])
        if (c.wasCurrent || !showSwitcher || current == null) select(tab)
        scheduleSaveTabs()
    }

    /** The next (+1) or previous (-1) tab, staying among normal or among private tabs. */
    fun switchRelative(delta: Int): Boolean {
        val cur = current ?: return false
        val ids = tabs.filter { it.isPrivate == cur.isPrivate }.map { it.id }
        val nextId = TabLogic.neighbor(ids, cur.id, delta) ?: return false
        captureThumbnail(cur)
        tabs.firstOrNull { it.id == nextId }?.let { select(it) }
        return true
    }

    /** Group names of the open normal tabs, in order. */
    fun groupNames(): List<String> = TabLogic.groups(tabs.filter { !it.isPrivate }.map { TabInfo(it.id, it.title, it.url, it.group) })

    fun moveToGroup(tab: BrowserTab, name: String) {
        if (tab.isPrivate) return
        tab.group = TabLogic.cleanGroupName(name)
        if (switcherGroup.isNotEmpty() && switcherGroup !in groupNames()) switcherGroup = ""
        scheduleSaveTabs()
    }

    /** Takes every tab out of [name] (the tabs stay open). */
    fun ungroup(name: String) {
        tabs.filter { it.group == name }.forEach { it.group = "" }
        if (switcherGroup == name) switcherGroup = ""
        scheduleSaveTabs()
    }

    /** Opens Google's sign-in page, so the user's Google account is signed in inside Jape. */
    fun signInToGoogle() {
        showSwitcher = false
        screens.clear()
        newTab(GOOGLE_SIGN_IN_URL)
    }

    fun finishSetup() = updatePrefs { it.copy(setupDone = true) }

    fun closeAll(private: Boolean) {
        tabs.filter { it.isPrivate == private }.forEach { t ->
            tabs.remove(t)
            destroyWebView(t)
            if (!t.isPrivate) app.io.launch { thumbFile(t.id).delete() }
        }
        if (private) endPrivateSession()
        if (current == null) {
            val other = tabs.lastOrNull()
            if (other != null) select(other) else newTab()
        }
        scheduleSaveTabs()
    }

    private fun endPrivateSession() {
        privateDecisions.clear()
        profiles.endSession()
        applyCookiePolicy()
    }

    /** Keeps at most [MAX_LIVE_WEBVIEWS] WebViews in memory; others reload when selected again. */
    private fun trimLiveWebViews() {
        val live = tabs.filter { it.webView != null && it.id != currentId }.sortedBy { it.lastUsed }
        val excess = live.size - (MAX_LIVE_WEBVIEWS - 1)
        if (excess > 0) live.take(excess).forEach { destroyWebView(it) }
    }

    private fun destroyWebView(tab: BrowserTab) {
        val wv = tab.webView ?: return
        tab.webView = null
        (wv.parent as? ViewGroup)?.removeView(wv)
        wv.stopLoading()
        wv.setDownloadListener(null)
        wv.destroy()
    }

    fun scheduleSaveTabs() {
        saveTabsJob?.cancel()
        saveTabsJob = activity.lifecycleScope.launch {
            delay(400)
            saveTabsNow()
        }
    }

    private fun saveTabsNow() {
        val selectedId = currentId
        val snapshot = tabs.filter { !it.isPrivate }.map {
            SavedTab(it.id, if (it.onStartPage) "" else it.url, it.title, 0, it.id == selectedId, it.group)
        }
        val keep = prefs.restoreTabs
        app.io.launch { if (keep) app.savedTabs.saveAll(snapshot) else app.savedTabs.clear() }
    }

    // ---------------------------------------------------------------- WebViews

    fun ensureWebView(tab: BrowserTab): WebView? {
        tab.webView?.let { return it }
        val wv = try {
            WebView(activity)
        } catch (e: Exception) {
            // Android System WebView is missing, disabled or being updated.
            tab.interstitial = Interstitial.LoadError(
                tab.url, "Android System WebView isn't available",
                "Jape shows web pages with Android System WebView. Make sure it's installed and enabled in Settings → Apps, or update it from Google Play, then try again.",
            )
            return null
        }
        if (tab.isPrivate) profiles.attach(wv)
        configure(wv, tab)
        tab.webView = wv
        return wv
    }

    // JavaScript is what makes the web work; pages get no JavaScript interfaces into the app.
    @SuppressLint("SetJavaScriptEnabled")
    private fun configure(wv: WebView, tab: BrowserTab) {
        val restrictedPrivate = tab.isPrivate && !profiles.isolated
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = !restrictedPrivate
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            useWideViewPort = true
            loadWithOverviewMode = true
            setGeolocationEnabled(true)
            textZoom = prefs.textZoom
            cacheMode = if (restrictedPrivate) WebSettings.LOAD_NO_CACHE else WebSettings.LOAD_DEFAULT
            userAgentString = userAgentFor(tab)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            WebSettingsCompat.setSafeBrowsingEnabled(wv.settings, true)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(wv.settings, prefs.darkPages)
        }
        hideWebViewBrand(wv)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, !prefs.blockThirdPartyCookies && !restrictedPrivate)
        wv.setBackgroundColor(if (activity.isDarkTheme()) 0xFF1C1D23.toInt() else 0xFFFFFFFF.toInt())
        wv.webViewClient = JapeWebViewClient(this, tab)
        wv.webChromeClient = JapeChromeClient(this, tab)
        wv.setDownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
            onDownloadRequested(tab, url, userAgent, contentDisposition, mimetype, contentLength)
        }
        wv.setFindListener { active, total, done ->
            if (tab.id == currentId) find?.let { find = it.copy(active = if (total == 0) 0 else active + 1, total = total, done = done) }
        }
        wv.setOnLongClickListener { onLongPress(tab, wv) }
        wv.isLongClickable = true
    }

    /**
     * Sites also learn the browser's name from client hints (Sec-CH-UA), where WebView adds an
     * "Android WebView" brand. Google refuses to sign in "embedded" browsers that send it, so Jape
     * reports the same Chromium brands Chrome does, like the user-agent string (see [UserAgents]).
     */
    private fun hideWebViewBrand(wv: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) return
        try {
            val md = WebSettingsCompat.getUserAgentMetadata(wv.settings)
            val brands = md.brandVersionList
            val kept = brands.filter { UserAgents.keepBrand(it.brand) }
            if (kept.size != brands.size && kept.isNotEmpty()) {
                WebSettingsCompat.setUserAgentMetadata(wv.settings, UserAgentMetadata.Builder(md).setBrandVersionList(kept).build())
            }
        } catch (e: RuntimeException) {
            // Older WebView: keep its default client hints.
        }
    }

    private fun userAgentFor(tab: BrowserTab): String? {
        if (defaultUa.isEmpty()) return null
        return if (tab.desktopMode) UserAgents.desktop(defaultUa) else UserAgents.mobile(defaultUa)
    }

    /**
     * Without separate profiles, private tabs can only be kept apart by switching cookies off while
     * one is in front. (CookieManager is shared by every WebView in the app.)
     */
    fun applyCookiePolicy() {
        if (profiles.isolated) return
        val privateInFront = current?.isPrivate == true
        CookieManager.getInstance().setAcceptCookie(!privateInFront)
    }

    fun updatePrefs(change: (Prefs) -> Prefs) {
        val old = prefs
        prefs = app.settings.update(change)
        if (old.textZoom != prefs.textZoom || old.darkPages != prefs.darkPages || old.blockThirdPartyCookies != prefs.blockThirdPartyCookies) {
            for (t in tabs) {
                val wv = t.webView ?: continue
                wv.settings.textZoom = prefs.textZoom
                if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
                    WebSettingsCompat.setAlgorithmicDarkeningAllowed(wv.settings, prefs.darkPages)
                }
                CookieManager.getInstance().setAcceptThirdPartyCookies(wv, !prefs.blockThirdPartyCookies && (profiles.isolated || !t.isPrivate))
            }
        }
        if (old.restoreTabs != prefs.restoreTabs) saveTabsNow()
        for (t in tabs) if (t.pageHost.isNotEmpty()) t.adBlockActive = prefs.isAdBlockOn(t.pageHost)
    }

    // ---------------------------------------------------------------- navigation

    /** What the address bar does with typed text. */
    fun submit(input: String) {
        val tab = current ?: newTab()
        editing = false
        val url = UrlInput.toUrl(input, prefs.searchEngine, prefs.customShortcuts) ?: return
        load(tab, url)
    }

    fun load(tab: BrowserTab, rawUrl: String) {
        val scheme = UrlParts.scheme(rawUrl)
        when (scheme) {
            "file", "content" -> {
                message("For your security, Jape doesn't open files from your phone's storage.")
                return
            }
            "http", "https", "about", "data" -> Unit
            "javascript", "blob", "" -> {
                message("Jape can't open that address.")
                return
            }
            else -> {
                askToOpenExternally(tab, rawUrl)
                return
            }
        }
        var url = rawUrl
        val upgraded = HttpsOnly.upgradeFor(url, prefs.httpsOnly, tab.httpAllowedSites)
        tab.upgradedFrom = null
        if (upgraded != null) {
            tab.upgradedFrom = url
            url = upgraded
        }
        tab.onStartPage = false
        tab.interstitial = null
        tab.url = url
        tab.loadingUrl = url
        setPageHost(tab, UrlParts.host(url))
        val wv = ensureWebView(tab) ?: return
        if (tab.id == currentId) wv.onResume()
        wv.loadUrl(url)
        tab.loading = true
        tab.progress = 5
        scheduleSaveTabs()
    }

    fun setPageHost(tab: BrowserTab, host: String) {
        tab.pageHost = host
        tab.adBlockActive = prefs.isAdBlockOn(host)
    }

    fun goBack() {
        val tab = current ?: return
        if (tab.interstitial != null && tab.webView?.canGoBack() != true) {
            tab.interstitial = null
            tab.onStartPage = true
            return
        }
        tab.interstitial = null
        tab.webView?.takeIf { it.canGoBack() }?.goBack()
    }

    fun goForward() {
        current?.webView?.takeIf { it.canGoForward() }?.goForward()
    }

    fun reloadOrStop() {
        val tab = current ?: return
        val wv = tab.webView
        when {
            tab.loading && wv != null -> {
                wv.stopLoading()
                tab.loading = false
                tab.progress = 100
            }
            tab.interstitial != null || wv == null -> if (tab.url.isNotEmpty()) load(tab, tab.upgradedFrom ?: tab.url)
            else -> wv.reload()
        }
    }

    /** Whether [handleBack] has something to do; otherwise Back leaves the app as usual. */
    val backEnabled: Boolean
        get() {
            if (fullscreenView != null || dialog != null || screens.isNotEmpty() || find != null || editing || showSwitcher) return true
            val tab = current ?: return false
            return tab.interstitial != null || tab.canGoBack
        }

    /** System Back. Returns false when there's nothing left to go back to in the browser. */
    fun handleBack(): Boolean {
        when {
            fullscreenView != null -> exitFullscreen()
            dialog != null -> dialog = null
            screens.isNotEmpty() -> screens.removeAt(screens.lastIndex)
            find != null -> closeFind()
            editing -> editing = false
            showSwitcher -> showSwitcher = false
            else -> {
                val tab = current ?: return false
                val wv = tab.webView
                when {
                    tab.interstitial != null -> goBack()
                    wv != null && wv.canGoBack() -> wv.goBack()
                    tab.openerId != null && tabs.any { it.id == tab.openerId } -> closeTab(tab)
                    else -> return false
                }
            }
        }
        return true
    }

    fun openScreen(screen: Screen) {
        dialog = null
        editing = false
        screens += screen
    }

    fun openInNewTab(url: String, private: Boolean = false) {
        screens.clear()
        showSwitcher = false
        newTab(url, private)
    }

    fun openFromScreen(url: String) {
        screens.clear()
        val tab = current
        if (tab == null) newTab(url) else load(tab, url)
    }

    // ---------------------------------------------------------------- page events (from the WebView clients)

    fun onPageCommitted(tab: BrowserTab, url: String) {
        tab.url = url
        tab.loading = true
        tab.blockedCount = 0
        tab.favicon = null
        tab.onStartPage = false
        tab.loadingUrl = url
        val host = UrlParts.host(url)
        // WebView commits its own error page after a failed load; keep Jape's screen over it.
        val shown = tab.interstitial
        val shownHost = when (shown) {
            is Interstitial.HttpsUnavailable -> shown.host
            is Interstitial.CertificateError -> shown.host
            is Interstitial.LoadError -> UrlParts.host(shown.url)
            else -> null
        }
        if (shownHost != host) tab.interstitial = null
        if (tab.upgradedFrom != null && UrlParts.host(tab.upgradedFrom!!) != host) tab.upgradedFrom = null
        setPageHost(tab, host)
        refreshBookmarked(tab)
    }

    fun onPageFinished(tab: BrowserTab) {
        tab.loading = false
        tab.progress = 100
        updateNavState(tab)
        if (tab.url.startsWith("https://", true)) tab.upgradedFrom = null
        if (tab.id == currentId) find?.takeIf { it.query.isNotEmpty() }?.let { tab.webView?.findAllAsync(it.query) }
    }

    fun onHistoryUpdated(tab: BrowserTab, url: String) {
        tab.url = url
        updateNavState(tab)
        scheduleSaveTabs()
        if (!tab.isPrivate && UrlParts.isWeb(url)) {
            val title = tab.webView?.title ?: ""
            app.io.launch { app.history.recordVisit(url, if (title.startsWith("http")) "" else title) }
        }
    }

    fun onTitle(tab: BrowserTab, title: String) {
        tab.title = title
        val url = tab.url
        if (!tab.isPrivate && UrlParts.isWeb(url) && title.isNotBlank()) app.io.launch { app.history.updateTitle(url, title) }
        scheduleSaveTabs()
    }

    fun updateNavState(tab: BrowserTab) {
        val wv = tab.webView ?: return
        tab.canGoBack = wv.canGoBack() || tab.openerId != null
        tab.canGoForward = wv.canGoForward()
    }

    fun onBlocked(tab: BrowserTab) {
        unsavedBlocked.incrementAndGet()
        main.post { tab.blockedCount++ }
    }

    fun flushBlockedCount() {
        val n = unsavedBlocked.getAndSet(0)
        if (n > 0) updatePrefs { it.copy(totalBlocked = it.totalBlocked + n) }
    }

    fun onRendererGone(tab: BrowserTab) {
        destroyWebView(tab)
        tab.loading = false
        tab.interstitial = Interstitial.Crashed(tab.url)
    }

    fun continueOverHttp(tab: BrowserTab, httpUrl: String) {
        tab.httpAllowedSites += HttpsOnly.siteFor(UrlParts.host(httpUrl))
        load(tab, httpUrl)
    }

    private fun refreshBookmarked(tab: BrowserTab) {
        val url = tab.url
        if (!UrlParts.isWeb(url)) {
            tab.bookmarked = false
            return
        }
        app.io.launch {
            val b = app.bookmarks.isBookmarked(url)
            withContext(Dispatchers.Main) { if (tab.url == url) tab.bookmarked = b }
        }
    }

    // ---------------------------------------------------------------- page actions

    fun toggleBookmark() {
        val tab = current ?: return
        val url = tab.url
        if (!UrlParts.isWeb(url)) return
        val add = !tab.bookmarked
        tab.bookmarked = add
        val title = tab.title.ifBlank { UrlParts.displayHost(url) }
        app.io.launch { if (add) app.bookmarks.add(url, title) else app.bookmarks.removeUrl(url) }
        message(if (add) "Bookmarked" else "Bookmark removed")
    }

    fun share(url: String, title: String? = null) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, url)
            if (!title.isNullOrBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
        }
        try {
            activity.startActivity(Intent.createChooser(send, null))
        } catch (e: ActivityNotFoundException) {
            message("No app can share this.")
        }
    }

    fun copyToClipboard(label: String, text: String) {
        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText(label, text))
        // Android 13+ shows its own confirmation.
        if (android.os.Build.VERSION.SDK_INT < 33) message("Copied")
    }

    fun toggleDesktopMode() {
        val tab = current ?: return
        tab.desktopMode = !tab.desktopMode
        val wv = tab.webView ?: return
        wv.settings.userAgentString = userAgentFor(tab)
        wv.settings.loadWithOverviewMode = true
        wv.settings.useWideViewPort = true
        wv.reload()
    }

    fun toggleSiteBlocking() {
        val tab = current ?: return
        val site = Sites.registrableDomain(tab.pageHost)
        if (site.isEmpty()) return
        val nowOff = site !in prefs.adBlockOffSites
        updatePrefs { p -> p.copy(adBlockOffSites = if (nowOff) p.adBlockOffSites + site else p.adBlockOffSites - site) }
        tab.webView?.reload()
    }

    fun startFind() {
        dialog = null
        editing = false
        find = FindState()
    }

    fun findQuery(query: String) {
        val wv = current?.webView ?: return
        find = FindState(query = query, done = query.isEmpty())
        if (query.isEmpty()) wv.clearMatches() else wv.findAllAsync(query)
    }

    fun findNext(forward: Boolean) {
        current?.webView?.findNext(forward)
    }

    fun closeFind() {
        current?.webView?.clearMatches()
        find = null
    }

    // ---------------------------------------------------------------- tab switcher & thumbnails

    fun openSwitcher() {
        editing = false
        dialog = null
        val tab = current
        switcherPrivate = tab?.isPrivate == true
        captureThumbnail(tab) { showSwitcher = true }
    }

    /** Captures the visible page as the tab's thumbnail, then runs [then]. */
    fun captureThumbnail(tab: BrowserTab?, then: () -> Unit = {}) {
        val wv = tab?.webView
        if (tab == null || wv == null || tab.onStartPage || !wv.isAttachedToWindow || wv.width == 0 || wv.height == 0 || tab.interstitial != null) {
            then()
            return
        }
        val w = (wv.width / 3).coerceAtLeast(1)
        val h = (wv.height / 3).coerceAtLeast(1)
        val bitmap = createBitmap(w, h)
        val loc = IntArray(2)
        wv.getLocationInWindow(loc)
        val src = Rect(loc[0], loc[1], loc[0] + wv.width, loc[1] + wv.height)
        try {
            PixelCopy.request(activity.window, src, bitmap, { result ->
                if (result == PixelCopy.SUCCESS) setThumbnail(tab, bitmap) else drawThumbnail(tab, wv, bitmap)
                then()
            }, main)
        } catch (e: IllegalArgumentException) {
            drawThumbnail(tab, wv, bitmap)
            then()
        }
    }

    private fun drawThumbnail(tab: BrowserTab, wv: WebView, bitmap: Bitmap) {
        try {
            val canvas = Canvas(bitmap)
            canvas.scale(bitmap.width.toFloat() / wv.width, bitmap.height.toFloat() / wv.height)
            canvas.translate(-wv.scrollX.toFloat(), -wv.scrollY.toFloat())
            wv.draw(canvas)
            setThumbnail(tab, bitmap)
        } catch (e: Exception) {
            // Keep the previous thumbnail.
        }
    }

    private fun setThumbnail(tab: BrowserTab, bitmap: Bitmap) {
        tab.thumbnail = bitmap.asImageBitmap()
        if (!tab.isPrivate) {
            app.io.launch {
                try {
                    val f = thumbFile(tab.id)
                    f.parentFile?.mkdirs()
                    FileOutputStream(f).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 75, it) }
                } catch (e: Exception) {
                    // A missing thumbnail only means a plain card in the tab switcher.
                }
            }
        }
    }

    private fun thumbFile(id: String) = File(File(activity.cacheDir, "thumbs"), "$id.jpg")

    // ---------------------------------------------------------------- long-press menu

    private fun onLongPress(tab: BrowserTab, wv: WebView): Boolean {
        val hit = wv.hitTestResult
        val extra = hit.extra ?: return false
        when (hit.type) {
            WebView.HitTestResult.SRC_ANCHOR_TYPE -> {
                dialog = BrowserDialog.LinkMenu(tab, linkUrl = extra, imageUrl = null, linkText = null)
            }
            WebView.HitTestResult.IMAGE_TYPE -> {
                if (extra.startsWith("data:") && extra.length > 4096) return false
                dialog = BrowserDialog.LinkMenu(tab, linkUrl = null, imageUrl = extra, linkText = null)
            }
            WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE -> {
                val msg = Handler(Looper.getMainLooper()) { m ->
                    val href = m.data.getString("url")
                    dialog = BrowserDialog.LinkMenu(tab, linkUrl = href?.takeIf { it.isNotBlank() }, imageUrl = extra, linkText = m.data.getString("title"))
                    true
                }.obtainMessage()
                wv.requestFocusNodeHref(msg)
            }
            else -> return false
        }
        return true
    }

    fun downloadImage(tab: BrowserTab, imageUrl: String) {
        dialog = null
        val wv = tab.webView
        val ua = wv?.settings?.userAgentString ?: defaultUa
        onDownloadRequested(tab, imageUrl, ua, null, null, -1, confirm = false)
    }

    // ---------------------------------------------------------------- external apps

    fun askToOpenExternally(tab: BrowserTab, url: String) {
        val (intent, fallback) = ExternalLinks.intentFor(url) ?: run {
            message("Jape can't open that link.")
            return
        }
        dialog = BrowserDialog.ExternalApp(tab, ExternalLinks.describe(url, intent), intent, fallback)
    }

    fun openExternally(d: BrowserDialog.ExternalApp) {
        dialog = null
        try {
            activity.startActivity(d.intent)
        } catch (e: ActivityNotFoundException) {
            if (d.fallbackUrl != null) load(d.tab, d.fallbackUrl) else message("No app on this phone can open this link.")
        } catch (e: SecurityException) {
            message("That app can't be opened from a link.")
        }
    }

    // ---------------------------------------------------------------- permissions

    fun requestPermission(tab: BrowserTab, origin: String, kinds: List<PermissionKind>, token: Any, onResult: (Boolean) -> Unit) {
        if (kinds.isEmpty()) return onResult(false)
        // Sites only get powerful features over https:// (or on this device / the local network).
        if (!origin.startsWith("https://") && !HttpsOnly.isLocalOrPrivateHost(UrlParts.host(origin))) {
            return onResult(false)
        }
        val remembered = kinds.map { remembered(tab, origin, it) }
        if (remembered.any { it == false }) return onResult(false)
        if (remembered.all { it == true }) return ensureAndroidPermissions(kinds, onResult)
        dialog = BrowserDialog.Permission(origin, kinds, tab.isPrivate, token) { allow, remember ->
            dialog = null
            if (remember) kinds.forEach { remember(tab, origin, it, allow) }
            if (allow) ensureAndroidPermissions(kinds, onResult) else onResult(false)
        }
    }

    /** The site stopped asking (navigated away, or the request was cancelled). */
    fun cancelPermissionPrompt(token: Any) {
        val d = dialog
        if (d is BrowserDialog.Permission && d.token === token) dialog = null
    }

    private fun remembered(tab: BrowserTab, origin: String, kind: PermissionKind): Boolean? =
        if (tab.isPrivate) privateDecisions["$origin ${kind.key}"] else permissionCache["$origin ${kind.key}"]

    private fun remember(tab: BrowserTab, origin: String, kind: PermissionKind, allow: Boolean) {
        if (tab.isPrivate) {
            privateDecisions["$origin ${kind.key}"] = allow
            privateVersion++
        } else {
            permissionCache["$origin ${kind.key}"] = allow
            app.io.launch { app.permissions.set(origin, kind.key, allow) }
        }
    }

    /** Saved decisions ("origin kind" → allowed), mirrored in memory so WebView callbacks are answered at once. */
    private val permissionCache = mutableStateMapOf<String, Boolean>()

    /** Remembered decisions for normal tabs, for Settings → Site permissions and the site info sheet. */
    fun savedPermissions(): List<SitePermission> = permissionCache.entries.map { (k, v) ->
        SitePermission(k.substringBeforeLast(' '), k.substringAfterLast(' '), v, 0)
    }.sortedWith(compareBy({ it.origin }, { it.kind }))

    /** Decisions for [origin] in [tab]'s session (private tabs have their own, forgotten on close). */
    fun permissionsFor(tab: BrowserTab, origin: String): List<Pair<PermissionKind, Boolean>> =
        PermissionKind.entries.mapNotNull { k -> remembered(tab, origin, k)?.let { k to it } }

    fun setSavedPermission(origin: String, kind: String, allowed: Boolean) {
        permissionCache["$origin $kind"] = allowed
        app.io.launch { app.permissions.set(origin, kind, allowed) }
    }

    fun forgetPermission(tab: BrowserTab?, origin: String, kind: String) {
        if (tab?.isPrivate == true) {
            privateDecisions.remove("$origin $kind")
            privateVersion++
            return
        }
        permissionCache.remove("$origin $kind")
        app.io.launch { app.permissions.remove(origin, kind) }
    }

    fun forgetAllPermissions() {
        permissionCache.clear()
        app.io.launch { app.permissions.clear() }
    }

    /** Bumped when private-session decisions change, so the site info sheet refreshes. */
    var privateVersion by mutableIntStateOf(0)
        private set

    fun loadPermissionCache() {
        app.io.launch {
            val all = app.permissions.list()
            withContext(Dispatchers.Main) {
                permissionCache.clear()
                all.forEach { permissionCache["${it.origin} ${it.kind}"] = it.allowed }
            }
        }
    }

    private fun ensureAndroidPermissions(kinds: List<PermissionKind>, onResult: (Boolean) -> Unit) {
        val needed = kinds.flatMap { it.androidPermissions }.distinct()
            .filter { ContextCompat.checkSelfPermission(activity, it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
        if (needed.isEmpty()) return onResult(true)
        activity.requestAndroidPermissions(needed) { granted ->
            // Each kind needs at least one of its Android permissions (approximate location is enough).
            val ok = kinds.all { k ->
                k.androidPermissions.isEmpty() || k.androidPermissions.any { p ->
                    granted[p] == true || ContextCompat.checkSelfPermission(activity, p) == android.content.pm.PackageManager.PERMISSION_GRANTED
                }
            }
            if (!ok) message("Allow Jape to use this in Android settings first.", "Settings") { activity.openAppSettings() }
            onResult(ok)
        }
    }

    // ---------------------------------------------------------------- file uploads

    fun showFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = callback
        val intent = FilePicker.intentFor(params)
        return activity.pickFiles(intent) { uris ->
            pendingFileCallback?.onReceiveValue(uris)
            pendingFileCallback = null
        }.also { started ->
            if (!started) {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = null
                message("No app on this phone can pick files.")
            }
        }
    }

    // ---------------------------------------------------------------- fullscreen video

    fun enterFullscreen(view: View, callback: WebChromeClient.CustomViewCallback) {
        if (fullscreenView != null) {
            callback.onCustomViewHidden()
            return
        }
        fullscreenCallback = callback
        fullscreenView = view
        activity.setFullscreenMode(true)
    }

    fun exitFullscreen() {
        val cb = fullscreenCallback
        fullscreenCallback = null
        fullscreenView = null
        activity.setFullscreenMode(false)
        cb?.onCustomViewHidden()
    }

    /** Called by WebView when the page leaves fullscreen itself. */
    fun onFullscreenHidden() {
        fullscreenCallback = null
        fullscreenView = null
        activity.setFullscreenMode(false)
    }

    // ---------------------------------------------------------------- downloads

    fun onDownloadRequested(
        tab: BrowserTab, url: String, userAgent: String?, contentDisposition: String?, mimeType: String?, contentLength: Long,
        confirm: Boolean = true,
    ) {
        val scheme = UrlParts.scheme(url)
        if (scheme == "blob") {
            message("This file is generated by the page, and Android's WebView can't save that kind of download.")
            return
        }
        if (scheme != "http" && scheme != "https" && scheme != "data") {
            message("Jape can't download that address.")
            return
        }
        val name = if (scheme == "data") Downloads.dataUrlFileName(url) else URLUtil.guessFileName(url, contentDisposition, mimeType)
        val request = DownloadRequest(
            url, userAgent ?: defaultUa, contentDisposition, mimeType, contentLength, Downloads.safeFileName(name),
            tab.isPrivate, tab.url,
        )
        if (confirm) dialog = BrowserDialog.Download(request) else startDownload(request)
    }

    fun startDownload(request: DownloadRequest) {
        dialog = null
        if (Downloads.needsStoragePermission()) {
            val perm = android.Manifest.permission.WRITE_EXTERNAL_STORAGE
            if (ContextCompat.checkSelfPermission(activity, perm) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                activity.requestAndroidPermissions(listOf(perm)) { granted ->
                    if (granted[perm] == true) startDownload(request) else message("Jape needs storage access to save downloads on this Android version.")
                }
                return
            }
        }
        val cookies = if (request.isPrivate) profiles.cookieManager() else CookieManager.getInstance()
        val result = Downloads.start(activity, request, cookies)
        result.fold(
            onSuccess = { id ->
                if (id < 0) message("Saved ${request.fileName} to Downloads")
                else message("Downloading ${request.fileName}", "View") { openScreen(Screen.Downloads) }
            },
            onFailure = { message(it.message ?: "Couldn't start the download.") },
        )
    }

    // ---------------------------------------------------------------- clear data

    fun clearBrowsingData(history: Boolean, cookies: Boolean, cache: Boolean, permissions: Boolean, closeTabs: Boolean) {
        dialog = null
        if (history) app.io.launch { app.history.clear() }
        if (cookies) {
            CookieManager.getInstance().removeAllCookies(null)
            CookieManager.getInstance().flush()
            WebStorage.getInstance().deleteAllData()
            GeolocationPermissions.getInstance().clearAll()
        }
        if (cache) {
            val wv = tabs.firstNotNullOfOrNull { t -> t.webView.takeIf { !t.isPrivate } }
            if (wv != null) {
                wv.clearCache(true)
            } else {
                try {
                    WebView(activity).apply { clearCache(true); destroy() }
                } catch (e: Exception) {
                    // No WebView: nothing cached.
                }
            }
            app.io.launch { File(activity.cacheDir, "thumbs").deleteRecursively() }
            tabs.filter { !it.isPrivate }.forEach { it.thumbnail = null }
        }
        if (permissions) forgetAllPermissions()
        if (closeTabs) closeAll(private = false)
        message("Browsing data cleared")
    }

    // ---------------------------------------------------------------- lifecycle

    fun onStart() {
        current?.webView?.onResume()
    }

    fun onStop() {
        current?.webView?.onPause()
        flushBlockedCount()
        saveTabsNow()
        CookieManager.getInstance().flush()
    }

    fun onDestroy() {
        for (t in tabs) destroyWebView(t)
        if (tabs.any { it.isPrivate }) profiles.endSession()
    }

    // ---------------------------------------------------------------- messages

    fun message(text: String, action: String? = null, onAction: (() -> Unit)? = null) {
        activity.lifecycleScope.launch {
            snackbar.currentSnackbarData?.dismiss()
            // Messages with an action (like "Undo") stay up longer, so there's time to use it.
            val duration = if (action != null) SnackbarDuration.Long else SnackbarDuration.Short
            val r = snackbar.showSnackbar(text, actionLabel = action, withDismissAction = false, duration = duration)
            if (r == SnackbarResult.ActionPerformed) onAction?.invoke()
        }
    }

    companion object {
        const val MAX_LIVE_WEBVIEWS = 6
        const val GOOGLE_SIGN_IN_URL = "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F"
    }
}
