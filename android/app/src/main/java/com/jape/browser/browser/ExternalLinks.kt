package com.jape.browser.browser

import android.content.Intent
import android.net.Uri
import androidx.core.net.toUri
import com.jape.browser.core.UrlParts
import java.net.URISyntaxException

/** Links that leave the browser (tel:, mailto:, intent://…), made safe to hand to Android. */
object ExternalLinks {
    /** The intent to launch and, for intent:// links, the https fallback page if no app handles it. */
    fun intentFor(url: String): Pair<Intent, String?>? {
        val scheme = UrlParts.scheme(url)
        val intent = try {
            when (scheme) {
                "intent" -> Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                "mailto" -> Intent(Intent.ACTION_SENDTO, url.toUri())
                else -> Intent(Intent.ACTION_VIEW, url.toUri())
            }
        } catch (e: URISyntaxException) {
            return null
        }
        // Only let links start activities that agree to be opened from the web, never a specific
        // component (which could be a non-exported or privileged screen).
        intent.addCategory(Intent.CATEGORY_BROWSABLE)
        intent.component = null
        intent.selector = null
        intent.flags = intent.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION).inv()
        if (intent.data?.scheme.equals("file", true) || intent.data?.scheme.equals("content", true)) return null
        val fallback = intent.getStringExtra("browser_fallback_url")?.takeIf { UrlParts.isWeb(it) }
        if (intent.`package` == "com.jape.browser") return null
        return intent to fallback
    }

    /** A plain description of where the link goes, for the confirmation dialog. */
    fun describe(url: String, intent: Intent): String {
        val target = Uri.decode(url.substringAfter(':').removePrefix("//").substringBefore('?').substringBefore('#')).take(80)
        return when (UrlParts.scheme(url)) {
            "tel" -> "Call $target"
            "sms", "smsto" -> "Send a text message to $target"
            "mailto" -> "Write an email to $target"
            "geo" -> "Show a place in a maps app"
            "market" -> "Open Google Play"
            "intent" -> intent.`package`?.let { "Open the app $it" } ?: "Open another app"
            else -> "Open another app (${UrlParts.scheme(url)}:)"
        }
    }
}

/** Builds the system file picker for <input type="file">. */
object FilePicker {
    fun intentFor(params: android.webkit.WebChromeClient.FileChooserParams): Intent {
        val mimes = params.acceptTypes.orEmpty()
            .flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
            .mapNotNull { t ->
                if (t.startsWith(".")) android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.drop(1)) else t
            }
            .distinct()
        val intent = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
        when (mimes.size) {
            0 -> intent.type = "*/*"
            1 -> intent.type = mimes[0]
            else -> {
                intent.type = "*/*"
                intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            }
        }
        if (params.mode == android.webkit.WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        return intent
    }

    fun parseResult(data: Intent?): Array<Uri>? {
        data ?: return null
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) return Array(clip.itemCount) { clip.getItemAt(it).uri }
        return data.data?.let { arrayOf(it) }
    }
}
