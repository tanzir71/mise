package app.mise.orderphone

import java.net.URI
import java.security.MessageDigest
import java.util.Locale

// Copied from a separately enrolled staff browser. The comparison values only
// detect setup mistakes. The link never contains or replaces a credential.
internal class AttendanceAddress(value: String) {
    val site: String
    private val screen: String

    init {
        require(value.length in 1..1024)
        val uri = URI(value)
        val host = requireNotNull(uri.host)
        require(host.matches(Regex("[a-z0-9.-]+")) && host.split('.').all {
            it.length in 1..63 && !it.startsWith('-') && !it.endsWith('-')
        })
        require(uri.port == -1 || (uri.port in 1..65535 && uri.port != 443))
        require(uri.rawPath.matches(Regex("/([A-Za-z0-9_-]+/)*app/")))
        screen = requireNotNull(uri.rawFragment).removePrefix("mise-shift=")
        require(screen.matches(Regex("[a-f0-9]{64}")))
        site = "https://" + host + (if (uri.port == -1) "" else ":" + uri.port) + uri.rawPath
        require(value == site + "#mise-shift=" + screen)
    }

    fun bytes() = (site + "#mise-shift=" + screen).toByteArray()

    fun link(shop: Shop, visit: String = newId()): String {
        require(idValid(visit))
        val api = URI(shop.apiUrl)
        val origin = "https://" + api.host.lowercase(Locale.ROOT) +
            if (api.port in listOf(-1, 443)) "" else ":" + api.port
        val value = listOf("mise-check-in-v1", visit, screen, origin, shop.publishableKey).joinToString("\u0000")
        val match = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
            .joinToString("") { "%02x".format(Locale.ROOT, it.toInt() and 255) }
        return site + "screen/check-in?flags=staffTeam&visit=" + visit + "#mise-check-in=" + match
    }
}
