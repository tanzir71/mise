package app.mise.orderphone

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.MutableLiveData
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

internal const val updateJobId = 4508

// Separate from the notification worker and its queue. The OS job contains
// no address, device ID, credentials or payload.
internal object PhoneUpdates {
    private val network = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    val changed = MutableLiveData<String>()
    @Volatile private var active: ManifestRequest? = null

    fun schedule(context: Context) {
        val jobs = context.getSystemService(JobScheduler::class.java)
        if (jobs.getPendingJob(updateJobId) != null) return
        val daily = JobInfo.Builder(updateJobId, ComponentName(context, UpdateJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .setPeriodic(updateDay)
            .build()
        check(jobs.schedule(daily) == JobScheduler.RESULT_SUCCESS)
    }

    fun stop(context: Context) {
        runCatching { context.getSystemService(JobScheduler::class.java).cancel(updateJobId) }
        active?.cancel()
    }

    fun checkNow(
        vault: PhoneVault, device: Enrollment, expected: UpdateSettings,
        request: ManifestRequest, manual: Boolean, now: () -> Long = System::currentTimeMillis
    ): Boolean {
        val saved = vault.updateSettings(device) ?: return false
        if (saved.revision != expected.revision || request.cancelled || (!manual && !saved.due(now()))) return false
        val latest = try { request.fetch(saved.setup) } catch (_: Exception) { null }
        if (request.cancelled) return false
        return vault.finishUpdate(device, saved, saved.result(latest, now()))
    }

    fun enqueue(
        context: Context, request: ManifestRequest = ManifestRequest(),
        manualRevision: String? = null, finished: () -> Unit = {}
    ) {
        val app = context.applicationContext
        network.execute {
            active = request
            try {
                val vault = PhoneVault(app)
                val device = vault.load() ?: return@execute
                if (!device.paired || device.expiresAt <= System.currentTimeMillis()) return@execute
                val settings = vault.updateSettings(device) ?: return@execute
                if (manualRevision != null && manualRevision != settings.revision) return@execute
                if (checkNow(vault, device, settings, request, manualRevision != null))
                    changed.postValue(device.id)
            } catch (_: Exception) {
                // An expired or unreadable enrollment grants no network access.
            } finally {
                active = null
                main.post { finished() }
            }
        }
    }
}

class UpdateJob : JobService() {
    private var running: ManifestRequest? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val network = if (Build.VERSION.SDK_INT >= 28) params.network else null
        val request = ManifestRequest { url ->
            (network?.openConnection(url) ?: url.openConnection()) as HttpsURLConnection
        }
        running = request
        PhoneUpdates.enqueue(this, request) {
            if (running === request) {
                running = null
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        running = null
        return true
    }
}
