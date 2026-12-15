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
                else view.postValue(PhoneView(stored))
            } catch (_: Exception) { locked() }
        }
    }

    private fun locked() {
        view.postValue(PhoneView(locked = true, message = "This phone can’t open its saved connection. Clear it and pair again."))
    }

    private fun forget(note: String) {
        try {
            vault.clear()
            view.postValue(PhoneView(message = note))
        } catch (_: Exception) { locked() }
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
