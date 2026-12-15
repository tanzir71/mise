package app.mise.orderphone

import java.io.ByteArrayInputStream
import java.net.URL
import java.security.cert.Certificate
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class UpdateManifestTest {
    private val site = "https://shop.example.test/mise/setup/"
    private val version = "0.5.0-preview.12"

    private fun entry(number: String = version, id: String = "order-phone"): JSONObject {
        val ext = if (id == "order-phone") ".apk" else ".zip"
        return JSONObject().put("id", id).put("name", "Device preview").put("version", number)
            .put("file", "$number/mise-$id-$number$ext").put("latest", "latest/mise-$id$ext")
            .put("bytes", 441122).put("sha256", "d".repeat(64))
    }

    private fun manifest(vararg entries: JSONObject) = JSONObject()
        .put("updatedAt", "2026-12-15T19:00:00.000Z").put("items", JSONArray(entries.toList()))
        .toString().toByteArray()

    private class Reply(
        url: URL, val payload: ByteArray, val code: Int = 200,
        val mime: String = "application/json; charset=utf-8", val length: Long = -1
    ) : HttpsURLConnection(url) {
        var closed = false
        var readBody = false
        override fun connect() {}
        override fun disconnect() { closed = true }
        override fun usingProxy() = false
        override fun getResponseCode() = code
        override fun getContentLengthLong() = length
        override fun getContentType() = mime
        override fun getInputStream(): ByteArrayInputStream {
            readBody = true
            return ByteArrayInputStream(payload)
        }
        override fun getCipherSuite() = "fixture"
        override fun getLocalCertificates(): Array<Certificate>? = null
        override fun getServerCertificates(): Array<Certificate> = emptyArray()
    }

    @Test fun comparesNumericPreviewsReleasesAndInstalledUpgrades() {
        assertTrue(isNewerVersion(version, "0.5.0-preview.9"))
        assertTrue(isNewerVersion("0.5.0", version))
        assertTrue(isNewerVersion("1.0.0-preview.1", "0.99.99"))
        assertFalse(isNewerVersion(version, version))
        assertFalse(isNewerVersion(version, "0.5.0"))
        assertFalse(isNewerVersion("0.5.0", "0.5.1-preview.1"))
        for (bad in listOf("v0.5.0", "0.5", "0.05.0", "0.5.0-preview.", "0.5.0-preview.01",
                "9999999999.0.0", "0.5.0+test", "0.5.0-alpha.1", "0.5.0\n"))
            assertTrue(runCatching { isNewerVersion(bad, version) }.isFailure)
    }

    @Test fun checksOnlyTheChosenPublicManifestAndNeverDownloadsTheApk() {
        for (base in listOf("https://shop.example.test/", "https://shop.example.test:8443/a-b/nested_1/")) {
            val calls = mutableListOf<Reply>()
            val found = ManifestRequest { url ->
                Reply(url, manifest(entry("9.9.9","extension"), entry())).also(calls::add)
            }.fetch(base + "setup/")
            assertEquals(version, found)
            val reply = calls.single()
            assertEquals(base + "downloads/manifest.json", reply.url.toString())
            assertEquals("GET", reply.requestMethod)
            assertEquals(setOf("Accept","Cache-Control"), reply.requestProperties.keys)
            assertFalse(reply.instanceFollowRedirects || reply.useCaches || reply.doOutput)
            assertTrue(reply.closed && reply.readBody)
            assertEquals(5000, reply.connectTimeout)
            assertEquals(5000, reply.readTimeout)
        }
    }

    @Test fun refusesUnsafeSetupAddressesBeforeOpeningAnything() {
        var calls = 0
        val request = ManifestRequest { calls++; error("Unexpected request") }
        for (bad in listOf("http://shop.test/setup/", "https://user@shop.test/setup/", site+"#shop",
                site+"?key=x", site+"../setup/", site+"%2e/setup/", site+"\\setup/", site+" /setup/",
                "https://shop.test/app/", "https://shop.test//setup/", "https://shop.test:443/setup/",
                "https://shop.test:65536/setup/", "https://shop.test/setup", "https://shop.test/"+"a".repeat(1000)+"/setup/"))
            assertTrue(runCatching { request.fetch(bad) }.isFailure)
        assertEquals(0, calls)
        assertEquals(1024, setupAddress("https://shop.test/"+"a".repeat(999)+"/setup/").length)
    }

    @Test fun rejectsAmbiguousMalformedAndCrossOriginDownloadEntries() {
        val valid = manifest(entry())
        assertEquals(version, manifestPhoneVersion(valid))
        for (bytes in listOf(manifest(), manifest(entry("1.0.0","extension")), manifest(entry(),entry()),
                manifest(entry().put("file","https://other.example.test/other.apk")),
                manifest(entry().put("latest","latest/fake.apk")), manifest(entry().put("bytes",0)),
                manifest(entry().put("bytes",1.2)), manifest(entry().put("sha256","missing")),
                manifest(entry().put("version","0.5.0-preview.10\n")), manifest(entry("1.2.3","untrusted")),
                valid+"{}".toByteArray(),valid+byteArrayOf(0xff.toByte())))
            assertTrue(runCatching { manifestPhoneVersion(bytes) }.isFailure)
    }

    @Test fun refusesRedirectsLargeStreamsAndWrongMediaAndCanCancel() {
        val url = URL(site)
        for (reply in listOf(Reply(url,manifest(entry()),302), Reply(url,manifest(entry()),401),
                Reply(url,manifest(entry()),mime="text/html"), Reply(url,manifest(entry()),length=16385))) {
            assertTrue(runCatching { ManifestRequest { reply }.fetch(site) }.isFailure)
            assertTrue(reply.closed && !reply.readBody)
        }
        val large = Reply(url, ByteArray(17000))
        assertTrue(runCatching { ManifestRequest { large }.fetch(site) }.isFailure)
        assertTrue(large.closed && large.readBody)
        val request = ManifestRequest { error("Unexpected network request") }
        request.cancel()
        assertTrue(request.cancelled)
        assertThrows(IllegalStateException::class.java) { request.fetch(site) }
    }

    @Test fun oneAutomaticCheckPerUtcDateAndFailuresRetainTheLastKnownUpdate() {
        val fresh = UpdateSettings(site)
        val at = 20000 * updateDay + 1000
        assertTrue(fresh.due(at))
        assertNull(fresh.available("0.5.0"))
        val found = fresh.result(version, at)
        assertFalse(found.due(at + updateDay - 1001))
        assertTrue(found.due(at + updateDay - 1000))
        assertTrue(found.due(at - 1))
        val failed = UpdateSettings.restore(found.result(null, at + updateDay).bytes())
        assertTrue(failed.failed)
        assertEquals(version, failed.available("0.5.0-preview.8"))
        assertNull(failed.available("0.5.0"))
        assertNotEquals(found.revision, failed.revision)
        assertNull(failed.result("0.4.0",at+updateDay).available("0.5.0-preview.8"))
        assertTrue(runCatching { UpdateSettings.restore(failed.bytes()+"x".toByteArray()) }.isFailure)
    }
}
