package app.mise.orderphone

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class StaffGroupTest {
    private val time = 100000L
    private val enrollment = Enrollment.prepare(Invitation(Shop("https://shop.example.test",
        "sb_publishable_fixture"), "a".repeat(64)), time)
    private fun device(vararg sources: String) = Enrollment(enrollment.shop, enrollment.id,
        enrollment.token, null, time + 600000, sources.toList())
    private val phone = device("staff-group", "whatsapp")
    private val chosen = StaffGroup(AlertApp.BUSINESS, "Shop team")
    private val another = StaffGroup(AlertApp.CHAT, chosen.title)
    private val staff = setOf(AlertApp.GROUP)
    private val number = "+8801700000001"
    private fun report(text: String) = PhoneAlert.group(chosen.key, time, number, text)
    private val arrival = report("আমি এসেছি")!!
    private fun queue() = PhoneOutbox().start(phone, staff, time, chosen)

    @Test fun requiresExplicitGroupAssignmentAndReceiverConfirmation() {
        assertNotEquals(chosen.key, another.key)
        for (title in listOf("", "Other\nTeam", "Leading ", "a".repeat(81), "\u202eGroup"))
            assertThrows(Exception::class.java) { StaffGroup(AlertApp.CHAT, title) }
        assertThrows(Exception::class.java) { StaffGroup(AlertApp.DIALER, chosen.title) }
        assertThrows(Exception::class.java) { PhoneOutbox().start(device("whatsapp"), staff, time, chosen) }
        assertThrows(Exception::class.java) { PhoneOutbox().start(phone, staff, time) }
        assertThrows(Exception::class.java) { PhoneOutbox.restore(device("whatsapp"), queue().bytes()) }
        val requests = mutableListOf<String>()
        val transport = PhoneTransport { _, body ->
            requests.add(body.text("action"))
            assertFalse(body.toString().contains(chosen.title))
            body.remove("action")
            body.put("state", "available")
        }
        checkReceiver(device("staff-group"), staff, transport, chosen)
        assertEquals(listOf("staff-group-status"), requests)
        requests.clear()
        checkReceiver(phone, staff + AlertApp.CHAT, transport, chosen)
        assertEquals(listOf("staff-group-status", "phone-status"), requests)
        for (field in listOf("deviceId", "groupKey", "state", "extra", "v")) {
            assertThrows(Exception::class.java) {
                checkReceiver(phone, staff, PhoneTransport { d, body ->
                    transport.send(d, body).put(field, "other")
                }, chosen)
            }
        }
        val health = PhoneHealth(staff, true, true, true)
        assertEquals("listening", health.channel("staff-group"))
        assertEquals("stopped", health.channel("whatsapp"))
    }

    @Test fun dropsUnrelatedChatsAndAcceptsOnlyExplicitPhoneUris() {
        assertEquals(number, groupSender("tel:$number"))
        for (uri in listOf(null, "tel:01700000001", number, "tel:$number;postd=8",
            "tel:+0000000", "tel:+1234567890123456", "person:$number"))
            assertNull(groupSender(uri))
        for (text in listOf("আমি চলে এসেছি।", "here", "IN", "I’m here!", "15 min late, traffic",
            "১০ মিনিট দেরি হবে", "আমি ৫ মিনিট দেরি করব", "I’m running late", "chicken প্রায় শেষ",
            "মুরগি শেষ হয়ে যাচ্ছে", "চাল শেষ", "Rice almost over", "rice pray shesh"))
            assertNotNull(text, report(text))
        for (text in listOf("here?", "I am not here", "Anyone here", "How are you?", "সে এসেছে",
            "চাল শেষ না", "15 min late?", "mark me in", "OTP 1234 low", "পিন শেষ",
            "here\nin", "h\u200bere", "x".repeat(157) + " low"))
            assertNull(text, report(text))
        assertNull(PhoneAlert.create(AlertApp.GROUP, time, number, "in"))
        assertFalse(arrival.request(phone).toString().contains(chosen.title))
        assertFalse(arrival.request(phone).toString().contains(phone.token))
    }

    @Test fun onlySelectedPackageCanQueueAndOnlyMatchingReceiptCanRemove() {
        val box = queue()
        for (pkg in listOf("com.whatsapp", "com.whatsapp.w4b.other", "other"))
            assertEquals(QueueResult.IGNORED, box.receive(phone, pkg, null, time, time) {
                error("Wrong package read")
            })
        fun add(input: PhoneOutbox, alert: PhoneAlert) =
            input.receive(phone, "com.whatsapp.w4b", null, time, time) {
                assertEquals(AlertApp.GROUP, it)
                alert
            }
        assertEquals(QueueResult.IGNORED, add(box, PhoneAlert.group(another.key, time, number, "in")!!))
        assertEquals(QueueResult.SAVED, add(box, arrival))
        val restored = PhoneOutbox.restore(phone, box.bytes())
        assertEquals(arrival.key, restored.next(phone, time)!!.key)
        fun reply() = JSONObject().put("v", 1).put("deviceId", phone.id).put("key", arrival.key).put("state", "received")
        for (field in listOf("key", "deviceId", "state", "captureId", "v")) {
            assertThrows(Exception::class.java) {
                restored.acknowledge(phone, arrival, reply().put(field, "other"), time)
            }
            assertEquals(1, restored.size)
        }
        restored.acknowledge(phone, arrival, reply(), time)
        assertEquals(QueueResult.DUPLICATE, add(restored, arrival))
        assertNull(restored.next(phone, time))
    }

    @Test fun oldReportsStayIsolatedAndExplicitDiscardPreservesCustomerAlerts() {
        val box = PhoneOutbox().start(phone, staff + AlertApp.CHAT, time, chosen)
        val buyer = PhoneAlert.create(AlertApp.CHAT, time, "Customer", "Two teas")!!
        for (alert in listOf(arrival, buyer)) {
            val pkg = if (alert == arrival) chosen.chat.packageId else AlertApp.CHAT.packageId
            assertEquals(QueueResult.SAVED, box.receive(phone, pkg!!, null, time, time) { alert })
        }
        assertThrows(Exception::class.java) { box.discardReports(chosen.key) }
        val paused = PhoneOutbox.restore(phone, box.select(phone, emptySet(), time).bytes())
        assertNull(paused.next(phone, time))
        assertEquals(1, paused.groupPending)
        assertThrows(Exception::class.java) { paused.start(phone, staff, time, another) }
        assertThrows(Exception::class.java) { paused.discardReports(another.key) }
        val direct = paused.start(phone, setOf(AlertApp.CHAT), time)
        assertEquals(1, direct.waiting)
        assertEquals(buyer.key, direct.next(phone, time)!!.key)
        val kept = paused.discardReports(chosen.key)
        assertEquals(1, kept.size)
        assertNull(kept.group)
        assertEquals(0, kept.start(phone, staff, time, another).waiting)
        assertEquals(buyer.key, kept.start(phone, setOf(AlertApp.CHAT), time).next(phone, time)!!.key)
    }
}
