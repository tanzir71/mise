package app.mise.orderphone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class PhoneVault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "phone.v1"))
    private val queue = AtomicFile(File(context.noBackupFilesDir, "alerts.v1"))
    private val attendance = AtomicFile(File(context.noBackupFilesDir, "attendance.v1"))
    private val updates = AtomicFile(File(context.noBackupFilesDir, "updates.v1"))
    private val app = context.applicationContext
    private val alias = "mise.orderphone.device.v1"
    private val aad = (context.packageName + ":" + alias).toByteArray()
    private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    companion object {
        // Activity, worker and notification callbacks can have separate vault
        // instances. Never hold this lock for a network request.
        private val lock = Any()
    }

    private fun key(create: Boolean): SecretKey {
        (keys().getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        val spec = KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setKeySize(256)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(spec) }.generateKey()
    }

    private fun <T> read(target: AtomicFile, binding: ByteArray, limit: Int, decode: (ByteArray) -> T): T? {
        val input = try { target.openRead() } catch (e: FileNotFoundException) {
            if (target.baseFile.exists()) throw e
            return null
        }
        val bytes = input.use {
            require(it.channel.size() in 29L..(limit + 28L))
            it.readBytes()
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(binding)
        val plain = cipher.doFinal(bytes, 12, bytes.size - 12)
        try {
            return decode(plain)
        } finally {
            plain.fill(0)
        }
    }

    private fun write(target: AtomicFile, binding: ByteArray, create: Boolean, plain: ByteArray) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val sealed = try {
            cipher.init(Cipher.ENCRYPT_MODE, key(create))
            cipher.updateAAD(binding)
            cipher.doFinal(plain)
        } finally { plain.fill(0) }
        val iv = cipher.iv
        require(iv.size == 12)
        val out = target.startWrite()
        try {
            out.write(iv)
            out.write(sealed)
            target.finishWrite(out)
        } catch (problem: Exception) {
            target.failWrite(out)
            throw problem
        }
        check(target.readFully().contentEquals(iv + sealed))
    }

    fun load(): Enrollment? = synchronized(lock) {
        read(file, aad, 8192, Enrollment::restore)
    }

    fun save(value: Enrollment) = synchronized(lock) {
        val prior = load()
        if (prior != null) {
            require(prior.id == value.id && prior.token == value.token &&
                prior.shop.apiUrl == value.shop.apiUrl && prior.shop.publishableKey == value.shop.publishableKey)
            require(!prior.paired || (value.paired && prior.sources == value.sources))
        }
        write(file, aad, true, value.toPrivateBytes())
    }

    private fun binding(device: Enrollment, purpose: String): ByteArray {
        val current = checkNotNull(load())
        require(current.paired && device.paired && current.id == device.id && current.token == device.token &&
            current.expiresAt == device.expiresAt && current.sources == device.sources &&
            current.shop.apiUrl == device.shop.apiUrl && current.shop.publishableKey == device.shop.publishableKey)
        if (current.expiresAt <= System.currentTimeMillis()) throw AccessEnded()
        return aad + (":" + purpose + ":" + current.id + ":" + current.comparison()).toByteArray()
    }

    fun staffAddress(device: Enrollment) = synchronized(lock) {
        read(attendance, binding(device, "attendance.v1"), 1024) {
            AttendanceAddress(it.decodeToString(throwOnInvalidSequence = true))
        }
    }

    fun setStaffAddress(device: Enrollment, address: AttendanceAddress?) = synchronized(lock) {
        val purpose = binding(device, "attendance.v1")
        if (address != null) write(attendance, purpose, false, address.bytes())
        else {
            attendance.delete()
            check(!attendance.baseFile.exists())
        }
    }

    fun updateSettings(device: Enrollment): UpdateSettings? = synchronized(lock) {
        read(updates, binding(device, "updates.v1"), 2048, UpdateSettings::restore)
    }

    // Android may restart before its scheduler has persisted a new job. Keep
    // this check and repair under the same lock as opt-out and disconnect.
    fun restoreUpdateSchedule(device: Enrollment): UpdateSettings? = synchronized(lock) {
        updateSettings(device)?.also { PhoneUpdates.schedule(app) }
    }

    fun configureUpdates(device: Enrollment, value: UpdateSettings?) = synchronized(lock) {
        val purpose = binding(device, "updates.v1")
        if (value == null) {
            updates.delete()
            check(!updates.baseFile.exists())
            PhoneUpdates.stop(app)
        } else {
            PhoneUpdates.schedule(app)
            write(updates, purpose, false, value.bytes())
        }
    }

    // Save a reply only for the original enrollment and configuration. A
    // delayed request cannot restore a setting that was removed or replaced.
    fun finishUpdate(device: Enrollment, original: UpdateSettings, result: UpdateSettings): Boolean =
        synchronized(lock) {
            val current = updateSettings(device)
            if (current?.revision != original.revision || current.setup != result.setup) return@synchronized false
            write(updates, binding(device, "updates.v1"), false, result.bytes())
            true
        }

    private fun <T> alerts(device: Enrollment, change: (PhoneOutbox) -> Pair<PhoneOutbox?, T>): T =
        synchronized(lock) {
            val binding = binding(device, "alerts.v1")
            val box = read(queue, binding, PhoneOutbox.storageLimit) { PhoneOutbox.restore(device, it) }
                ?: PhoneOutbox()
            val (save, result) = change(box)
            if (save != null) write(queue, binding, false, save.bytes())
            result
        }

    fun select(device: Enrollment, apps: Set<AlertApp>) = alerts(device) { box ->
        box.select(device, apps, System.currentTimeMillis()) to Unit
    }

    fun start(device: Enrollment, apps: Set<AlertApp>, group: StaffGroup? = null) = alerts(device) { box ->
        box.start(device, apps, System.currentTimeMillis(), group) to Unit
    }

    fun status(device: Enrollment) = alerts(device) { box ->
        null to QueueStatus(box.listening, box.size, box.waiting, box.group, box.groupPending)
    }

    fun discardReports(device: Enrollment, key: String) = alerts(device) { box ->
        box.discardReports(key) to Unit
    }

    fun receiveNotification(device: Enrollment, packageId: String, dialer: String?, postedAt: Long,
                            read: (AlertApp, StaffGroup?) -> PhoneAlert?) = alerts(device) { box ->
        val result = box.receive(device, packageId, dialer, postedAt, System.currentTimeMillis()) { app ->
            read(app, box.group)
        }
        box.takeIf { result == QueueResult.SAVED } to result
    }

    fun next(device: Enrollment): PhoneAlert? = alerts(device) { box ->
        null to box.next(device, System.currentTimeMillis())
    }

    fun acknowledge(device: Enrollment, alert: PhoneAlert, reply: org.json.JSONObject) = alerts(device) { box ->
        box.acknowledge(device, alert, reply, System.currentTimeMillis())
        box to Unit
    }

    fun clear() = synchronized(lock) {
        keys().deleteEntry(alias)
        updates.delete()
        PhoneUpdates.stop(app)
        attendance.delete()
        queue.delete()
        file.delete()
        check(!file.baseFile.exists() && !queue.baseFile.exists() && !attendance.baseFile.exists() &&
            !updates.baseFile.exists())
    }
}
