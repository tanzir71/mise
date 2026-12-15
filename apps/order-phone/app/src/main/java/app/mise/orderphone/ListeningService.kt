package app.mise.orderphone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.PowerManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.telecom.TelecomManager
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.MutableLiveData
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private const val indicator = "mise.shop.listening"
private const val pause = "app.mise.orderphone.PAUSE"

internal fun Context.notificationAccess() = if (Build.VERSION.SDK_INT >= 27)
    getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(
        ComponentName(this, PhoneNotifications::class.java))
else NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName)

internal fun Context.indicatorAllowed(): Boolean {
    val manager = getSystemService(NotificationManager::class.java)
    return manager.areNotificationsEnabled() &&
        manager.getNotificationChannel(indicator)?.importance != NotificationManager.IMPORTANCE_NONE
}

internal fun Context.batteryRestricted() =
    !getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

internal fun Context.ringerSilent() = getSystemService(AudioManager::class.java).ringerMode != AudioManager.RINGER_MODE_NORMAL

internal fun Context.online(): Boolean {
    val cm = getSystemService(ConnectivityManager::class.java)
    return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
}

internal data class ListeningStatus(
    val deviceId: String? = null,
    val queue: QueueStatus = QueueStatus(),
    val message: String = "",
    val checked: Long? = null
)

// The OS may bind this component independently of the operator's choice. It
// never enumerates prior notifications. A live, visible session is required.
class PhoneNotifications : NotificationListenerService() {
    override fun onListenerConnected() {
        listener = this
        ListeningService.current?.refresh()
    }

    override fun onListenerDisconnected() {
        if (listener === this) listener = null
        ListeningService.current?.refresh()
    }

    override fun onDestroy() {
        if (listener === this) listener = null
        super.onDestroy()
    }

    override fun onNotificationPosted(event: StatusBarNotification) {
        if (listener !== this || event.user != android.os.Process.myUserHandle()) return
        ListeningService.current?.posted(event)
    }

    companion object {
        @Volatile private var listener: PhoneNotifications? = null
        internal val connected get() = listener != null
    }
}

class ResumeListening : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val result = goAsync()
        val app = context.applicationContext
        Thread {
            try {
                val vault = PhoneVault(app)
                val device = vault.load() ?: return@Thread
                if (device.paired) runCatching { vault.restoreUpdateSchedule(device) }
                if (device.paired && vault.status(device).apps.isNotEmpty() &&
                    app.notificationAccess() && app.indicatorAllowed()) ListeningService.launch(app)
            } catch (_: Exception) {
                // A locked phone or a platform restriction needs a manual start.
            } finally { result.finish() }
        }.start()
    }
}

class ListeningService : Service() {
    companion object {
        @Volatile internal var current: ListeningService? = null
            private set
        internal val status = MutableLiveData(ListeningStatus())
        internal fun launch(context: Context) {
            context.startForegroundService(Intent(context, ListeningService::class.java))
        }
    }

    private val vault by lazy { PhoneVault(applicationContext) }
    private val delivery by lazy { AlertDelivery(vault) }
    private val api = PhoneApi()
    private val network = Executors.newSingleThreadScheduledExecutor()
    private val intake = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue(64))
    private val queued = AtomicBoolean()
    private val closing = AtomicBoolean()
    private val overflow = AtomicBoolean()
    @Volatile private var device: Enrollment? = null
    @Volatile private var apps = emptySet<AlertApp>()
    @Volatile private var groupChat: AlertApp? = null
    @Volatile private var checked: Long? = null
    private var notified = ""

    override fun onBind(intent: Intent?) = null

    private fun notice(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, OrderPhoneActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 1, Intent(this, ListeningService::class.java).setAction(pause),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, indicator)
            .setSmallIcon(R.drawable.ic_listening).setContentTitle("Mise Order Phone")
            .setContentText(text).setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(Notification.Action.Builder(null, "Pause listening", stop).build()).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == pause) {
            pauseNow()
            return START_NOT_STICKY
        }
        if (current === this) {
            refresh()
            return START_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(indicator, "Shop listening status",
            NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        try {
            startForeground(45, notice("Checking your saved app choices…"))
        } catch (_: RuntimeException) {
            pauseNow("Listening is off. Allow the service notice and start again.")
            return START_NOT_STICKY
        }
        current = this
        network.execute {
            try {
                val saved = checkNotNull(vault.load())
                val state = vault.status(saved)
                if (state.apps.isEmpty() || !permitted()) {
                    pauseNow("Listening is off. Check the phone permissions.", PhoneHealth(state.apps))
                    return@execute
                }
                if (closing.get()) return@execute
                device = saved
                groupChat = state.group?.chat?.takeIf { AlertApp.GROUP in state.apps }
                apps = state.apps
                publish(state,"Connecting to your shop…")
                network.scheduleWithFixedDelay({ tick() }, 0, 30, TimeUnit.SECONDS)
            } catch (_: Exception) { pauseNow("Listening is off. Check your saved connection.") }
        }
        return START_STICKY
    }

    private fun permitted() = notificationAccess() && indicatorAllowed()

    private fun active(phone: Enrollment) = !closing.get() && current === this &&
        device === phone && apps.isNotEmpty() && System.currentTimeMillis() < phone.expiresAt

    private fun publish(state: QueueStatus, text: String) {
        val phone = device ?: return
        if (!active(phone)) return
        status.postValue(ListeningStatus(phone.id, state, text, checked))
        if (text != notified && indicatorAllowed()) {
            startForeground(45, notice(text))
            notified = text
        }
    }

    internal fun posted(event: StatusBarNotification) {
        val phone = device ?: return
        if (!active(phone)) return
        val dialer = if (AlertApp.DIALER in apps)
            getSystemService(TelecomManager::class.java)?.defaultDialerPackage else null
        val app = AlertApp.identify(event.packageName, dialer) ?: return
        if (app !in apps && app != groupChat) return
        try {
            intake.execute {
                try {
                    if (!active(phone) || !PhoneNotifications.connected || !permitted() || (app !in apps && app != groupChat)) return@execute
                    when (vault.receivePosted(phone, event, dialer)) {
                        QueueResult.SAVED -> refresh()
                        QueueResult.FULL -> { overflow.set(true); refresh() }
                        else -> Unit
                    }
                } catch (_: Exception) {
                    overflow.set(true)
                    refresh()
                }
            }
        } catch (_: RejectedExecutionException) { overflow.set(true); refresh() }
    }

    internal fun refresh() {
        if (closing.get() || !queued.compareAndSet(false, true)) return
        try {
            network.execute {
                queued.set(false)
                tick()
            }
        } catch (_: RejectedExecutionException) { queued.set(false) }
    }

    private fun tick() {
        val phone = device ?: return
        if (closing.get()) return
        try {
            if (!active(phone)) throw AccessEnded()
            if (!permitted()) {
                pauseNow("Listening is off. Restore notification access and the service notice.", PhoneHealth(apps))
                return
            }
            val state = vault.status(phone)
            if (state.apps != apps) { pauseNow(); return }
            if (!online()) {
                publish(state, "Offline · selected alerts wait on this phone.")
                return
            }
            checkReceiver(phone, state.apps, group = state.group)
            var sent = 0
            while (active(phone) && permitted() && sent < 10 && delivery.sendNext(phone)) sent++
            if (!active(phone)) return
            val remaining = vault.status(phone)
            val health = PhoneHealth(apps, PhoneNotifications.connected, permitted(),
                remaining.waiting == 0 && !overflow.get(), batteryRestricted(), ringerSilent())
            checked = api.report(phone, health)
            val text = when {
                overflow.get() -> "Some alerts may be missing. Check the original apps."
                !health.connected -> "Waiting for Android notification access."
                remaining.waiting > 0 -> "Sending queued alerts…"
                else -> "Listening for selected shop alerts."
            }
            publish(remaining, text)
            if (remaining.waiting > 0) refresh()
        } catch (_: AccessEnded) {
            pauseNow("Access ended. Check this phone’s approval in Mise.")
        } catch (_: ReceiverDenied) {
            pauseNow("Listening is off. Check your shop receiver and assigned apps.")
        } catch (_: Exception) {
            try { publish(vault.status(phone), "Delivery unconfirmed. Check the original apps.") }
            catch (_: Exception) { pauseNow("Listening is off. Check your saved connection.") }
        }
    }

    internal fun pauseNow(
        message: String = "Listening is off. Pending alerts stay on this phone.",
        health: PhoneHealth = PhoneHealth()
    ) {
        if (!closing.compareAndSet(false, true)) return
        apps = emptySet()
        intake.shutdownNow()
        network.shutdownNow()
        Thread {
            var note = message
            var saved: Enrollment? = null
            var queue = QueueStatus()
            try {
                saved = device ?: vault.load()
                if (saved != null && saved.paired) {
                    vault.select(saved, emptySet())
                    queue = vault.status(saved)
                }
            } catch (_: AccessEnded) {
                note = "Access expired. Pair this phone again."
            } catch (_: Exception) {
                note = "Listening stopped. Clear the connection if the phone cannot save this choice."
            }
            status.postValue(ListeningStatus(saved?.id, queue, note))
            stopSelf()
            if (saved != null && saved.paired && runCatching { online() }.getOrDefault(false))
                runCatching { api.report(saved, health) }
        }.start()
    }

    override fun onDestroy() {
        closing.set(true)
        if (current === this) current = null
        intake.shutdownNow()
        network.shutdownNow()
        super.onDestroy()
    }
}
