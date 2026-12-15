package app.mise.orderphone

import org.json.JSONArray
import org.json.JSONObject

internal enum class QueueResult { SAVED, DUPLICATE, IGNORED, FULL }

// All queue mutations run under PhoneVault's lock. A pending observation
// survives a pause, but cannot be sent until its exact app is enabled again.
internal class PhoneOutbox private constructor(
    private val enabled: Set<AlertApp>, private val since: Long,
    private val pending: MutableList<PhoneAlert>, private val recent: MutableList<String>,
    private val running: Boolean = false, val group: StaffGroup? = null
) {
    constructor() : this(emptySet(), 0, mutableListOf(), mutableListOf())
    val size get() = pending.size
    val groupPending get() = pending.count { it.app == AlertApp.GROUP }

    fun discardReports(expected: String): PhoneOutbox {
        require(!running && enabled.isEmpty() && expected == group?.key)
        return PhoneOutbox(emptySet(), since, pending.filterTo(mutableListOf()) { it.app != AlertApp.GROUP },
            recent.toMutableList())
    }
    val listening get() = if (running) enabled.toSet() else emptySet()
    val waiting get() = if (running) pending.count { it.app in enabled } else 0

    fun select(device: Enrollment, apps: Set<AlertApp>, now: Long): PhoneOutbox {
        require(device.paired && now in 1 until device.expiresAt)
        require(apps.all { it.source in device.sources })
        return PhoneOutbox(apps.toSet(), now, pending.toMutableList(), recent.toMutableList(), group = group.takeIf { groupPending > 0 || AlertApp.GROUP in apps })
    }

    fun start(device: Enrollment, apps: Set<AlertApp>, now: Long, selected: StaffGroup? = null): PhoneOutbox {
        require(apps.isNotEmpty())
        val ready = select(device, apps, now)
        val nextGroup = if (AlertApp.GROUP in apps) requireNotNull(selected) else ready.group
        // Do not release a previous group's queued reports to a new group.
        require(pending.none { it.groupKey != null && it.groupKey != nextGroup?.key })
        return PhoneOutbox(ready.enabled, now, ready.pending, ready.recent, true, nextGroup)
    }

    private fun permits(device: Enrollment, app: AlertApp, now: Long): Boolean =
        device.paired && app in enabled && app.source in device.sources &&
            now in since until device.expiresAt

    fun receive(
        device: Enrollment, packageId: String, dialer: String?, postedAt: Long, now: Long,
        read: (AlertApp) -> PhoneAlert?
    ): QueueResult {
        val app = AlertApp.identify(packageId, dialer) ?: return QueueResult.IGNORED
        if (postedAt !in since..now + 60000) return QueueResult.IGNORED
        val grouped = if (group?.chat == app && permits(device, AlertApp.GROUP, now))
            read(AlertApp.GROUP) else null
        val alert = if (grouped != null) {
            if (grouped.app != AlertApp.GROUP || grouped.groupKey != group?.key) return QueueResult.IGNORED
            grouped
        } else {
            if (!permits(device, app, now)) return QueueResult.IGNORED
            read(app)?.takeIf { it.app == app } ?: return QueueResult.IGNORED
        }
        if (alert.at !in since..postedAt + 60000 || alert.at > now + 60000)
            return QueueResult.IGNORED
        if (alert.key in recent || pending.any { it.key == alert.key }) return QueueResult.DUPLICATE
        if (pending.size >= maxEntries) return QueueResult.FULL
        pending.add(alert)
        if (bytes().let { data -> try { data.size > maxBytes } finally { data.fill(0) } }) {
            pending.removeAt(pending.lastIndex)
            return QueueResult.FULL
        }
        return QueueResult.SAVED
    }

    fun next(device: Enrollment, now: Long): PhoneAlert? =
        pending.firstOrNull { permits(device, it.app, now) }

    fun acknowledge(device: Enrollment, alert: PhoneAlert, reply: JSONObject, now: Long) {
        require(permits(device, alert.app, now))
        require(reply.time("v") == 1L && reply.text("deviceId") == device.id && reply.text("key") == alert.key)
        if (alert.app == AlertApp.GROUP) {
            reply.fields("v", "deviceId", "key", "state")
            require(reply.text("state") == "received" && alert.groupKey == group?.key)
        } else {
            reply.fields("v", "deviceId", "key", "captureId", "state")
            require(idValid(reply.text("captureId")) && reply.text("state") in listOf("accepted", "existing"))
        }
        val index = pending.indexOfFirst { it.key == alert.key }
        require(index >= 0)
        pending.removeAt(index)
        recent.add(alert.key)
        if (recent.size > maxRecent) recent.removeAt(0)
    }

    fun bytes(): ByteArray = JSONObject().put("v", if (group == null) 2 else 3).put("running", running)
        .apply { if (group != null) put("group", group.json()) }
        .put("apps", JSONArray(enabled.map { it.wire })).put("since", since)
        .put("pending", JSONArray(pending.map { it.json() })).put("recent", JSONArray(recent))
        .toString().toByteArray()

    companion object {
        private const val maxEntries = 100
        private const val maxRecent = 256
        private const val maxBytes = 512 * 1024
        // Reserve room for key history and consent changes even at saturation.
        const val storageLimit = maxBytes + maxRecent * 70 + 1024

        fun restore(device: Enrollment, bytes: ByteArray): PhoneOutbox {
            require(device.paired && bytes.size in 1..storageLimit)
            val state = jsonObject(bytes.decodeToString(throwOnInvalidSequence = true))
            var group: StaffGroup? = null
            val running = when (state.time("v")) {
                3L -> {
                    state.fields("v", "apps", "since", "pending", "recent", "running", "group")
                    require("staff-group" in device.sources)
                    group = StaffGroup.restore(state.getJSONObject("group"))
                    state.get("running") as Boolean
                }
                1L -> {
                    state.fields("v", "apps", "since", "pending", "recent")
                    false // A preview queue is never permission to listen.
                }
                2L -> {
                    state.fields("v", "apps", "since", "pending", "recent", "running")
                    state.get("running") as Boolean
                }
                else -> error("Unknown alert storage.")
            }
            val apps = state.getJSONArray("apps")
            val items = state.getJSONArray("pending")
            val hashes = state.getJSONArray("recent")
            require(apps.length() <= AlertApp.entries.size && items.length() <= maxEntries &&
                hashes.length() <= maxRecent)
            val enabled = List(apps.length()) { AlertApp.parse(apps.get(it) as String) }.toSet()
            val since = state.time("since")
            require(enabled.size == apps.length() && enabled.all { it.source in device.sources })
            require(enabled.isEmpty() || since in 1 until device.expiresAt)
            val pending = MutableList(items.length()) { PhoneAlert.restore(items.getJSONObject(it)) }
            require(pending.all { it.app.source in device.sources && it.at < device.expiresAt + 60000 })
            val recent = MutableList(hashes.length()) { hashes.get(it) as String }
            require(recent.all { it.matches(Regex("[0-9a-f]{64}")) })
            require((pending.map { it.key } + recent).toSet().size == pending.size + recent.size)
            require(!running || enabled.isNotEmpty())
            require(AlertApp.GROUP !in enabled || group != null)
            require(pending.all { it.groupKey == null || it.groupKey == group?.key })
            return PhoneOutbox(enabled, since, pending, recent, running, group)
        }
    }
}
