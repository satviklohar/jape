package com.jape.browser.browser

import android.Manifest
import android.webkit.PermissionRequest

/** What a site can ask for. [key] is what's stored in the permissions table. */
enum class PermissionKind(
    val key: String,
    val label: String,
    val request: String,
    val androidPermissions: List<String>,
    val webResource: String?,
) {
    CAMERA("camera", "Camera", "use your camera", listOf(Manifest.permission.CAMERA), PermissionRequest.RESOURCE_VIDEO_CAPTURE),
    MICROPHONE("microphone", "Microphone", "use your microphone", listOf(Manifest.permission.RECORD_AUDIO), PermissionRequest.RESOURCE_AUDIO_CAPTURE),
    LOCATION(
        "location", "Location", "know your location",
        listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), null,
    ),
    PROTECTED_MEDIA("protected-media", "Protected content", "play protected content (DRM)", emptyList(), PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID),
    ;

    companion object {
        fun fromKey(key: String) = entries.firstOrNull { it.key == key }
        fun fromWebResource(resource: String) = entries.firstOrNull { it.webResource == resource }
    }
}

/** "https://Example.com:443/path" → "https://example.com" — what permissions are remembered for. */
fun originOf(url: String): String {
    val m = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://([^/?#]*)").find(url.trim()) ?: return url.trim().lowercase()
    val scheme = m.groupValues[1].lowercase()
    var authority = m.groupValues[2].substringAfterLast('@').lowercase()
    if ((scheme == "https" && authority.endsWith(":443")) || (scheme == "http" && authority.endsWith(":80"))) {
        authority = authority.substringBeforeLast(':')
    }
    return "$scheme://$authority"
}
