package app.mise.orderphone

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PhoneOutboxTest {
    private val now = 2_000_000L
    private val pending = Enrollment.prepare(Invitation(
        Shop("https://offline.example.test", "sb_publishable_fixture"), "d".repeat(64)), now)
    private val device = Enrollment(pending.shop, pending.id, pending.token, null,
        now + 900000, listOf("whatsapp", "bkash", "calls"))
    private val chat = AlertApp.BUSINESS
    private val text = "দুই কাপ চা, কত হবে?"
    private val alert = PhoneAlert.create(chat, now, "Customer", text)!!
    private fun queue() = PhoneOutbox().select(device, setOf(chat), now)

    @Test fun legacySelectionsNeverGrantLiveAccessAndPausePersists() {
        val preview = queue()
        assertEquals(QueueResult.SAVED, add(preview))
        val prior = JSONObject(preview.bytes().decodeToString()).put("v",1)
        prior.remove("running")
        val upgraded = PhoneOutbox.restore(device, prior.toString().toByteArray())
        assertTrue(upgraded.listening.isEmpty())
        assertEquals(1, upgraded.size)
        val started = upgraded.start(device, setOf(chat), now + 5)
        val restored = PhoneOutbox.restore(device, started.bytes())
        assertEquals(setOf(chat), restored.listening)
        assertEquals(1, restored.waiting)
        val paused = restored.select(device, emptySet(), now + 10)
        assertEquals(0, paused.waiting)
        assertEquals(1, paused.size)
        assertTrue(PhoneOutbox.restore(device, paused.bytes()).listening.isEmpty())
        assertThrows(Exception::class.java) { upgraded.start(device, emptySet(), now) }
        assertThrows(Exception::class.java) { upgraded.start(device, setOf(AlertApp.NAGAD), now) }
    }

    @Test fun receiverNeedsAnExactAnswerForTheApprovedDeviceAndSelectedSources() {
        val apps = setOf(AlertApp.CHAT, chat, AlertApp.BKASH)
        val transport = PhoneTransport { _, request ->
            assertEquals(listOf("bkash", "whatsapp"), request.getJSONArray("sources").sources())
            request.remove("action")
            request.put("state", "available")
        }
        checkReceiver(device, apps, transport)
        for (field in listOf("deviceId", "state", "sources", "extra")) {
            assertThrows(Exception::class.java) {
                checkReceiver(device, apps, PhoneTransport { d, request -> transport.send(d, request).put(field, "invalid") })
            }
        }
        assertThrows(Exception::class.java) { checkReceiver(device, setOf(AlertApp.NAGAD), transport) }
    }

    @Test fun healthRequiresConsentAccessConnectionAndConfirmedDelivery() {
        val ok = PhoneHealth(setOf(chat), true, true, true)
        assertEquals("ready", ok.state)
        assertEquals("listening", ok.channel("whatsapp"))
        assertEquals("stopped", ok.channel("staff-group"))
        assertEquals("permission", ok.copy(permitted = false).channel("whatsapp"))
        assertEquals("stopped", ok.copy(connected = false).state)
        assertEquals("stopped", ok.copy(delivery = false).channel("whatsapp"))
        assertEquals("stopped", ok.copy(apps = emptySet()).state)
        assertEquals("battery", ok.copy(batteryRestricted = true).state)
        assertEquals("ready", ok.copy(silent = true).state)
        assertEquals("sound", ok.copy(silent = true, apps = setOf(AlertApp.DIALER)).state)
    }
    private fun add(queue: PhoneOutbox, item: PhoneAlert = alert) =
        queue.receive(device, chat.packageId!!, null, item.at, now) { item }
    private fun reply(item: PhoneAlert = alert) = JSONObject()
        .put("v", 1).put("deviceId", device.id).put("key", item.key)
        .put("captureId", newId()).put("state", "accepted")

    @Test fun checksBothAssignmentsBeforeReadingAnyExtras() {
        val box = queue()
        fun test(input: PhoneOutbox = box, phone: Enrollment = device, pkg: String = chat.packageId!!,
                 at: Long = now, clock: Long = now) {
            assertEquals(QueueResult.IGNORED, input.receive(phone, pkg, null, at, clock) {
                error("Unexpected notification access")
            })
        }
        test(PhoneOutbox())
        test(phone = pending)
        test(pkg = AlertApp.CHAT.packageId!!)
        test(pkg = "com.whatsapp.w4b.other")
        test(pkg = AlertApp.BKASH.packageId!!)
        test(pkg = "other")
        test(at = now - 1)
        test(at = now + 60001)
        test(clock = device.expiresAt, at = device.expiresAt)
        assertThrows(Exception::class.java) { box.select(device, setOf(AlertApp.NAGAD), now) }
        assertThrows(Exception::class.java) { box.select(pending, setOf(chat), now) }
        assertEquals(QueueResult.IGNORED, box.receive(device, chat.packageId!!, null, now, now) {
            PhoneAlert.create(AlertApp.CHAT, now, "Customer", text)
        })
        assertEquals(0, box.size)
    }

    @Test fun onlyTheCurrentDefaultDialerCanSupplyAMissedCallAndItHasNoBody() {
        val box = PhoneOutbox().select(device, setOf(AlertApp.DIALER), now)
        val name = "Customer"
        fun call(pkg: String, dialer: String?) = box.receive(device, pkg, dialer, now, now) {
            assertEquals(AlertApp.DIALER, it)
            PhoneAlert.create(it, now, name, "")
        }
        assertEquals(QueueResult.IGNORED, call("phone.test", null))
        assertEquals(QueueResult.IGNORED, call("", ""))
        assertEquals(QueueResult.IGNORED, call("phone.other", "phone.test"))
        assertEquals(QueueResult.SAVED, call("phone.test", "phone.test"))
        assertNull(PhoneAlert.create(AlertApp.DIALER, now, name, "voice transcript"))
        assertEquals("", box.next(device, now)!!.text)
    }

    @Test fun stripsBalanceAndDoesNotSaveLoginOrPromotionAlerts() {
        val safe = PhoneAlert.create(AlertApp.BKASH, now, "Private account label",
            "You have received Tk 910.00. TrxID ABC123. Balance Tk 6,000")
        assertEquals("You have received Tk 910.00. TrxID ABC123.", safe!!.text)
        assertEquals("bKash", safe.title)
        val local = PhoneAlert.create(AlertApp.NAGAD, now, "Nagad",
            "আপনি ৯১০ টাকা পেয়েছেন। ব্যালেন্স ১২,৩৪৫ টাকা")
        assertEquals("আপনি ৯১০ টাকা পেয়েছেন।", local!!.text)
        for (body in listOf("Get cashback today", "Payment failed Tk 100", "You received an OTP 1234",
            "Received code 1234", "Received 1234", "Received a 20% discount",
            "Received Tk 10. Your PIN is 1111", "You received Tk 5. O\u200bTP 9876",
            "You received Tk 10. পিন ১১১১", "You received Tk 1. verification code",
            "You received Tk 1. পাসওয়ার্ড ১২৩৪", "Your account was debited Tk 410")) {
            assertNull(PhoneAlert.create(AlertApp.BKASH, now, "bKash", body))
        }
        assertNull(PhoneAlert.create(AlertApp.BKASH, now, "Verification", "Received Tk 910"))
        for (body in listOf("  ", "OTP 12345", "x".repeat(4097), "A\u0000B", "\ud800", "a\u202eb"))
            assertNull(PhoneAlert.create(chat, now, "Customer", body))
        assertNull(PhoneAlert.create(chat, now, "Login code", "684297"))
        assertNull(PhoneAlert.create(chat, now, "Shop", "Your code 982173"))
        assertNull(PhoneAlert.create(chat, now, "Shop", "Your code ৯৮২১৭৩"))
        assertFalse(alert.toString().contains(text))
    }

    @Test fun retryAndRestoreUseOneRequestAndReceiptUntilConfirmed() {
        val initial = queue()
        assertEquals(QueueResult.SAVED, add(initial))
        assertEquals(QueueResult.DUPLICATE, add(initial))
        val box = PhoneOutbox.restore(device, initial.bytes())
        val request = box.next(device, now)!!.request(device)
        assertEquals(alert.key, request.getString("key"))
        assertFalse(request.toString().contains(device.token))
        assertFalse(request.toString().contains(device.shop.apiUrl))
        assertEquals(text, request.getJSONObject("alert").getString("text"))
        for ((field, v) in listOf("deviceId" to newId(), "key" to "f".repeat(64),
            "v" to "1", "state" to "received", "captureId" to "missing", "other" to 1)) {
            assertThrows(Exception::class.java) { box.acknowledge(device, alert, reply().put(field, v), now) }
            assertEquals(1, box.size)
        }
        box.acknowledge(device, alert, reply().put("state", "existing"), now)
        assertNull(box.next(device, now))
        assertFalse(box.bytes().decodeToString().contains(text))
        val reloaded = PhoneOutbox.restore(device, box.bytes())
        assertEquals(QueueResult.DUPLICATE, add(reloaded))
        val again = PhoneAlert.create(chat, now + 1, "Customer", text)!!
        assertEquals(QueueResult.SAVED, add(reloaded, again))
        assertThrows(Exception::class.java) { reloaded.acknowledge(device, alert, reply(), now) }
        assertEquals(again.key, reloaded.next(device, now)!!.key)
    }

    @Test fun pausingDoesNotErasePendingItemsOrAcceptLateAcknowledgements() {
        val active = queue()
        add(active)
        val paused = active.select(device, emptySet(), now)
        assertNull(paused.next(device, now))
        assertEquals(QueueResult.IGNORED, add(paused))
        assertThrows(Exception::class.java) { paused.acknowledge(device, alert, reply(), now) }
        val restarted = PhoneOutbox.restore(device, paused.bytes()).select(device, setOf(chat), now + 2)
        assertEquals(alert.key, restarted.next(device, now + 2)!!.key)
        assertNull(restarted.next(device, device.expiresAt))
        assertEquals(1, restarted.size)
        assertThrows(Exception::class.java) { PhoneOutbox.restore(pending, restarted.bytes()) }
    }

    @Test fun saturationNeverEvictsTheOldestUnconfirmedMessage() {
        val box = queue()
        repeat(100) { index ->
            assertEquals(QueueResult.SAVED, add(box, PhoneAlert.create(chat, now, "Shop", "Order $index")!!))
        }
        assertEquals(QueueResult.FULL, add(box))
        assertEquals(100, box.size)
        assertEquals("Order 0", PhoneOutbox.restore(device, box.bytes()).next(device, now)!!.text)
        val large = queue()
        val body = "ক".repeat(4000)
        var result = QueueResult.SAVED
        for (i in 0..99) {
            result = add(large, PhoneAlert.create(chat, now, "Shop", body + i)!!)
            if (result == QueueResult.FULL) break
        }
        assertEquals(QueueResult.FULL, result)
        assertTrue(large.size in 1..99)
        assertEquals(body + "0", PhoneOutbox.restore(device, large.bytes()).next(device, now)!!.text)
    }
}
