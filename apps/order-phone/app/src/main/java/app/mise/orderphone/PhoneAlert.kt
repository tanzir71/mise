package app.mise.orderphone

import java.security.MessageDigest
import java.text.Normalizer
import org.json.JSONObject

// Local app consent is narrower than channel assignment. In particular an
// operator may accept WhatsApp Business without reading personal WhatsApp.
internal enum class AlertApp(val wire: String, val source: String, val packageId: String?) {
    CHAT("whatsapp", "whatsapp", "com.whatsapp"),
    BUSINESS("whatsapp-business", "whatsapp", "com.whatsapp.w4b"),
    BKASH("bkash", "bkash", "com.bKash.customerapp"),
    NAGAD("nagad", "nagad", "com.konasl.nagad"),
    GROUP("staff-group", "staff-group", null),
    DIALER("dialer", "calls", null);

    companion object {
        fun parse(value: String) = entries.single { it.wire == value }
        fun identify(packageId: String, dialer: String?): AlertApp? {
            if (packageId.isBlank()) return null
            return entries.firstOrNull { it.packageId == packageId }
                ?: DIALER.takeIf { packageId == dialer }
        }
    }
}

private val sensitive = Regex(
    """(?i)(?:\b(?:o[\s.-]*t[\s.-]*p|pin|pass[ -]?(?:word|code)|cvv|cvc|2fa|mfa|verification|verify|authentication|login|sign[ -]?in|security[ -]?code|one[ -]?time|code\s+(?:is|[0-9০-৯]+)|do not share|don.t share)\b|ওটিপি|ও টি পি|ভেরিফিকেশন|যাচাই কোড|গোপন কোড|পাসওয়ার্ড|পাসওয়ার্ড|পিন|শেয়ার করবেন না|শেয়ার করবেন না)"""
)
private val receipt = Regex(
    """(?i)^(?:(?:bkash|nagad|বিকাশ|নগদ)\s*[:—–-]\s*)?(?:(?:(?:you\s+(?:have\s+)?)?received|(?:money|payment)\s+received|(?:আপনি\s+)?(?:পেমেন্ট\s+)?(?:পেয়েছেন|পেয়েছেন))[.!:।]?\s*(?:amount\s*[:=]?\s*)?(?:BDT|TK\.?|৳|টাকা)\s*[০-৯0-9]|(?:আপনি\s+)?[০-৯0-9,.]+\s*(?:টাকা|৳)\s*(?:পেয়েছেন|পেয়েছেন))"""
)
private val balance = Regex("""(?i)(?:\b(?:available\s+)?(?:balance|bal)\b|ব্যালেন্স|ব্যালান্স|স্থিতি)""")
private val unsafe = Regex("""[\p{Cc}&&[^\n]]|[\u202a-\u202e\u2066-\u2069\ufeff]""")

// Never persist raw notification objects, extras, address books or
// Android notification keys. Domain parsing and payment decisions stay in Mise.
internal class PhoneAlert private constructor(
    val app: AlertApp, val at: Long, val title: String, val text: String,
    val groupKey: String? = null
) {
    val key: String = if (groupKey != null)
        groupFingerprint("staff-group", groupKey, title, at.toString(), text)
    else MessageDigest.getInstance("SHA-256")
        .digest(listOf(app.wire, at.toString(), title, text).joinToString("\u0000").toByteArray())
        .joinToString("") { "%02x".format(it.toInt() and 255) }

    fun json(): JSONObject = JSONObject().put("app", app.wire).put("at", at)
        .put("title", title).put("text", text).apply { if (groupKey != null) put("groupKey", groupKey) }

    fun request(device: Enrollment) = if (groupKey != null)
        JSONObject().put("v", 1).put("action", "staff-group-message").put("deviceId", device.id)
            .put("groupKey", groupKey).put("sender", title).put("at", at).put("text", text).put("key", key)
    else JSONObject().put("v", 1).put("action", "phone-notification")
        .put("deviceId", device.id).put("key", key).put("alert", json())

    companion object {
        fun group(key: String, at: Long, sender: String, text: String): PhoneAlert? {
            if (!key.matches(Regex("[0-9a-f]{64}")) || at !in 1..253402300799999L ||
                groupSender("tel:$sender") == null || !staffReportCandidate(text) ||
                sensitive.containsMatchIn(Normalizer.normalize(text, Normalizer.Form.NFKC))) return null
            return PhoneAlert(AlertApp.GROUP, at, sender, text, key)
        }

        fun create(app: AlertApp, at: Long, heading: String, body: String): PhoneAlert? {
            if (at !in 1..253402300799999L || heading.length > 200 || body.length > 4096) return null
            val title = heading.trim()
            val text = body.replace("\r\n", "\n").trim()
            if (title.contains('\n') || unsafe.containsMatchIn(title) || unsafe.containsMatchIn(text)) return null
            val content = title + "\n" + text
            if (content.toByteArray().toString(Charsets.UTF_8) != content) return null
            val check = Normalizer.normalize(content, Normalizer.Form.NFKC)
                .replace(Regex("""\p{Cf}"""), "")
            if (sensitive.containsMatchIn(check)) return null
            return when (app) {
                AlertApp.GROUP -> null // Only the separately verified group path can construct these.
                AlertApp.DIALER -> if (title.isEmpty() || text.isNotEmpty()) null
                    else PhoneAlert(app, at, title, "")
                AlertApp.CHAT, AlertApp.BUSINESS -> if (title.isEmpty() || text.isEmpty()) null
                    else PhoneAlert(app, at, title, text)
                AlertApp.BKASH, AlertApp.NAGAD -> {
                    if (!receipt.containsMatchIn(text) || text.none { it.isDigit() }) return null
                    val original = balance.find(text)?.let { text.take(it.range.first).trimEnd() } ?: text
                    if (original.none { it.isDigit() }) return null
                    PhoneAlert(app, at, if (app == AlertApp.BKASH) "bKash" else "Nagad", original)
                }
            }
        }

        fun restore(obj: JSONObject): PhoneAlert {
            if (obj.text("app") == AlertApp.GROUP.wire) {
                obj.fields("app", "at", "title", "text", "groupKey")
                return requireNotNull(group(obj.text("groupKey"), obj.time("at"), obj.text("title"), obj.text("text")))
            }
            obj.fields("app", "at", "title", "text")
            val title = obj.text("title")
            val text = obj.text("text")
            val alert = requireNotNull(create(AlertApp.parse(obj.text("app")), obj.time("at"), title, text))
            require(alert.title == title && alert.text == text)
            return alert
        }
    }
}
