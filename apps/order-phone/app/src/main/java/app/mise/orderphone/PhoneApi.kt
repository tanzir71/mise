package app.mise.orderphone

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject

internal class AccessEnded : IOException("This phone needs a new invitation.")
internal class ReceiverDenied : IOException("Check the receiver and assigned apps.")

internal fun interface PhoneTransport {
    fun send(device: Enrollment, body: JSONObject): JSONObject
}

internal object ShopTransport : PhoneTransport {
    override fun send(device: Enrollment, body: JSONObject) = post(device, "device-access", body)
    fun capture(device: Enrollment, body: JSONObject) = post(device, "captures", body)

    private fun post(device: Enrollment, endpoint: String, body: JSONObject): JSONObject {
        val connection = URL(device.shop.apiUrl + "/functions/v1/" + endpoint)
            .openConnection() as HttpsURLConnection
        try {
            connection.apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 10000
                readTimeout = 10000
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Cache-Control", "no-store")
                setRequestProperty("apikey", device.shop.publishableKey)
                setRequestProperty("Authorization", "Bearer " + device.token)
            }
            val bytes = body.toString().toByteArray()
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }
            if (connection.responseCode == 401) throw AccessEnded()
            if (endpoint == "captures" && connection.responseCode == 403) throw ReceiverDenied()
            if (connection.responseCode != 200 || connection.contentLengthLong > 4096 ||
                !connection.contentType?.substringBefore(';')?.trim().equals("application/json", ignoreCase = true)) {
                throw IOException("The shop could not confirm the request.")
            }
            return connection.inputStream.use { input ->
                val buffer = ByteArray(1024)
                val result = ByteArrayOutputStream()
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    require(result.size() + n <= 4096)
                    result.write(buffer, 0, n)
                }
                jsonObject(result.toByteArray().decodeToString(throwOnInvalidSequence = true))
            }
        } finally {
            connection.disconnect()
        }
    }
}

internal class PhoneApi(
    private val channel: PhoneTransport = ShopTransport,
    private val now: () -> Long = System::currentTimeMillis
) {
    private fun validUntil(at: Long) {
        if (at <= now()) throw AccessEnded()
    }

    fun claim(device: Enrollment): Enrollment {
        require(!device.paired)
        validUntil(device.expiresAt)
        val input = JSONObject().put("action", "pair-companion").put("kind", "order-phone")
            .put("id", device.id).put("code", device.code)
        val result = channel.send(device, input)
        result.fields("v", "id", "kind", "state", "verification", "expiresAt", "sources")
        require(result.time("v") == 1L && result.text("id") == device.id &&
            result.text("kind") == "order-phone" && result.text("verification") == device.comparison())
        val expiry = result.time("expiresAt")
        validUntil(expiry)
        val sources = result.getJSONArray("sources").sources()
        val keep = when (result.text("state")) {
            "waiting" -> device.code
            "approved" -> null
            else -> error("Unknown pairing reply.")
        }
        return Enrollment(device.shop, device.id, device.token, keep, expiry, sources)
    }

    fun reportStopped(device: Enrollment) = report(device, PhoneHealth())

    fun report(device: Enrollment, health: PhoneHealth): Long {
        require(device.paired)
        validUntil(device.expiresAt)
        val lookup = channel.send(device, JSONObject().put("action", "companion").put("health", JSONObject.NULL))
        val request = validateVisit(device, lookup, true)
        validUntil(device.expiresAt)
        val sources = JSONArray()
        for (source in device.sources)
            sources.put(JSONObject().put("source", source).put("state", health.channel(source)))
        val report = JSONObject().put("requestId", request ?: JSONObject.NULL)
            .put("state", health.state).put("sources", sources)
        val ack = channel.send(device, JSONObject().put("action", "companion").put("health", report))
        require(validateVisit(device, ack, false) == request)
        validUntil(device.expiresAt)
        return ack.time("at")
    }

    private fun validateVisit(device: Enrollment, result: JSONObject, polling: Boolean): String? {
        result.fields("v", "deviceId", "requestId", "at", "command")
        require(result.time("v") == 1L && result.text("deviceId") == device.id)
        val request = if (result.isNull("requestId")) null else result.text("requestId").also { require(idValid(it)) }
        val at = result.time("at")
        if (!result.isNull("command")) {
            require(polling)
            val command = result.getJSONObject("command")
            command.fields("id", "deviceId", "at", "action", "sources")
            val sources = command.getJSONArray("sources").sources()
            require(command.text("id") == request && command.text("deviceId") == device.id &&
                command.text("action") == "report" && at - command.time("at") in 0..89999 &&
                sources.isNotEmpty() && sources.toSet() == device.sources.toSet())
        }
        return request
    }
}
