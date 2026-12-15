package app.mise.orderphone

import java.math.BigInteger
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

internal fun jsonObject(text: String): JSONObject {
    val parser = JSONTokener(text)
    val obj = parser.nextValue() as? JSONObject ?: error("Check the pairing details.")
    require(parser.nextClean() == '\u0000')
    return obj
}

internal fun JSONObject.fields(vararg names: String) {
    require(length() == names.size && names.all(::has))
}

internal fun JSONObject.text(name: String): String = get(name) as? String ?: error("Check the text.")
internal fun JSONObject.time(name: String): Long {
    val n = get(name)
    require(n is Long || n is Int)
    return (n as Number).toLong().also { require(it in 0..8640000000000000L) }
}

internal val channels = linkedMapOf(
    "whatsapp" to "WhatsApp and WhatsApp Business", "bkash" to "bKash",
    "nagad" to "Nagad", "calls" to "Missed calls", "staff-group" to "Staff group"
)
internal fun JSONArray.sources(): List<String> {
    require(length() <= channels.size)
    val values = List(length()) { get(it) as String }
    require(values.distinct() == values && values.all(channels::containsKey))
    return values
}

internal class Shop(val apiUrl: String, val publishableKey: String) {
    init {
        require(apiUrl.length in 1..2048 && publishableKey.length <= 512)
        val u = URI(apiUrl)
        require(u.scheme == "https" && !u.host.isNullOrEmpty() && u.port in -1..65535 && u.port != 0)
        require(u.userInfo == null && u.rawQuery == null && u.rawFragment == null)
        require(u.rawPath.isEmpty() && apiUrl == "https://" + u.host + if (u.port == -1) "" else ":" + u.port)
        require(publishableKey.matches(Regex("sb_publishable_[A-Za-z0-9_-]+")))
    }

    fun json(): JSONObject = JSONObject().put("apiUrl", apiUrl).put("publishableKey", publishableKey)
    companion object {
        fun from(value: JSONObject): Shop {
            value.fields("apiUrl", "publishableKey")
            return Shop(value.text("apiUrl"), value.text("publishableKey"))
        }
    }
}

internal class Invitation(val shop: Shop, val code: String) {
    init { require(code.matches(Regex("[a-f0-9]{64}"))) }

    companion object {
        fun read(text: String): Invitation {
            require(text.length in 1..4096)
            val value = jsonObject(text)
            value.fields("v", "kind", "connection", "code")
            require(value.time("v") == 1L && value.text("kind") == "order-phone")
            return Invitation(Shop.from(value.getJSONObject("connection")), value.text("code"))
        }
    }
}

internal fun idValid(id: String) = id.matches(Regex("[0-7][0-9A-HJKMNP-TV-Z]{25}"))
internal fun newId(now: Long = System.currentTimeMillis()): String {
    require(now in 0..281474976710655L)
    val bytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
    for (i in 0..5) bytes[i] = (now ushr (40 - 8 * i)).toByte()
    val n = BigInteger(1, bytes)
    val alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    return (25 downTo 0).map { alphabet[n.shiftRight(it * 5).toInt() and 31] }.joinToString("")
}

// Never log this object or serialize it outside encrypted device storage.
internal class Enrollment(
    val shop: Shop, val id: String, val token: String, val code: String?,
    val expiresAt: Long, val sources: List<String>
) {
    val paired get() = code == null
    init {
        require(idValid(id) && token.matches(Regex("[A-Za-z0-9_-]{43}")))
        require(Base64.getUrlEncoder().withoutPadding().encodeToString(Base64.getUrlDecoder().decode(token)) == token)
        require(expiresAt in 1..8640000000000000L)
        if (code != null) require(code.matches(Regex("[a-f0-9]{64}")) && sources.isEmpty())
        else require(sources.isNotEmpty() && sources.distinct() == sources && sources.all(channels::containsKey))
    }

    fun comparison(): String = MessageDigest.getInstance("SHA-256").digest(token.toByteArray())
        .take(8).joinToString("") { "%02X".format(it.toInt() and 255) }.chunked(4).joinToString("-")

    fun toPrivateBytes(): ByteArray = JSONObject().put("v", 1).put("connection", shop.json())
        .put("id", id).put("token", token).put("code", code ?: JSONObject.NULL)
        .put("expiresAt", expiresAt).put("sources", JSONArray(sources)).toString().toByteArray()

    companion object {
        fun prepare(invitation: Invitation, now: Long = System.currentTimeMillis()): Enrollment {
            val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
            bytes.fill(0)
            return Enrollment(invitation.shop, newId(now), token, invitation.code, now + 600000, emptyList())
        }

        fun restore(bytes: ByteArray): Enrollment {
            val value = jsonObject(bytes.decodeToString(throwOnInvalidSequence = true))
            value.fields("v", "connection", "id", "token", "code", "expiresAt", "sources")
            require(value.time("v") == 1L)
            return Enrollment(Shop.from(value.getJSONObject("connection")), value.text("id"),
                value.text("token"), if (value.isNull("code")) null else value.text("code"),
                value.time("expiresAt"), value.getJSONArray("sources").sources())
        }
    }
}
