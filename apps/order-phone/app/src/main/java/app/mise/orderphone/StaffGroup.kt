package app.mise.orderphone

import org.json.JSONObject
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Locale

internal fun groupFingerprint(vararg fields: String): String =
    MessageDigest.getInstance("SHA-256")
        .digest(fields.joinToString("\u0000").toByteArray())
        .joinToString("") { "%02x".format(it.toInt() and 255) }

// A title is only a filter. The receiver also requires the assigned channel,
// the sender's opted-in number and a human decision on every report.
internal class StaffGroup(val chat: AlertApp, val title: String) {
    init {
        require(chat == AlertApp.CHAT || chat == AlertApp.BUSINESS)
        require(title.length in 1..80 && title == title.trim() &&
            !Regex("""[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]""").containsMatchIn(title))
    }

    val key = groupFingerprint(chat.wire, title)
    fun json(): JSONObject = JSONObject().put("app", chat.wire).put("title", title)

    companion object {
        fun restore(value: JSONObject): StaffGroup {
            value.fields("app","title")
            return StaffGroup(AlertApp.parse(value.text("app")), value.text("title"))
        }
    }
}

// Discard ordinary group chat on the phone. Keep this narrow grammar aligned
// with staffGroupCandidate. Only the backend can map people or stock items.
private val arrival = Regex("""(?:here|in|i am here|i'm here|arrived|reached|at the shop|(?:আমি )?(?:চলে )?এসেছি|আমি দোকানে|(?:ami )?(?:chole )?(?:eshechi|aisi)|ami dokan e)""")
private val delay = Regex("""(?:(?:(?:i am |i'm )?running |i am |i'm |i'll be |i will be )?(?:[1-9]\d{0,2} min(?:ute)?s? )?late|(?:আমার |আমি )?(?:[1-9]\d{0,2} মিনিট )?(?:দেরি|দেরী) (?:হবে|হচ্ছে|করব)|(?:ami )?(?:[1-9]\d{0,2} min )?deri hobe)(?:(?:, ?| )(?:traffic|জ্যাম|জ্যামে আটকে আছি))?""")
private val lowStock = Regex("""[\p{L}\p{M}\p{Nd}][\p{L}\p{M}\p{Nd} '()/-]* (?:প্রায় শেষ|শেষ হয়ে যাচ্ছে|শেষ|কম আছে|প্রায় ফুরিয়ে গেছে|(?:is )?(?:almost (?:over|out|finished)|running low|low)|shesh|pray shesh)""")
private val hidden = Regex("""[\p{C}\p{Zl}\p{Zp}]""")
private val spaces = Regex("""[\s\p{Zs}]+""")
private val banglaDigit = Regex("[০-৯]")
private val fullNumber = Regex("""\+[1-9][0-9]{6,14}""")

internal fun groupSender(uri: String?): String? {
    if (uri == null || !uri.startsWith("tel:")) return null
    return uri.removePrefix("tel:").takeIf(fullNumber::matches)
}

internal fun staffReportCandidate(input: String): Boolean {
    if (input.length !in 1..160 || hidden.containsMatchIn(input) || input != input.trim()) return false
    val line = Normalizer.normalize(input, Normalizer.Form.NFKC).lowercase(Locale.ROOT)
        .replace(banglaDigit) { (it.value[0] - '০').toString() }
        .replace(spaces, " ").replace('’', '\'').replace(Regex("[.!।]$"), "").trimEnd()
    return arrival.matches(line) || delay.matches(line) || lowStock.matches(line)
}
