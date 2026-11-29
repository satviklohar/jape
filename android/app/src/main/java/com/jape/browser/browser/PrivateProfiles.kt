package com.jape.browser.browser

import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.UUID

/**
 * Private tabs get their own WebView profile (cookies, storage, cache, service workers), created
 * for the private session and deleted when its last tab closes. Profiles left behind by a crash or
 * a killed process are deleted on the next launch.
 *
 * On WebView versions without multi-profile support, [isolated] is false and private tabs instead
 * run with cookies and site storage turned off (see BrowserController.applyCookiePolicy).
 */
class PrivateProfiles {
    val isolated: Boolean by lazy {
        try {
            WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        } catch (e: Throwable) {
            false
        }
    }

    private var active: String? = null
    private val handler = Handler(Looper.getMainLooper())

    /** Puts a new WebView in the private profile. Call before the WebView is used for anything else. */
    fun attach(webView: WebView) {
        if (!isolated || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return
        val name = active ?: (PREFIX + UUID.randomUUID().toString()).also {
            ProfileStore.getInstance().getOrCreateProfile(it)
            active = it
        }
        WebViewCompat.setProfile(webView, name)
    }

    /** The cookie jar private tabs use (for downloads started from a private tab). */
    fun cookieManager(): CookieManager {
        val name = active
        if (name != null && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            ProfileStore.getInstance().getProfile(name)?.let { return it.cookieManager }
        }
        return CookieManager.getInstance()
    }

    /** Deletes the private profile. Call after every private tab's WebView has been destroyed. */
    fun endSession() {
        val name = active ?: return
        active = null
        // WebView finishes tearing down destroyed views asynchronously; give it a moment.
        handler.postDelayed({ delete(name, retry = true) }, 800)
    }

    fun deleteLeftovers() {
        if (!isolated || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return
        try {
            ProfileStore.getInstance().allProfileNames
                .filter { it.startsWith(PREFIX) && it != active }
                .forEach { delete(it, retry = false) }
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't list WebView profiles", e)
        }
    }

    private fun delete(name: String, retry: Boolean) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return
        try {
            ProfileStore.getInstance().deleteProfile(name)
        } catch (e: IllegalStateException) {
            // Still in use: try again shortly; failing that, it's removed on the next launch.
            if (retry) handler.postDelayed({ delete(name, retry = false) }, 3000)
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't delete private profile", e)
        }
    }

    companion object {
        private const val TAG = "JapePrivate"
        const val PREFIX = "jape-private-"
    }
}
