package app.mise.orderphone

import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.os.SystemClock
import android.view.View
import androidx.test.core.app.ActivityScenario
import android.os.Process
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PhoneOutboxDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val vault = PhoneVault(context)
    private val file = File(context.noBackupFilesDir, "alerts.v1")
    private val body = "One lunch for the office"
    private fun phone(block: (Enrollment) -> Unit) {
        check(vault.load() == null && !file.exists()) { "Use a blank emulator." }
        val req = Enrollment.prepare(Invitation(Shop("https://alerts.example.test",
            "sb_publishable_fixture"), "c".repeat(64)))
        val device = Enrollment(req.shop, req.id, req.token, null, System.currentTimeMillis() + 3600000,
            listOf("whatsapp", "calls", "bkash", "staff-group"))
        try {
            vault.save(device)
            block(device)
        } finally {
            vault.clear()
        }
        assertFalse(file.exists())
    }

    private fun builder() = NotificationCompat.Builder(context, "fixture")
        .setSmallIcon(R.mipmap.ic_launcher)

    private fun message(time: Long, group: Boolean = false, own: Boolean = false): Notification {
        val me = Person.Builder().setName("Shop").build()
        val other = Person.Builder().setName("Test customer").build()
        val style = NotificationCompat.MessagingStyle(me)
            .addMessage("Previous message", time - 200, other)
            .addMessage(body, time, if (own) null as Person? else other)
        if (group) style.setConversationTitle("A group").setGroupConversation(true)
        return builder().setCategory(Notification.CATEGORY_MESSAGE).setStyle(style).build()
    }

    private fun event(app: AlertApp, time: Long, notification: Notification) = StatusBarNotification(
        app.packageId ?: "test.dialer", context.packageName, 42, null, Process.myUid(),
        Process.myPid(), 0, notification, Process.myUserHandle(), time)

    private fun staffMessage(at: Long, title: String = "Staff kitchen",
                             uri: String? = "tel:+8801700000001", text: String = "আমি এসেছি",
                             self: Boolean = false, media: Boolean = false): Notification {
        val me = Person.Builder().setName("Shop").build()
        val actor = Person.Builder().setName("+8801700000001").setUri(uri).build()
        val last = NotificationCompat.MessagingStyle.Message(text, at, if (self) null as Person? else actor)
        if (media) last.setData("image/png", android.net.Uri.EMPTY)
        val style = NotificationCompat.MessagingStyle(me).setConversationTitle(title)
            .setGroupConversation(true).addMessage("An older private message", at - 200, actor)
            .addMessage(last)
        return builder().setCategory(Notification.CATEGORY_MESSAGE).setStyle(style).build()
    }

    @Test fun groupSelectionIsIndependentOfDirectChatsAndSurvivesOffline() = phone { device ->
        val group = StaffGroup(AlertApp.BUSINESS, "Staff kitchen")
        val app = AlertApp.BUSINESS
        vault.start(device, setOf(app))
        fun receive(note: Notification, at: Long, source: AlertApp = app) =
            vault.receivePosted(device, event(source, at, note), null)
        val before = System.currentTimeMillis()
        assertEquals(QueueResult.IGNORED, receive(staffMessage(before), before))
        vault.start(device, setOf(AlertApp.GROUP), group)
        val at = System.currentTimeMillis()
        val incoming = staffMessage(at)
        assertEquals(QueueResult.IGNORED, receive(incoming, at, AlertApp.CHAT))
        for (ignored in listOf(message(at), staffMessage(at, title = "Staff Kitchen"),
            staffMessage(at, uri = null), staffMessage(at, uri = "tel:01700000001"),
            staffMessage(at, text = "Dinner at 7?"), staffMessage(at, text = "PIN 1234 low"),
            staffMessage(at, self = true), staffMessage(at, media = true),
            staffMessage(at).apply { flags = flags or Notification.FLAG_GROUP_SUMMARY })) {
            assertEquals(QueueResult.IGNORED, receive(ignored, at))
        }
        assertEquals(QueueResult.SAVED, receive(incoming, at))
        val reopened = PhoneVault(context)
        assertEquals(group.key, reopened.status(device).group!!.key)
        assertEquals(QueueResult.DUPLICATE, receive(incoming, at))
        val encrypted = file.readBytes().decodeToString()
        for (field in listOf("Staff kitchen", "+8801700000001", "আমি এসেছি", group.key))
            assertFalse(encrypted.contains(field))
        vault.select(device, emptySet())
        assertNull(reopened.next(device))
        vault.start(device, setOf(AlertApp.GROUP, app), group)
        val client = AlertDelivery(reopened, PhoneTransport { _, request ->
            assertEquals("staff-group-message", request.text("action"))
            assertEquals("আমি এসেছি", request.text("text"))
            assertFalse(request.toString().contains("older private"))
            assertFalse(request.toString().contains(group.title))
            JSONObject().put("v", 1).put("deviceId", device.id).put("key", request.text("key"))
                .put("state", "received")
        })
        assertTrue(client.sendNext(device))
        assertEquals(0, reopened.status(device).pending)
        val now = System.currentTimeMillis()
        assertEquals(QueueResult.SAVED, receive(message(now), now))
        assertEquals(app, vault.next(device)!!.app)
    }

    @Test fun readsOnlySelectedDirectMessagesAndMissedCallCategory() = phone { device ->
        vault.select(device, setOf(AlertApp.BUSINESS, AlertApp.DIALER))
        val at = System.currentTimeMillis()
        val incoming = message(at)
        assertEquals(QueueResult.IGNORED, vault.receivePosted(device, event(AlertApp.CHAT, at, incoming), null))
        assertNull(projectNotification(AlertApp.BUSINESS, message(at, group = true), at))
        assertNull(projectNotification(AlertApp.BUSINESS, message(at, own = true), at))
        assertEquals(QueueResult.SAVED, vault.receivePosted(device, event(AlertApp.BUSINESS, at, incoming), null))
        assertEquals(body, vault.next(device)!!.text)
        val call = builder().setCategory(Notification.CATEGORY_CALL).setContentTitle("Caller").build()
        assertNull(projectNotification(AlertApp.DIALER, call, at))
        call.category = "missed_call"
        assertEquals(QueueResult.IGNORED, vault.receivePosted(device, event(AlertApp.DIALER, at, call), "other"))
        assertEquals(QueueResult.SAVED, vault.receivePosted(device, event(AlertApp.DIALER, at, call), "test.dialer"))
        call.flags = call.flags or Notification.FLAG_GROUP_SUMMARY
        assertNull(projectNotification(AlertApp.DIALER, call, at))
    }

    @Test fun usesExpandedWalletReceiptAndRefusesSecurityNotices() {
        val at = System.currentTimeMillis()
        val wallet = builder().setContentTitle("Payment").setContentText("You have received Tk 200")
            .setStyle(NotificationCompat.BigTextStyle().bigText("You have received Tk 200. Balance Tk 900"))
            .build()
        assertEquals("You have received Tk 200.", projectNotification(AlertApp.BKASH, wallet, at)!!.text)
        wallet.extras.putCharSequence(Notification.EXTRA_BIG_TEXT, "You have received Tk 200. OTP 2345")
        assertNull(projectNotification(AlertApp.BKASH, wallet, at))
    }

    @Test fun reopensEncryptedPendingAlertAfterLostResponseAndConfirmsOnlyOnce() = phone { device ->
        vault.select(device, setOf(AlertApp.BUSINESS))
        val at = System.currentTimeMillis()
        val notification = event(AlertApp.BUSINESS, at, message(at))
        assertEquals(QueueResult.SAVED, vault.receivePosted(device, notification, null))
        val first = vault.next(device)!!
        val data = file.readBytes().decodeToString()
        assertFalse(data.contains(body))
        assertFalse(data.contains("Test customer"))
        assertFalse(data.contains(first.key))
        val receipts = mutableSetOf<String>()
        val endpoint = PhoneTransport { phone, request ->
            assertEquals(device.id, phone.id)
            assertEquals(device.id, request.getString("deviceId"))
            assertEquals(first.key, request.getString("key"))
            assertEquals(body, request.getJSONObject("alert").getString("text"))
            if (receipts.add(first.key)) throw IOException("Dropped response")
            JSONObject().put("v", 1).put("deviceId", phone.id).put("key", first.key)
                .put("captureId", newId()).put("state", "existing")
        }
        assertThrows(IOException::class.java) { AlertDelivery(vault, endpoint).sendNext(device) }
        val reopened = PhoneVault(context)
        assertEquals(first.key, reopened.next(device)!!.key)
        val client = AlertDelivery(reopened, endpoint)
        assertTrue(client.sendNext(device))
        assertFalse(client.sendNext(device))
        assertEquals(1, receipts.size)
        assertEquals(QueueResult.DUPLICATE, vault.receivePosted(device, notification, null))
        assertNull(vault.next(device))
    }

    @Test fun queuedAlertSurvivesRestart() {
        val mode = InstrumentationRegistry.getArguments().getString("miseQueueRestart")
        check(mode == null || mode == "seed" || mode == "verify")
        val host = "https://reboot.example.test"
        val id = "0".repeat(25) + "1"
        val key = "sb_publishable_fixture"
        val token = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { 4 })
        if (mode != "verify") {
            check(vault.load() == null && !file.exists()) { "Use a blank emulator." }
            val device = Enrollment(Shop(host, key), id, token, null,
                System.currentTimeMillis() + 3600000, listOf("whatsapp"))
            vault.save(device)
            vault.select(device, setOf(AlertApp.BUSINESS))
            val at = System.currentTimeMillis()
            assertEquals(QueueResult.SAVED, vault.receivePosted(device,
                event(AlertApp.BUSINESS, at, message(at)), null))
            if (mode == "seed") return
        }
        val reopened = PhoneVault(context)
        val stored = checkNotNull(reopened.load())
        assertTrue(reopened.status(stored).apps.isEmpty())
        check(stored.id == id && stored.token == token && stored.shop.apiUrl == host &&
            stored.shop.publishableKey == key && stored.paired && stored.sources == listOf("whatsapp"))
        val pending = checkNotNull(reopened.next(stored))
        assertEquals(AlertApp.BUSINESS, pending.app)
        assertEquals("Test customer", pending.title)
        assertEquals(body, pending.text)
        reopened.clear()
    }

    private fun waitFor(label: String, ready: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 20000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (ready()) return
            SystemClock.sleep(100)
        }
        fail(label)
    }

    @Test fun serviceStartsOnlyWithSavedConsentAndPausesFromItsNotice() {
        val listener = context.packageManager.getServiceInfo(ComponentName(context, PhoneNotifications::class.java), 0)
        assertFalse(listener.exported)
        assertEquals(android.Manifest.permission.BIND_NOTIFICATION_LISTENER_SERVICE, listener.permission)
        val mode = InstrumentationRegistry.getArguments().getString("miseListening")
        if (mode == null) {
            phone { device ->
                assertTrue(vault.status(device).apps.isEmpty())
                vault.select(device, setOf(AlertApp.CHAT))
                assertTrue(vault.status(device).apps.isEmpty())
                assertNull(ListeningService.current)
            }
            return
        }
        // Only the disposable, offline Android test image may run this path.
        check(mode in setOf("pause", "seed", "verify"))
        check(android.os.Build.MODEL.contains("sdk", true) && !context.online())
        check(context.notificationAccess() && context.indicatorAllowed())
        val manager = context.getSystemService(NotificationManager::class.java)
        val host = "https://offline.example.test"
        val id = "0".repeat(25) + "8"
        val key = "sb_publishable_fixture"
        val token = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { 7 })
        if (mode != "verify") {
            check(vault.load() == null && !file.exists())
            val device = Enrollment(Shop(host, key), id, token, null, System.currentTimeMillis() + 3600000,
                listOf("whatsapp", "bkash"))
            vault.save(device)
            vault.start(device, setOf(AlertApp.BUSINESS))
            if (mode == "pause") vault.setStaffAddress(device,
                AttendanceAddress("https://shop.example.test/app/#mise-shift=" + "a".repeat(64)))
        }
        val device = checkNotNull(vault.load())
        check(device.id == id && device.shop.apiUrl == host && device.token == token)
        assertEquals(setOf(AlertApp.BUSINESS), vault.status(device).apps)
        ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
            screen.onActivity { ListeningService.launch(it) }
            waitFor("Waiting for the visible, bound service") {
                PhoneNotifications.connected && ListeningService.status.value?.deviceId == id &&
                    manager.activeNotifications.any { it.id == 45 }
            }
            val service = checkNotNull(ListeningService.current)
            if (mode == "pause") {
                waitFor("Missing check-in while listening") {
                    var opened = false
                    screen.onActivity {
                        val actions = arrayListOf<View>()
                        it.window.decorView.findViewsWithText(actions, "I’m here", View.FIND_VIEWS_WITH_TEXT)
                        opened = actions.singleOrNull()?.performClick() == true
                    }
                    opened
                }
            }
            if (mode != "verify") {
                val at = System.currentTimeMillis()
                service.posted(event(AlertApp.CHAT, at, message(at)))
                service.posted(event(AlertApp.BUSINESS, at, message(at)))
                service.posted(event(AlertApp.BUSINESS, at, message(at)))
                waitFor("Missing offline shop alert") { vault.status(device).waiting == 1 }
            }
            assertEquals(1, vault.status(device).pending)
            assertEquals(AlertApp.BUSINESS, vault.next(device)!!.app)
            val notice = manager.activeNotifications.single { it.id == 45 }.notification
            assertTrue(notice.flags and Notification.FLAG_FOREGROUND_SERVICE != 0)
            assertFalse(notice.extras.toString().contains("Test customer"))
            assertFalse(notice.extras.toString().contains(body))
            if (mode == "seed") return
            notice.actions.single().actionIntent.send()
            waitFor("Pause was not saved") {
                ListeningService.current == null && vault.status(device).apps.isEmpty() &&
                    manager.activeNotifications.none { it.id == 45 }
            }
            assertNull(vault.next(device))
            assertEquals(1, vault.status(device).pending)
            assertFalse(file.readBytes().decodeToString().contains(body))
        }
        vault.clear()
    }

    @Test fun corruptStorageAndStaleDevicesCannotReleaseData() = phone { device ->
        vault.select(device, setOf(AlertApp.BKASH))
        val original = file.readBytes()
        val corrupt = original.clone()
        corrupt[corrupt.lastIndex] = (corrupt.last().toInt() xor 1).toByte()
        file.writeBytes(corrupt)
        assertThrows(Exception::class.java) { vault.next(device) }
        assertArrayEquals(corrupt, file.readBytes())
        file.writeBytes(original)
        val stranger = Enrollment(device.shop, newId(), device.token, null, device.expiresAt, device.sources)
        assertThrows(Exception::class.java) { vault.next(stranger) }
        vault.clear()
        assertThrows(Exception::class.java) { vault.next(device) }
        assertFalse(file.exists())
    }
}
