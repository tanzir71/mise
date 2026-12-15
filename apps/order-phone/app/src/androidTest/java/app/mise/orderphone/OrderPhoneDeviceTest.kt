package app.mise.orderphone

import android.app.Activity
import android.app.Instrumentation
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.content.pm.ApplicationInfo
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inspector.WindowInspector
import android.widget.ListView
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.filters.SdkSuppress
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OrderPhoneDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val vault = PhoneVault(context)

    private fun View.all(): List<View> = listOf(this) +
        if (this is ViewGroup) (0 until childCount).flatMap { getChildAt(it).all() } else emptyList()

    private fun ActivityScenario<OrderPhoneActivity>.withScreen(
        title: String, action: (View, List<TextView>) -> Unit = { _, _ -> }
    ) {
        val deadline = SystemClock.uptimeMillis() + 10000
        while (SystemClock.uptimeMillis() < deadline) {
            instrumentation.waitForIdleSync()
            var found = false
            onActivity { a ->
                val root = a.findViewById<View>(android.R.id.content)
                val texts = root.all().filterIsInstance<TextView>().filter { it.isShown }
                if (root.width > 0 && texts.any { it.text.toString() == title && it.isLaidOut }) {
                    action(root, texts)
                    found = true
                }
            }
            if (found) return
            SystemClock.sleep(50)
        }
        fail("The expected test screen did not appear: " + title)
    }

    private fun checkScreen(root: View, texts: List<TextView>, name: String) {
        for (view in texts) {
            assertTrue(view.width <= root.width)
            if (view is Button) assertTrue(view.height >= 44 * view.resources.displayMetrics.density)
            val layout = view.layout ?: continue
            for (line in 0 until layout.lineCount) assertEquals(0, layout.getEllipsisCount(line))
        }
        // Only the disposable emulator and synthetic screens save QA images.
        if (InstrumentationRegistry.getArguments().getString("miseScreens") != "synthetic") return
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(bitmap))
        File(context.cacheDir, "m45-" + name + ".png").outputStream().use {
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
        bitmap.recycle()
    }

    @Test fun manualEntryRejectsInvalidSettingsAndRequiresConfirmation() {
        check(vault.load() == null) { "Use a blank test profile." }
        ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
            screen.onActivity { activity ->
                assertTrue(activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
                assertEquals(0, activity.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
            }
            screen.withScreen("Pair this order phone") { root, rows ->
                checkScreen(root, rows, "pair")
                rows.single { it.text.toString() == "Enter code by hand" }.performClick()
            }
            screen.withScreen("Enter pairing details") { root, rows ->
                checkScreen(root, rows, "manual")
                val fields = rows.filterIsInstance<EditText>()
                assertEquals(3, fields.size)
                assertTrue(fields.none { it.isSaveEnabled })
                fields[0].setText("http://phone.example.test")
                fields[1].setText("sb_publishable_fixture")
                fields[2].setText("a".repeat(64))
                rows.single { it.text.toString() == "Check details" }.performClick()
            }
            screen.withScreen("Check the HTTPS address, publishable key and 64-character phone code.") { _, rows ->
                rows.filterIsInstance<EditText>().first().setText("https://phone.example.test")
                rows.single { it.text.toString() == "Check details" }.performClick()
            }
            screen.withScreen("Check the shop") { _, rows ->
                assertTrue(rows.any { it.text.toString() == "https://phone.example.test" })
                assertTrue(rows.none { it.text.toString().contains("sb_publishable_") })
                rows.single { it.text.toString() == "Cancel" }.performClick()
            }
            screen.withScreen("Pair this order phone")
            assertNull(vault.load())
        }
    }

    // A separate invocation can stop after seeding a blank test profile. Run
    // the "verify" step after installing the next debug APK over the first.
    @Test fun reloadsTheApprovedTestDeviceAfterUpdate() {
        val mode = InstrumentationRegistry.getArguments().getString("miseUpgrade")
        val address = "https://update.example.test"
        val id = "0".repeat(26)
        val fixtureKey = "sb_publishable_fixture"
        val token = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { 3 })
        if (mode == null || mode == "seed") {
            check(vault.load() == null) { "Use a blank test profile." }
            vault.save(Enrollment(Shop(address, fixtureKey), id, token, null,
                System.currentTimeMillis() + 3600000, listOf("calls")))
            if (mode == "seed") return
        }
        check(mode == null || mode == "verify")
        val saved = checkNotNull(vault.load())
        check(saved.shop.apiUrl == address && saved.id == id && saved.token == token &&
            saved.shop.publishableKey == fixtureKey && saved.sources == listOf("calls") && saved.paired)
        try {
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Start service") { _, rows ->
                    assertTrue(rows.any { it.text.toString() == address })
                }
            }
        } finally {
            vault.clear()
        }
    }

    @Test fun encryptedDeviceSurvivesRecreationAndIsClearedAtExpiry() {
        check(vault.load() == null) { "Use a blank test profile." }
        val invitation = Invitation(Shop("https://phone.example.test", "sb_publishable_fixture"), "b".repeat(64))
        val request = Enrollment.prepare(invitation)
        try {
            vault.save(request)
            val ciphertext = File(context.noBackupFilesDir, "phone.v1").readBytes().decodeToString()
            assertFalse(ciphertext.contains(request.token))
            assertFalse(ciphertext.contains(invitation.code))
            assertFalse(ciphertext.contains("phone.example.test"))
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Compare all four groups") { _, rows ->
                    assertTrue(rows.any { it.text.toString() == request.comparison() })
                }
                screen.recreate()
                screen.withScreen("Compare all four groups")
            }
            val approved = Enrollment(request.shop, request.id, request.token, null,
                System.currentTimeMillis() + 3600000, listOf("whatsapp", "bkash", "calls"))
            vault.save(approved)
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Start service") { root, rows ->
                    checkScreen(root, rows, "start")
                    assertTrue(rows.any { it.text.toString().contains("Listening is off") })
                    assertTrue(rows.none { it.text.toString().contains(approved.token) })
                }
                screen.recreate()
                screen.withScreen("Start service")
                assertEquals(approved.id, vault.load()!!.id)
            }
            vault.save(Enrollment(request.shop, request.id, request.token, null, 1L, approved.sources))
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Access expired. Pair this phone again.")
                assertNull(vault.load())
            }
        } finally {
            vault.clear()
        }
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun appChoicesAreScopedAndCancellingNeverEnablesListening() {
        check(vault.load() == null)
        val request = Enrollment.prepare(Invitation(Shop("https://control.example.test",
            "sb_publishable_fixture"), "d".repeat(64)))
        val approved = Enrollment(request.shop,request.id,request.token,null,
            System.currentTimeMillis()+3600000,listOf("whatsapp","calls","staff-group"))
        try {
            vault.save(approved)
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Start service") { _, rows ->
                    rows.single { it.text.toString() == "Choose apps" }.performClick()
                }
                screen.dialog("Choose shop apps") { root ->
                    val list = root.all().filterIsInstance<ListView>().single()
                    assertEquals(listOf("WhatsApp","WhatsApp Business","Staff group","Missed calls"),
                        (0 until list.count).map { list.getItemAtPosition(it).toString() })
                    assertEquals(0,list.checkedItemCount)
                    list.performItemClick(list.getChildAt(1),1,list.adapter.getItemId(1))
                    assertEquals(1,list.checkedItemCount)
                    root.findViewById<Button>(android.R.id.button1).performClick()
                }
                screen.withScreen("WhatsApp Business") { root, rows ->
                    checkScreen(root,rows,"choices")
                    val label = if (!context.notificationAccess()) "Review notification access"
                        else if (context.indicatorAllowed()) "Start listening" else "Enable service notice"
                    if (label != "Enable service notice") rows.single { it.text.toString()==label }.performClick()
                }
                if (!context.notificationAccess() || context.indicatorAllowed()) {
                    screen.dialog(if (context.notificationAccess()) "Send selected shop alerts?" else "Review Android access") { root ->
                        val text = root.findViewById<TextView>(android.R.id.message).text.toString()
                        if (context.notificationAccess()) {
                            assertTrue(text.contains(approved.shop.apiUrl))
                            assertTrue(text.contains("WhatsApp Business"))
                        } else assertTrue(text.contains("notifications across apps"))
                        root.findViewById<Button>(android.R.id.button2).performClick()
                    }
                }
                screen.recreate()
                screen.withScreen("WhatsApp Business")
                assertTrue(vault.status(approved).apps.isEmpty())
                assertNull(ListeningService.current)
            }
        } finally { vault.clear() }
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun choosingAStaffGroupRequiresItsAppAndExactTitleBeforeReview() {
        check(vault.load() == null)
        val request = Enrollment.prepare(Invitation(Shop("https://group.example.test",
            "sb_publishable_fixture"), "a".repeat(64)))
        val phone = Enrollment(request.shop, request.id, request.token, null,
            System.currentTimeMillis() + 3600000, listOf("staff-group"))
        try {
            vault.save(phone)
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                fun choose() {
                    screen.withScreen("Choose apps") { _, rows ->
                        rows.single { it.text.toString() == "Choose apps" }.performClick()
                    }
                    screen.dialog("Choose shop apps") { root ->
                        val list = root.all().filterIsInstance<ListView>().single()
                        assertEquals(1, list.count)
                        assertEquals("Staff group", list.getItemAtPosition(0).toString())
                        list.performItemClick(list.getChildAt(0), 0, list.adapter.getItemId(0))
                        root.findViewById<Button>(android.R.id.button1).performClick()
                    }
                    screen.dialog("Which app has the staff group?") { root ->
                        val list = root.all().filterIsInstance<ListView>().single()
                        list.performItemClick(list.getChildAt(1), 1, list.adapter.getItemId(1))
                    }
                }
                choose()
                screen.dialog("Staff group in WhatsApp Business") { root ->
                    root.findViewById<Button>(android.R.id.button2).performClick()
                }
                choose()
                screen.dialog("Staff group in WhatsApp Business") { root ->
                    val name = root.all().filterIsInstance<EditText>().single()
                    val save = root.findViewById<Button>(android.R.id.button1)
                    save.performClick()
                    assertNotNull(name.error)
                    name.setText("Shorshe Team")
                    save.performClick()
                }
                val choice = "Staff group · WhatsApp Business · Shorshe Team"
                screen.withScreen(choice) { root, rows ->
                    checkScreen(root, rows, "group")
                    if (context.notificationAccess() && context.indicatorAllowed())
                        rows.single { it.text.toString() == "Start listening" }.performClick()
                }
                if (context.notificationAccess() && context.indicatorAllowed()) {
                    screen.dialog("Send selected shop alerts?") { root ->
                        val body = root.findViewById<TextView>(android.R.id.message).text.toString()
                        assertTrue(body.contains(choice) && body.contains("manager confirmation"))
                        assertFalse(body.contains("direct messages"))
                        root.findViewById<Button>(android.R.id.button2).performClick()
                    }
                }
                screen.recreate()
                screen.withScreen(choice)
                assertNull(vault.status(phone).group)
                assertTrue(vault.status(phone).apps.isEmpty())
                assertNull(ListeningService.current)
            }
        } finally { vault.clear() }
    }

    @SdkSuppress(minSdkVersion = 29)
    private fun ActivityScenario<OrderPhoneActivity>.dialog(title: String, block: (View) -> Unit) {
        val end = SystemClock.uptimeMillis()+8000
        while (SystemClock.uptimeMillis()<end) {
            instrumentation.waitForIdleSync()
            var done = false
            onActivity {
                val root = WindowInspector.getGlobalWindowViews().firstOrNull { window ->
                    window.isShown && window.isLaidOut && window.all().filterIsInstance<TextView>()
                        .any { it.text.toString()==title && it.isShown }
                }
                if (root != null) { block(root); done = true }
            }
            if (done) return
            SystemClock.sleep(100)
        }
        fail("Missing dialog: " + title)
    }

    private val updateSite = "https://shop.example.test/mise/setup/"
    private val updateFile get() = File(context.noBackupFilesDir, "updates.v1")
    private val scheduler get() = context.getSystemService(JobScheduler::class.java)

    private fun updateDevice(): Enrollment {
        check(vault.load() == null && !updateFile.exists()) { "Use an empty test profile." }
        val request = Enrollment.prepare(Invitation(Shop("https://shop-api.example.test",
            "sb_publishable_fixture"), "c".repeat(64)))
        val device = Enrollment(request.shop, request.id, request.token, null,
            System.currentTimeMillis() + 3600000, listOf("calls"))
        vault.save(device)
        return device
    }

    private fun checkDailyJob() {
        val job = checkNotNull(scheduler.getPendingJob(updateJobId))
        assertTrue(job.isPeriodic && job.isPersisted)
        assertEquals(updateDay, job.intervalMillis)
        assertEquals(JobInfo.NETWORK_TYPE_ANY, job.networkType)
        assertEquals(UpdateJob::class.java.name, job.service.className)
        assertTrue(job.extras.isEmpty)
    }

    @Test fun persistentJobRequiresOptInAndHonoursRemovalAndReplacement() {
        val mode = InstrumentationRegistry.getArguments().getString("miseUpdateJob")
        val device = if (mode == "verify") checkNotNull(vault.load()) else updateDevice()
        if (mode == "seed" || mode == "seedMissing") {
            check(!context.online() && android.os.Build.MODEL.contains("sdk", true))
            vault.configureUpdates(device, UpdateSettings(updateSite))
            checkDailyJob()
            if (mode == "seedMissing") {
                scheduler.cancel(updateJobId)
                assertNull(scheduler.getPendingJob(updateJobId))
            }
            return
        }
        try {
            if (mode == "verify") {
                check(!context.online() && android.os.Build.MODEL.contains("sdk", true))
                checkDailyJob()
                val saved = checkNotNull(vault.updateSettings(device))
                assertTrue(saved.failed && saved.checkedAt > 0 && saved.latest == null)
                vault.configureUpdates(device, null)
            } else check(mode == null)
            assertNull(scheduler.getPendingJob(updateJobId))
            assertNull(vault.restoreUpdateSchedule(device))
            assertNull(scheduler.getPendingJob(updateJobId))
            val first = UpdateSettings(updateSite).result("0.5.0-preview.22", System.currentTimeMillis())
            vault.configureUpdates(device, first)
            checkDailyJob()
            scheduler.cancel(updateJobId)
            assertEquals(first.revision, PhoneVault(context).restoreUpdateSchedule(device)?.revision)
            checkDailyJob()
            assertFalse(updateFile.readBytes().decodeToString().contains("shop.example.test"))
            assertEquals(first.revision, PhoneVault(context).updateSettings(device)?.revision)
            var opened = 0
            val rejected = ManifestRequest { opened++; throw java.io.IOException() }
            assertFalse(PhoneUpdates.checkNow(vault, device, first, rejected, false) { first.checkedAt })
            assertEquals(0, opened)
            assertTrue(PhoneUpdates.checkNow(vault, device, first, rejected, true))
            assertEquals(1, opened)
            val failed = checkNotNull(vault.updateSettings(device))
            assertTrue(failed.failed)
            assertEquals(first.latest, failed.available(BuildConfig.VERSION_NAME))
            val changed = UpdateSettings("https://other.example.test/setup/")
            vault.configureUpdates(device, changed)
            assertFalse(vault.finishUpdate(device, failed, failed.result("1.0.0", System.currentTimeMillis())))
            assertEquals(changed.setup, vault.updateSettings(device)?.setup)
            val stopped = ManifestRequest { vault.configureUpdates(device, null); throw java.io.IOException() }
            assertFalse(PhoneUpdates.checkNow(vault, device, changed, stopped, true))
            assertNull(vault.updateSettings(device))
            assertNull(scheduler.getPendingJob(updateJobId))
            assertFalse(updateFile.exists())
            assertTrue(vault.status(device).apps.isEmpty())
            vault.configureUpdates(device, first)
        } finally {
            vault.clear()
            assertFalse(updateFile.exists())
            assertNull(scheduler.getPendingJob(updateJobId))
        }
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun newVersionOpensOnlyTheApprovedSetupPageAndNeverAnInstaller() {
        val device = updateDevice()
        val available = "0.5.0-preview.22"
        try {
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("Start service") { _, rows ->
                    rows.single { it.text.toString() == "Updates" }.performClick()
                }
                screen.dialog("Daily update checks") { root ->
                    val input = root.all().filterIsInstance<EditText>().single()
                    input.setText("https://bad.example.test/setup/?key=value")
                    root.findViewById<Button>(android.R.id.button1).performClick()
                    assertNotNull(input.error)
                    input.setText(updateSite)
                    root.findViewById<Button>(android.R.id.button1).performClick()
                }
                screen.dialog("Check this site daily?") { root ->
                    assertTrue(root.findViewById<TextView>(android.R.id.message).text.contains(updateSite))
                    assertNull(scheduler.getPendingJob(updateJobId))
                    root.findViewById<Button>(android.R.id.button2).performClick()
                }
                assertNull(vault.updateSettings(device))
                if (InstrumentationRegistry.getArguments().getString("miseScreens") == "synthetic") {
                    check(!context.online() && android.os.Build.MODEL.contains("sdk", true))
                    screen.withScreen("Start service") { _, rows ->
                        rows.single { it.text.toString() == "Updates" }.performClick()
                    }
                    screen.dialog("Daily update checks") { root ->
                        root.all().filterIsInstance<EditText>().single().setText(updateSite)
                        root.findViewById<Button>(android.R.id.button1).performClick()
                    }
                    screen.dialog("Check this site daily?") { root ->
                        root.findViewById<Button>(android.R.id.button1).performClick()
                    }
                    screen.withScreen("Offline. Android will check when connected.")
                    checkDailyJob()
                    assertEquals(updateSite, vault.updateSettings(device)?.setup)
                }
            }
            vault.configureUpdates(device, UpdateSettings(updateSite).result(available, System.currentTimeMillis()))
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                val title = "New version available · " + available
                screen.withScreen(title) { root, rows ->
                    checkScreen(root, rows, "version")
                    rows.single { it.text.toString() == title }.performClick()
                }
                screen.dialog("New version available") { root ->
                    val rows = root.all().filterIsInstance<TextView>().filter { it.isShown }
                    assertTrue(rows.any { it.text.toString() == updateSite })
                    assertTrue(rows.any { it.text.toString() == "Installed · " + BuildConfig.VERSION_NAME })
                    assertTrue(rows.any { it.text.toString() == "Copy link" })
                    assertTrue(rows.any { it.text.toString() == "Mark done" })
                    checkScreen(root, rows, "updates")
                    var opened: Intent? = null
                    val monitor = object : Instrumentation.ActivityMonitor() {
                        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult {
                            opened = intent
                            return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
                        }
                    }
                    instrumentation.addMonitor(monitor)
                    try {
                        rows.single { it.text.toString() == "Open Setup" }.performClick()
                    } finally { instrumentation.removeMonitor(monitor) }
                    val intent = checkNotNull(opened)
                    assertEquals(Intent.ACTION_VIEW, intent.action)
                    assertTrue(intent.hasCategory(Intent.CATEGORY_BROWSABLE))
                    assertNull(intent.extras)
                    assertEquals(updateSite, intent.dataString)
                    rows.single { it.text.toString() == "Stop daily checks" }.performClick()
                }
                screen.withScreen("Daily checks are off.") { _, rows ->
                    assertFalse(rows.any { it.text.toString() == title })
                }
                assertNull(scheduler.getPendingJob(updateJobId))
                assertFalse(updateFile.exists())
                assertTrue(vault.status(device).apps.isEmpty())
            }
        } finally { vault.clear() }
    }

    @Test @SdkSuppress(minSdkVersion = 29)
    fun checkInRequiresAnApprovedAddressAndKeepsListeningSeparate() {
        check(vault.load() == null)
        val request = Enrollment.prepare(Invitation(Shop("https://api.example.test",
            "sb_publishable_fixture"), "d".repeat(64)))
        val approved = Enrollment(request.shop, request.id, request.token, null,
            System.currentTimeMillis() + 3600000, listOf("calls"))
        val site = "https://shop.example.test/mise/app/"
        val setup = site + "#mise-shift=" + "a".repeat(64)
        val saved = File(context.noBackupFilesDir, "attendance.v1")
        try {
            vault.save(approved)
            assertNull(vault.staffAddress(approved))
            ActivityScenario.launch(OrderPhoneActivity::class.java).use { screen ->
                screen.withScreen("I’m here") { _, rows -> rows.single { it.text.toString() == "I’m here" }.performClick() }
                screen.dialog("Set up staff check-in") { root ->
                    val field = root.all().filterIsInstance<EditText>().single()
                    assertFalse(field.isSaveEnabled)
                    field.setText("http://other.test/")
                    root.findViewById<Button>(android.R.id.button1).performClick()
                    assertNotNull(field.error)
                    field.setText(setup)
                    root.findViewById<Button>(android.R.id.button1).performClick()
                }
                screen.dialog("Use this shop address?") { root ->
                    assertTrue(root.findViewById<TextView>(android.R.id.message).text.contains(site))
                    assertFalse(saved.exists())
                    root.findViewById<Button>(android.R.id.button1).performClick()
                }
                val address = "Use your own staff PIN · " + site
                screen.withScreen(address)
                assertFalse(saved.readBytes().decodeToString().contains(site))
                assertEquals(site, PhoneVault(context).staffAddress(approved)?.site)
                assertTrue(runCatching { vault.setStaffAddress(request, null) }.isFailure)
                screen.recreate()
                screen.withScreen(address) { root, rows ->
                    checkScreen(root, rows, "staff")
                    rows.single { it.text.toString() == "I’m here" }.performClick()
                }
                screen.dialog("My shift") { root ->
                    val rows = root.all().filterIsInstance<TextView>().filter { it.isShown }
                    assertTrue(rows.any { it.text.toString() == site })
                    assertTrue(rows.any { it.text.toString() == "Open My shift" })
                    assertTrue(rows.any { it.text.toString() == "Copy link" })
                    assertFalse(rows.any { it.text.contains(approved.token) || it.text.contains("sb_publishable_") })
                    checkScreen(root, rows, "shift")
                    // Intercept dispatch on the device. Never open a real site during a test.
                    var opened: Intent? = null
                    val monitor = object : Instrumentation.ActivityMonitor() {
                        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult {
                            opened = intent
                            return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
                        }
                    }
                    instrumentation.addMonitor(monitor)
                    try {
                        rows.single { it.text.toString() == "Open My shift" }.performClick()
                    } finally { instrumentation.removeMonitor(monitor) }
                    val intent = checkNotNull(opened)
                    assertEquals(Intent.ACTION_VIEW, intent.action)
                    assertTrue(intent.hasCategory(Intent.CATEGORY_BROWSABLE))
                    assertNull(intent.extras)
                    val visit = checkNotNull(intent.data?.getQueryParameter("visit"))
                    assertEquals(AttendanceAddress(setup).link(approved.shop, visit), intent.dataString)
                    rows.single { it.text.toString() == "Mark done" }.performClick()
                }
                screen.withScreen(address)
                assertTrue(vault.status(approved).apps.isEmpty())
                assertNull(ListeningService.current)
            }
            vault.setStaffAddress(approved, null)
            assertNull(vault.staffAddress(approved))
            vault.setStaffAddress(approved, AttendanceAddress(setup))
        } finally {
            vault.clear()
            assertFalse(saved.exists())
        }
    }
}
