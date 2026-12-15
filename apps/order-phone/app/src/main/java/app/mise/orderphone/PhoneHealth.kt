package app.mise.orderphone

import org.json.JSONArray
import org.json.JSONObject

internal val AlertApp.label: String get() = when (this) {
    AlertApp.CHAT -> "WhatsApp"
    AlertApp.BUSINESS -> "WhatsApp Business"
    AlertApp.BKASH -> "bKash"
    AlertApp.NAGAD -> "Nagad"
    AlertApp.DIALER -> "Missed calls"
}

internal data class QueueStatus(
    val apps: Set<AlertApp> = emptySet(), val pending: Int = 0, val waiting: Int = 0
)

internal data class PhoneHealth(
    val apps: Set<AlertApp> = emptySet(),
    val connected: Boolean = false,
    val permitted: Boolean = false,
    val delivery: Boolean = false,
    val batteryRestricted: Boolean = false,
    val silent: Boolean = false
) {
    val state: String get() = when {
        apps.isEmpty() -> "stopped"
        !permitted -> "permission"
        !connected || !delivery -> "stopped"
        batteryRestricted -> "battery"
        silent && AlertApp.DIALER in apps -> "sound"
        else -> "ready"
    }

    fun channel(source: String): String = when {
        apps.none { it.source == source } -> "stopped"
        !permitted -> "permission"
        !connected || !delivery -> "stopped"
        else -> "listening"
    }
}

// Only the installation can confirm support. The response is tied to this
// enrollment and the exact, ordered set of requested channels.
internal fun checkReceiver(
    device: Enrollment, apps: Set<AlertApp>,
    transport: PhoneTransport = PhoneTransport(ShopTransport::capture)
) {
    require(device.paired && apps.isNotEmpty() && apps.all { it.source in device.sources })
    val sources = apps.map { it.source }.distinct().sorted()
    val reply = transport.send(device, JSONObject().put("v", 1).put("action", "phone-status")
        .put("deviceId", device.id).put("sources", JSONArray(sources)))
    reply.fields("v", "deviceId", "sources", "state")
    require(reply.time("v") == 1L && reply.text("deviceId") == device.id &&
        reply.text("state") == "available" && reply.getJSONArray("sources").sources() == sources)
}
