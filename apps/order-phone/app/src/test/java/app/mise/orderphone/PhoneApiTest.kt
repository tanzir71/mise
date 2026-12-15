package app.mise.orderphone

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.io.File
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PhoneApiTest {
    private val shop = Shop("https://phone.example.test", "sb_publishable_fixture")
    private val invite = Invitation(shop, "a".repeat(64))
    private fun qr() = JSONObject().put("v", 1).put("kind", "order-phone")
        .put("connection", shop.json()).put("code", invite.code)

    @Test fun scansTheVisiblePixelsOfAPaddedCameraFrameAndRejectsWrongKinds() {
        val decoder = InvitationDecoder()
        fun scan(payload: String): Invitation {
            val image = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, 512, 512)
            val stride = 544
            // The camera can omit the padding after its last visible row.
            val bytes = ByteArray(511 * stride + 512)
            for (y in 0..511) for (x in 0..511) {
                bytes[y * stride + x] = if (image[x, y]) 0 else -1
            }
            return decoder.decode(bytes, stride, 512, 512)
        }
        val result = scan(qr().toString())
        assertEquals(shop.apiUrl, result.shop.apiUrl)
        assertEquals(shop.publishableKey, result.shop.publishableKey)
        assertEquals(invite.code, result.code)
        assertThrows(Exception::class.java) { scan(qr().put("kind", "extension").toString()) }
        assertThrows(Exception::class.java) { decoder.decode(ByteArray(32), 32, 32, 2) }
    }

    @Test fun checksTheExactShopAndPhoneQrBeforeSendingAnything() {
        assertEquals(shop.apiUrl, Invitation.read(qr().toString()).shop.apiUrl)
        for (text in listOf(qr().put("v", "1").toString(), qr().put("kind", "extension").toString(),
            qr().put("code", "123456").toString(), qr().put("token", "extra").toString(),
            qr().toString() + "{}", "x".repeat(5000))) {
            assertThrows(Exception::class.java) { Invitation.read(text) }
        }
        for (url in listOf("http://local.example.test", shop.apiUrl + "/other", shop.apiUrl + "?id=x",
            shop.apiUrl + "#x", "https://guest@phone.example.test", "file:///tmp", "https://x:87777")) {
            assertThrows(Exception::class.java) { Shop(url, shop.publishableKey) }
        }
        assertThrows(Exception::class.java) { Shop(shop.apiUrl, "private") }
    }

    @Test fun aRetryRestoresTheSameRequestWithoutLoggingSecrets() {
        val a = Enrollment.prepare(invite)
        val b = Enrollment.restore(a.toPrivateBytes())
        assertTrue(idValid(b.id))
        assertEquals(a.id, b.id)
        assertEquals(a.token, b.token)
        assertEquals(a.comparison(), b.comparison())
        assertTrue(b.comparison().matches(Regex("[A-F0-9]{4}(-[A-F0-9]{4}){3}")))
        assertFalse(b.toString().contains(a.token))
        assertFalse(b.toString().contains(invite.code))
        assertNotEquals(a.token, Enrollment.prepare(invite).token)
        assertNotEquals(a.id, Enrollment.prepare(invite).id)
    }

    @Test fun expiresAndRejectsSpoofedApprovals() {
        val device = Enrollment.prepare(invite, 1000)
        val api = PhoneApi(PhoneTransport { _, _ -> error("Expired requests never go out") }) { 601000 }
        assertThrows(AccessEnded::class.java) { api.claim(device) }
        val result = JSONObject().put("v", 1).put("kind", "order-phone").put("id", device.id)
            .put("state", "approved").put("verification", device.comparison())
            .put("sources", JSONArray().put("calls")).put("expiresAt", 100000)
        for ((key, value) in listOf("verification" to "AAAA-BBBB-CCCC-DDDD", "state" to "waiting",
            "kind" to "extension", "id" to newId(), "expiresAt" to 1, "sources" to JSONArray(),
            "sources" to JSONArray().put("foodpanda"), "sources" to JSONArray().put("calls").put("calls"))) {
            val invalid = JSONObject(result.toString()).put(key, value)
            val client = PhoneApi(PhoneTransport { _, _ -> invalid }) { 2000 }
            assertThrows(Exception::class.java) { client.claim(device) }
        }
        val accepted = PhoneApi(PhoneTransport { _, _ -> result }) { 2000 }.claim(device)
        assertTrue(accepted.paired)
        assertNull(accepted.code)
        assertFalse(accepted.toPrivateBytes().decodeToString().contains(invite.code))
    }

    @Test fun rejectsStaleAndCrossDeviceReports() {
        val a = Enrollment.prepare(invite)
        val device = Enrollment(shop, a.id, a.token, null, 1000000, listOf("calls"))
        val request = newId()
        fun bad(command: Any, id: String) {
            val client = PhoneApi(PhoneTransport { _, _ ->
                JSONObject().put("v", 1).put("deviceId", id).put("at", 100000)
                    .put("requestId", request).put("command", command)
            }) { 100000 }
            assertThrows(Exception::class.java) { client.reportStopped(device) }
        }
        val command = JSONObject().put("id", request).put("deviceId", device.id).put("at", 10000)
            .put("action", "report").put("sources", JSONArray().put("calls"))
        bad(command, device.id)
        bad(JSONObject.NULL, newId())
        bad(command.put("at", 99999).put("action", "open-tabs"), device.id)
        bad(command.put("action", "report").put("sources", JSONArray().put("bkash")), device.id)
    }

    @Test(timeout = 60000) fun actualShopApprovesOnlyOneRequestThenSeesTheStoppedReportAndRevokesAccess() {
        val root = generateSequence(File(".").canonicalFile) { it.parentFile }
            .first { File(it, "tests/fixtures/order-phone-bridge.mjs").isFile }
        val process = ProcessBuilder("node", "tests/fixtures/order-phone-bridge.mjs")
            .directory(root).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        try {
            val input = process.inputStream.bufferedReader()
            val out = process.outputStream.bufferedWriter()
            fun exchange(json: JSONObject): JSONObject {
                out.write(json.toString())
                out.newLine()
                out.flush()
                return jsonObject(input.readLine() ?: error("Missing local reply."))
            }
            val code = jsonObject(input.readLine() ?: error("Start the synthetic shop.")).text("code")
            val device = Enrollment.prepare(Invitation(shop, code))
            val client = PhoneApi(PhoneTransport { pc, payload ->
                val response = exchange(JSONObject().put("token", pc.token).put("payload", payload))
                if (response.getInt("status") == 401) throw AccessEnded()
                assertEquals(200, response.getInt("status"))
                response.getJSONObject("body")
            })
            assertFalse(client.claim(device).paired)
            val retry = Enrollment.restore(device.toPrivateBytes())
            assertFalse(client.claim(retry).paired)
            assertTrue(exchange(JSONObject().put("approve", retry.comparison())).getBoolean("approved"))
            val approved = client.claim(retry)
            assertTrue(approved.paired)
            assertNull(approved.code)
            assertEquals(setOf("whatsapp", "bkash", "calls", "staff-group"), approved.sources.toSet())
            assertTrue(client.reportStopped(approved) > 0)
            val visible = exchange(JSONObject().put("inspect", true))
            assertEquals("stopped", visible.getString("state"))
            val rows = visible.getJSONArray("sources")
            assertEquals(4, rows.length())
            for (i in 0 until rows.length()) assertEquals("stopped", rows.getJSONObject(i).getString("state"))
            val selected = setOf(AlertApp.BUSINESS, AlertApp.BKASH)
            checkReceiver(approved, selected, PhoneTransport { phone, request ->
                request.fields("action", "deviceId", "sources", "v")
                assertEquals("phone-status", request.text("action"))
                val reply = exchange(JSONObject().put("token", phone.token)
                    .put("capture", true).put("payload", request))
                assertEquals(200, reply.getInt("status"))
                reply.getJSONObject("body")
            })
            assertTrue(client.report(approved, PhoneHealth(selected, true, true, true)) > 0)
            val active = exchange(JSONObject().put("inspect", true))
            assertEquals("ready", active.text("state"))
            val states = active.getJSONArray("sources")
            assertEquals(4, states.length())
            for (i in 0 until states.length()) {
                val row = states.getJSONObject(i)
                assertEquals(if (row.text("source") in listOf("calls", "staff-group")) "stopped" else "listening", row.text("state"))
            }
            val started = System.currentTimeMillis()
            val queue = PhoneOutbox().select(approved,
                setOf(AlertApp.BKASH, AlertApp.BUSINESS, AlertApp.DIALER), started)
            val alerts = listOf(
                PhoneAlert.create(AlertApp.BKASH, started, "Wallet",
                    "You have received Tk 910.00. TrxID SHOP123. Balance Tk 6,000")!!,
                PhoneAlert.create(AlertApp.BUSINESS, started, "Test buyer", "২ কেজি চাল")!!,
                PhoneAlert.create(AlertApp.DIALER, started, "Missed caller", "")!!
            )
            fun post(alert: PhoneAlert) = exchange(JSONObject().put("token", approved.token)
                .put("capture", true).put("payload", alert.request(approved)))
            for (alert in alerts) {
                assertEquals(QueueResult.SAVED, queue.receive(approved,
                    alert.app.packageId ?: "fixture.phone", "fixture.phone", started, started) { alert })
                val next = queue.next(approved, started)!!
                val response = post(next)
                assertEquals(200, response.getInt("status"))
                val first = response.getJSONObject("body")
                assertEquals("accepted", first.getString("state"))
                // An interrupted phone retries the same payload after losing the first reply.
                val replay = post(next).getJSONObject("body")
                assertEquals("existing", replay.getString("state"))
                assertEquals(first.getString("captureId"), replay.getString("captureId"))
                queue.acknowledge(approved, next, replay, System.currentTimeMillis())
            }
            assertEquals(0, queue.size)
            val inbox = exchange(JSONObject().put("inbox", true))
            val titles = inbox.getJSONArray("titles")
            assertEquals(3, titles.length())
            assertEquals(setOf("Review bKash payment", "Review WhatsApp order", "Call back"),
                (0..2).map { titles.getString(it) }.toSet())
            val payment = inbox.getJSONObject("payment")
            assertEquals("notification", payment.getString("origin"))
            assertEquals(91000, payment.getInt("amount"))
            assertEquals("unmatched", payment.getString("status"))
            // Same phone, independent consent. The authenticated receiver checks
            // Android's hashes and deduplicates a lost reply before a manager acts.
            val group = StaffGroup(AlertApp.CHAT, "Shorshe Team")
            val staffOnly = setOf(AlertApp.GROUP)
            val endpoint = PhoneTransport { phone, input ->
                val response = exchange(JSONObject().put("token", phone.token)
                    .put("capture", true).put("payload", input))
                assertEquals(200, response.getInt("status"))
                response.getJSONObject("body")
            }
            checkReceiver(approved, staffOnly, endpoint, group)
            val baseline = System.currentTimeMillis()
            val reports = PhoneOutbox().start(approved, staffOnly, baseline, group)
            for ((index, text) in listOf("আমি এসেছি", "chicken প্রায় শেষ", "১৫ মিনিট দেরি হবে").withIndex()) {
                val time = baseline + index
                val alert = PhoneAlert.group(group.key, time, "+8801700000001", text)!!
                assertEquals(QueueResult.SAVED, reports.receive(approved, "com.whatsapp", null, time, time) { alert })
                val payload = reports.next(approved, time)!!.request(approved)
                endpoint.send(approved, payload)
                reports.acknowledge(approved, alert, endpoint.send(approved, payload), time)
            }
            assertEquals(0, reports.size)
            val before = exchange(JSONObject().put("group", "inspect"))
            assertEquals(3, before.getInt("pending"))
            assertEquals(0, before.getInt("arrivals"))
            assertEquals(setOf("check-in", "low-stock", "late"),
                (0..2).map { before.getJSONArray("kinds").getString(it) }.toSet())
            val after = exchange(JSONObject().put("group", "confirm"))
            assertEquals(2, after.getInt("pending"))
            assertEquals(1, after.getInt("arrivals"))
            assertTrue(exchange(JSONObject().put("revoke", approved.id)).getBoolean("revoked"))
            assertEquals(403, post(alerts.first()).getInt("status"))
            assertThrows(AccessEnded::class.java) { client.reportStopped(approved) }
        } finally {
            process.outputStream.close()
            if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly()
        }
    }
}
