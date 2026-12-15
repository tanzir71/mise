package app.mise.orderphone

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.MutableLiveData
import java.util.concurrent.Executors

internal class PhoneView(
    val device: Enrollment? = null,
    val message: String = "",
    val busy: Boolean = false,
    val locked: Boolean = false,
    val lastCheck: Long? = null
)

internal class PhoneModel(app: Application) : AndroidViewModel(app) {
    private val vault = PhoneVault(app)
    private val api = PhoneApi()
    private val context = app
    var choices = emptySet<AlertApp>()
    var noticeRequested = false
    var staffAddress: AttendanceAddress? = null
        private set
    var queue = QueueStatus()
        private set
    val view = MutableLiveData(PhoneView(busy = true, message = "Opening this phone…"))

    companion object {
        // Serialize saves and disconnects, including activity recreation.
        private val jobs = Executors.newSingleThreadExecutor()
    }

    init {
        jobs.execute {
            try {
                val stored = vault.load()
                if (stored != null && stored.expiresAt <= System.currentTimeMillis()) forget("Access expired. Pair this phone again.")
                else {
                    if (stored?.paired == true) {
                        queue = vault.status(stored)
                        choices = queue.apps
                        // Optional attendance setup must never block alert recovery.
                        staffAddress = runCatching { vault.staffAddress(stored) }.getOrNull()
                    }
                    val live = ListeningService.status.value?.takeIf { it.deviceId != null && it.deviceId == stored?.id }
                    view.postValue(PhoneView(stored, live?.message.orEmpty(), lastCheck = live?.checked))
                }
            } catch (_: Exception) { locked() }
        }
    }

    private fun locked() {
        view.postValue(PhoneView(locked = true, message = "This phone can’t open its saved connection. Clear it and pair again."))
    }

    private fun forget(note: String) {
        try {
            ListeningService.current?.pauseNow()
            vault.clear()
            staffAddress = null
            choices = emptySet()
            queue = QueueStatus()
            view.postValue(PhoneView(message = note))
        } catch (_: Exception) { locked() }
    }

    fun setStaffAddress(device: Enrollment, address: AttendanceAddress?) {
        val current = view.value ?: return
        if (current.busy || current.device !== device || !device.paired) return
        view.value = PhoneView(device, busy = true, message = "Saving staff setup…")
        jobs.execute {
            try {
                vault.setStaffAddress(device, address)
                staffAddress = address
                view.postValue(current)
            } catch (_: AccessEnded) {
                forget("Access ended. Pair this phone again.")
            } catch (_: Exception) {
                view.postValue(PhoneView(device, "Couldn’t save staff setup. Ask the manager to log your arrival in Team."))
            }
        }
    }

    fun listen() {
        val current = view.value ?: return
        val device = current.device ?: return
        val apps = choices.toSet()
        if (current.busy || !device.paired || apps.isEmpty() || ListeningService.current != null) return
        view.value = PhoneView(device, busy = true, message = "Checking the receiver before listening…")
        jobs.execute {
            try {
                checkReceiver(device, apps)
                check(context.notificationAccess() && context.indicatorAllowed())
                vault.start(device, apps)
                try {
                    ListeningService.launch(context)
                } catch (e: Exception) {
                    vault.select(device, emptySet())
                    throw e
                }
                queue = vault.status(device)
                view.postValue(PhoneView(device, "Starting the service…"))
            } catch (_: AccessEnded) {
                forget("Access ended. Pair this phone again.")
            } catch (_: Exception) {
                view.postValue(PhoneView(device, "Could not start. Check the shop receiver, connection and permissions. Use the original apps."))
            }
        }
    }

    fun pause() {
        val current = view.value ?: return
        val device = current.device ?: return
        if (current.busy) return
        val service = ListeningService.current
        if (service != null) {
            service.pauseNow()
            return
        }
        view.value = PhoneView(device, busy = true, message = "Pausing listening…")
        jobs.execute {
            try {
                vault.select(device, emptySet())
                queue = vault.status(device)
                view.postValue(PhoneView(device, "Listening is off. Pending alerts stay on this phone."))
            } catch (_: Exception) { locked() }
        }
    }

    fun update(status: ListeningStatus) {
        val old = view.value ?: return
        val device = old.device ?: return
        if (old.busy || !device.paired || status.deviceId != device.id) return
        queue = status.queue
        view.value = PhoneView(device, status.message, lastCheck = status.checked ?: old.lastCheck)
    }

    fun disconnect() {
        if (view.value?.busy != false) return
        view.value = PhoneView(busy = true, message = "Clearing this phone…")
        jobs.execute { forget("Local access cleared. Revoke this phone in Manage devices too.") }
    }

    fun connect(invitation: Invitation? = null) {
        val current = view.value ?: return
        if (current.busy || current.locked || (current.device == null) != (invitation != null)) return
        val original = current.device ?: Enrollment.prepare(requireNotNull(invitation))
        view.value = PhoneView(original, busy = true, message = "Checking with your shop…")
        jobs.execute {
            if (invitation != null) {
                try {
                    // Persist the exact request before I/O so a lost reply can
                    // never silently create a second identity on retry.
                    vault.save(original)
                } catch (_: Exception) {
                    locked()
                    return@execute
                }
            }
            var device = original
            try {
                if (!device.paired) {
                    val received = api.claim(device)
                    vault.save(received)
                    device = received
                }
                if (device.paired) {
                    val checked = api.reportStopped(device)
                    view.postValue(PhoneView(device, "Connection confirmed. Listening is off.", lastCheck = checked))
                } else {
                    view.postValue(PhoneView(device, "Waiting for approval in Mise."))
                }
            } catch (_: AccessEnded) {
                forget("Access ended or the invitation expired. Ask for a new order phone QR.")
            } catch (_: Exception) {
                view.postValue(PhoneView(device, "No confirmation yet. Check your connection and retry this same request."))
            }
        }
    }
}
