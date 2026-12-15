package app.mise.orderphone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class PhoneVault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "phone.v1"))
    private val alias = "mise.orderphone.device.v1"
    private val aad = (context.packageName + ":" + alias).toByteArray()
    private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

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

    fun load(): Enrollment? {
        if (!file.baseFile.exists()) return null
        require(file.baseFile.length() in 29..8192)
        val bytes = file.readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(aad)
        val plain = cipher.doFinal(bytes, 12, bytes.size - 12)
        try {
            return Enrollment.restore(plain)
        } finally {
            plain.fill(0)
        }
    }

    fun save(value: Enrollment) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        cipher.updateAAD(aad)
        val iv = cipher.iv
        require(iv.size == 12)
        val plain = value.toPrivateBytes()
        val sealed = try { cipher.doFinal(plain) } finally { plain.fill(0) }
        val out = file.startWrite()
        try {
            out.write(iv)
            out.write(sealed)
            file.finishWrite(out)
        } catch (problem: Exception) {
            file.failWrite(out)
            throw problem
        }
    }

    fun clear() {
        keys().deleteEntry(alias)
        file.delete()
        check(!file.baseFile.exists())
    }
}
