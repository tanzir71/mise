package app.mise.orderphone

import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URL
import java.time.Instant
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

internal const val updateDay = 86_400_000L
private const val manifestLimit = 16384

// Use a separately confirmed public Setup page, never the phone API or a
// destination supplied by a downloaded manifest.
internal fun setupAddress(input: String): String {
    require(input.length in 1..1024)
    val uri = URI(input)
    val host = requireNotNull(uri.host)
    require(host.length <= 253 && host.matches(Regex("[a-z0-9.-]+")) &&
        host.split('.').all { it.length in 1..63 && !it.startsWith('-') && !it.endsWith('-') })
    require(uri.port == -1 || (uri.port in 1..65535 && uri.port != 443))
    require(uri.rawPath.matches(Regex("/([A-Za-z0-9_-]+/)*setup/")))
    val canonical = "https://" + host + (if (uri.port == -1) "" else ":" + uri.port) + uri.rawPath
    require(input == canonical)
    return canonical
}

private val versionPattern = Regex("""(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-preview\.(0|[1-9]\d{0,8}))?""")

private fun parts(version: String): List<Int> {
    val match = requireNotNull(versionPattern.matchEntire(version))
    return (1..4).map { match.groups[it]?.value?.toInt() ?: Int.MAX_VALUE }
}

internal fun isNewerVersion(candidate: String, installed: String): Boolean {
    val a = parts(candidate)
    val b = parts(installed)
    for (i in a.indices) if (a[i] != b[i]) return a[i] > b[i]
    return false
}

internal fun manifestPhoneVersion(bytes: ByteArray): String {
    require(bytes.size in 1..manifestLimit)
    val manifest = jsonObject(bytes.decodeToString(throwOnInvalidSequence = true))
    manifest.fields("updatedAt", "items")
    Instant.parse(manifest.text("updatedAt"))
    val items = manifest.getJSONArray("items")
    require(items.length() in 1..2)
    val seen = mutableSetOf<String>()
    var version: String? = null
    for (i in 0 until items.length()) {
        val item = items.getJSONObject(i)
        val id = item.text("id")
        require(seen.add(id) && id in setOf("extension", "order-phone"))
        val number = item.text("version")
        require(number.matches(versionPattern) && item.text("name").isNotBlank())
        val suffix = if (id == "order-phone") ".apk" else ".zip"
        require(item.text("file") == "$number/mise-$id-$number$suffix")
        require(item.text("latest") == "latest/mise-$id$suffix")
        require(item.time("bytes") in 1..50L*1024*1024 && item.text("sha256").matches(Regex("[a-fA-F0-9]{64}")))
        if (id == "order-phone") version = number
    }
    return requireNotNull(version)
}

internal class UpdateSettings(
    val setup: String, val revision: String = newId(), val checkedAt: Long = 0,
    val latest: String? = null, val failed: Boolean = false
) {
    init {
        setupAddress(setup)
        require(idValid(revision) && checkedAt in 0..8640000000000000L)
        require(latest == null || latest.matches(versionPattern))
        require(if (checkedAt == 0L) latest == null && !failed else latest != null || failed)
    }

    fun available(installed: String) = latest?.takeIf { isNewerVersion(it, installed) }
    fun due(now: Long) = checkedAt == 0L || now < checkedAt || now / updateDay > checkedAt / updateDay
    fun result(version: String?, at: Long) = UpdateSettings(setup, newId(), at, version ?: latest, version == null)

    fun bytes() = JSONObject().put("v", 1).put("setup", setup).put("revision", revision)
        .put("checkedAt", checkedAt).put("latest", latest ?: JSONObject.NULL).put("failed", failed)
        .toString().toByteArray()

    companion object {
        fun restore(bytes: ByteArray): UpdateSettings {
            val obj = jsonObject(bytes.decodeToString(throwOnInvalidSequence = true))
            obj.fields("v", "setup", "revision", "checkedAt", "latest", "failed")
            require(obj.time("v") == 1L)
            return UpdateSettings(obj.text("setup"), obj.text("revision"), obj.time("checkedAt"),
                if (obj.isNull("latest")) null else obj.text("latest"), obj.get("failed") as Boolean)
        }
    }
}

internal class ManifestRequest(
    private val open: (URL) -> HttpsURLConnection = { it.openConnection() as HttpsURLConnection }
) {
    @Volatile private var connection: HttpsURLConnection? = null
    @Volatile var cancelled = false
        private set

    fun cancel() {
        cancelled = true
        connection?.disconnect()
    }

    fun fetch(setup: String): String {
        val url = URL(setupAddress(setup).removeSuffix("setup/") + "downloads/manifest.json")
        check(!cancelled)
        val http = open(url)
        connection = http
        try {
            check(!cancelled)
            http.apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 5000
                readTimeout = 5000
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Cache-Control", "no-store")
            }
            require(http.responseCode == 200 && http.contentLengthLong <= manifestLimit &&
                http.contentType?.substringBefore(';')?.trim().equals("application/json", ignoreCase = true))
            val bytes = ByteArrayOutputStream()
            http.inputStream.use { input ->
                val buffer = ByteArray(1024)
                while (true) {
                    check(!cancelled)
                    val n = input.read(buffer)
                    if (n == -1) break
                    require(n > 0 && bytes.size() + n <= manifestLimit)
                    bytes.write(buffer, 0, n)
                }
            }
            check(!cancelled)
            return manifestPhoneVersion(bytes.toByteArray())
        } finally {
            connection = null
            http.disconnect()
        }
    }
}
