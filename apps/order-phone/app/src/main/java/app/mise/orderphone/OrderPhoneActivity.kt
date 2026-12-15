package app.mise.orderphone

import android.Manifest
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import android.text.InputFilter
import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.camera.view.PreviewView
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isEmpty
import androidx.core.view.isNotEmpty
import java.text.DateFormat
import java.util.Date

class OrderPhoneActivity : ComponentActivity() {
    private val model: PhoneModel by viewModels()
    private val ink = Color.rgb(23, 23, 22)
    private val muted = Color.rgb(93, 93, 90)
    private val border = Color.rgb(218, 218, 215)
    private val paper = Color.rgb(245, 245, 244)
    private val positive = Color.rgb(8, 115, 79)
    private val warning = Color.rgb(150, 64, 3)
    private var scanner: InvitationScanner? = null
    private lateinit var content: LinearLayout
    private val noticePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { redraw() }
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) scan() else setup("Camera access is off. Enter the invitation by hand.")
    }
    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() { setup() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(paper)
        }
        content = column()
        scroll.addView(content, android.widget.FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setContentView(scroll)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            val side = ((resources.displayMetrics.widthPixels - dp(520)) / 2).coerceAtLeast(0)
            v.setPadding(safe.left + side, safe.top, safe.right + side, safe.bottom)
            insets
        }
        onBackPressedDispatcher.addCallback(this, back)
        ListeningService.status.observe(this, model::update)
        PhoneUpdates.changed.observe(this, model::refreshUpdates)
        model.updates.observe(this) { redraw() }
        model.view.observe(this) { view ->
            when {
                view.locked -> {
                    begin("Saved connection", view.message)
                    action("Clear saved connection", top = 24) { disconnect() }
                }
                view.busy -> begin("Order phone", view.message)
                view.device == null -> setup(view.message)
                view.device.paired -> connected(view, view.device)
                else -> pending(view, view.device)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        redraw()
    }

    private fun redraw() {
        val state = model.view.value ?: return
        val device = state.device ?: return
        if (!state.busy && device.paired) connected(state, device)
    }

    private fun dp(n: Int) = (resources.displayMetrics.density * n + 0.5f).toInt()
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun shape(fill: Int, stroke: Int = border, radius: Int = 14) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        if (stroke != fill) setStroke(dp(1), stroke)
    }

    private fun <T : View> add(view: T, top: Int = 0, parent: LinearLayout = content,
                               height: Int = WRAP_CONTENT): T {
        parent.addView(view, LinearLayout.LayoutParams(MATCH_PARENT, height).apply { topMargin = dp(top) })
        return view
    }

    private fun label(value: String, size: Int = 14, bold: Boolean = false, color: Int = ink,
                      top: Int = 0, parent: LinearLayout = content) = add(TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(color)
        typeface = resources.getFont(if (bold) R.font.geist_semibold else R.font.geist_regular)
        setLineSpacing(dp(2).toFloat(), 1f)
    }, top, parent)

    private fun action(value: String, primary: Boolean = true, top: Int = 12,
                       parent: LinearLayout = content, click: () -> Unit) =
        add(Button(this).apply {
            text = value
            isAllCaps = false
            typeface = resources.getFont(R.font.geist_semibold)
            textSize = 15f
            setTextColor(if (primary) Color.WHITE else ink)
            val fill = if (primary) ink else Color.WHITE
            backgroundTintList = null
            background = android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(if (primary) 0x43ffffff else 0x22000000),
                shape(fill, if (primary) ink else border, 12), null)
            stateListAnimator = null
            minimumHeight = dp(48)
            setPadding(dp(16), dp(12), dp(16), dp(12))
            setOnClickListener { click() }
        }, top, parent)

    private fun card(top: Int = 20) = add(column().apply {
        background = shape(Color.WHITE)
        setPadding(dp(16), dp(12), dp(16), dp(16))
    }, top)

    private fun begin(title: String, explanation: String, nested: Boolean = false) {
        scanner?.close()
        scanner = null
        back.isEnabled = nested
        content.removeAllViews()
        content.setPadding(dp(16), dp(20), dp(16), dp(24))
        label(title, 24, true).let { ViewCompat.setAccessibilityHeading(it, true) }
        label(explanation, 14, color = muted, top = 8)
        (content.parent as ScrollView).scrollTo(0, 0)
    }

    private fun setup(message: String = "") {
        begin("Pair this order phone", "Connect this phone to your shop to check in with the manager.")
        if (message.isNotEmpty()) label(message, color = warning, top = 16)
        val steps = card()
        listOf("Open Mise on the manager’s device.", "Choose Manage devices, then Order phone.",
            "Select the channels and create a QR code.").forEachIndexed { index, text ->
            label((index + 1).toString() + ".   " + text, 15, top = if (index == 0) 4 else 12, parent = steps)
        }
        action("Scan pairing QR", top = 24) {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scan()
            else cameraPermission.launch(Manifest.permission.CAMERA)
        }
        action("Enter code by hand", false) { manual() }
        label("Scanning happens on this phone. Pairing requires approval in Mise. You can still record orders by hand in the shop’s Inbox.",
            13, color = muted, top = 16)
    }

    private fun scan() {
        begin("Scan pairing QR", "Hold the shop’s QR code inside the camera view.", true)
        val preview = add(PreviewView(this), 16, height = dp(320))
        action("Enter code by hand", false) { manual() }
        action("Cancel", false, 8) { setup() }
        scanner = InvitationScanner(this).also {
            it.open(preview) { invitation ->
                if (invitation == null) setup("Couldn’t read a shop invitation. Try again or enter the code by hand.")
                else confirm(invitation)
            }
        }
    }

    private fun field(name: String, hintText: String, max: Int, secret: Boolean = false): EditText {
        val title = label(name, 14, true, top = 18)
        val input = add(EditText(this).apply {
            id = View.generateViewId()
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
                if (secret) InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_TEXT_VARIATION_URI
            if (secret) transformationMethod = PasswordTransformationMethod.getInstance()
            filters = arrayOf(InputFilter.LengthFilter(max + 1))
            setTextColor(ink)
            setHintTextColor(muted)
            setTextSize(15f)
            hint = hintText
            minHeight = dp(48)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = shape(Color.WHITE, radius = 10)
        }, 6)
        title.labelFor = input.id
        return input
    }

    private fun manual() {
        begin("Enter pairing details", "Use your shop’s public connection settings and the one-time code under its QR. Never enter a server key.", true)
        val url = field("Shop backend URL", "https://", 2048)
        val key = field("Publishable key", "sb_publishable_…", 512, true)
        val code = field("Order phone code", "64 characters", 64, true)
        val note = label("", color = warning, top = 12).apply {
            visibility = View.GONE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        action("Check details", top = 20) {
            val invitation = runCatching {
                Invitation(Shop(url.text.toString().trim().removeSuffix("/"),
                    key.text.toString().trim()), code.text.toString().trim())
            }.getOrNull()
            if (invitation == null) {
                note.setText(R.string.invalid_invite)
                note.visibility = View.VISIBLE
            } else confirm(invitation)
        }
        action("Back", false, 8) { setup() }
    }

    private fun confirm(invitation: Invitation) {
        begin("Check the shop", "Compare this address with the shop’s connection settings before pairing.", true)
        val address = card()
        label("Shop backend", color = muted, parent = address)
        label(invitation.shop.apiUrl, 16, true, top = 6, parent = address)
        action("Request pairing", top = 24) { model.connect(invitation) }
        action("Cancel", false) { setup() }
    }

    private fun pending(view: PhoneView, device: Enrollment) {
        begin("Compare all four groups", "On the manager’s device, choose Check requests. Approve this phone only if every group matches.")
        val box = card()
        label(device.comparison(), 21, true, top = 4, parent = box).gravity = Gravity.CENTER
        label(view.message, color = muted, top = 16)
        action("Check approval", top = 20) { model.connect() }
        action("Cancel pairing", false) { disconnect() }
    }

    private fun connected(view: PhoneView, device: Enrollment) {
        val scroll = content.parent as ScrollView
        val offset = scroll.scrollY
        val queue = model.queue
        val active = queue.apps.isNotEmpty()
        val running = active && ListeningService.current != null
        val allowed = notificationAccess()
        val visible = indicatorAllowed()
        val options = AlertApp.entries.filter { it.source in device.sources }
        val selected = if (active) queue.apps else model.choices
        val ready = selected.isNotEmpty() && allowed && visible
        begin("Start service", when {
            active && !running -> "Service stopped. Pause and start again to resume."
            active -> view.message.ifEmpty { "Checking this phone’s listening status." }
            else -> "Listening is off. Choose which shop alerts to send to Mise."
        })
        val group = card(16)
        fun row(title: String, detail: String, ok: Boolean, button: String? = null, click: () -> Unit = {}) {
            if (group.isNotEmpty()) add(View(this).apply { setBackgroundColor(border) }, 6, group, dp(1))
            val line = add(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }, if (group.isEmpty()) 0 else 6, group)
            val icon = object : View(this) {
                private val path = Path()
                private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = dp(2).toFloat()
                    strokeJoin = Paint.Join.ROUND
                    strokeCap = Paint.Cap.ROUND
                    color = if (ok) positive else warning
                }
                override fun onDraw(canvas: Canvas) {
                    path.rewind()
                    val d = width / 20f
                    if (ok) {
                        canvas.drawCircle(10*d,10*d,8*d,p)
                        canvas.drawPath(path.apply { moveTo(6*d,10*d); lineTo(9*d,13*d); lineTo(14*d,7*d) },p)
                    } else {
                        canvas.drawPath(path.apply { moveTo(10*d,2*d); lineTo(19*d,17*d); lineTo(d,17*d); close() },p)
                        canvas.drawLine(10*d,7*d,10*d,10*d,p)
                        canvas.drawPoint(10*d,13.5f*d,p)
                    }
                }
            }
            line.addView(icon, LinearLayout.LayoutParams(dp(18),dp(18)).apply { marginEnd = dp(8) })
            val words = column().apply { minimumHeight = dp(44); gravity = Gravity.CENTER_VERTICAL }
            line.addView(words, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            label(title, 13, true, parent = words)
            label(detail, 12, color = muted, top = 2, parent = words)
            if (button != null) {
                line.addView(Button(this).apply {
                    text = button
                    isAllCaps = false
                    textSize = 12f
                    contentDescription = "$button · $title"
                    typeface = resources.getFont(R.font.geist_semibold)
                    minWidth = 0
                    minimumWidth = 0
                    minHeight = 0
                    minimumHeight = dp(44)
                    setTextColor(if (ok) ink else Color.WHITE)
                    backgroundTintList = null
                    val surface = if (ok) shape(Color.WHITE, border, 8) else shape(ink, ink, 8)
                    background = android.graphics.drawable.InsetDrawable(surface, 0, dp(6), 0, dp(6))
                    setPadding(dp(11), dp(8), dp(11), dp(8))
                    stateListAnimator = null
                    setOnClickListener { click() }
                }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginStart = dp(8) })
            }
        }

        row("Notification access", when {
            !allowed -> "Allow Mise in Android settings."
            !visible -> "Allow the ongoing status notice."
            !running -> "Allowed. Listening is off."
            !PhoneNotifications.connected -> "Waiting for Android to connect."
            else -> "Android is connected."
        }, allowed && visible && (!running || PhoneNotifications.connected),
            if (active || (allowed && visible)) "Settings" else null) {
            if (!allowed || visible) openListener() else enableNotice()
        }
        row("Battery saver", if (batteryRestricted()) "Android may pause alerts."
            else "Mise can run while the screen is off.", !batteryRestricted(),
            if (batteryRestricted()) "Review" else null) {
            settings(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
        row("Selected apps", when {
            options.isEmpty() -> "No supported channels assigned."
            selected.isEmpty() -> "Choose apps for this phone."
            else -> selections(selected, if (active) queue.group else model.chosenGroup)
        }, selected.isNotEmpty(), if (active || selected.isEmpty()) null else "Change") { chooseApps(options) }
        row("Ringer", if (ringerSilent()) "Silent or vibrate only." else "Sound is on for calls.",
            !ringerSilent(), if (ringerSilent()) "Turn on" else null) {
            settings(Intent(Settings.ACTION_SOUND_SETTINGS))
        }
        val internet = online()
        row("Internet", if (internet) "Connected. Offline alerts are queued." else "Offline. Use the original apps.", internet)
        val last = view.lastCheck
        val fresh = last != null && System.currentTimeMillis() - last in 0..89999
        row("Mise heartbeat", last?.let { "Last confirmed " +
            DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it)) } ?: "Check the connection to your shop.",
            fresh, "Check") { if (running) ListeningService.current?.refresh() else model.connect() }

        val destination = add(LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }, 6)
        val host = label(device.shop.apiUrl, 12, color = muted, parent = destination)
        host.layoutParams = LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)
        fun option(title: Int, description: String, click: () -> Unit) = destination.addView(Button(this).apply {
            setText(title)
            contentDescription = description
            textSize = 12f
            isAllCaps = false
            typeface = resources.getFont(R.font.geist_semibold)
            setTextColor(ink)
            setPadding(dp(8), 0, 0, 0)
            background = null
            minimumHeight = dp(44)
            setOnClickListener { click() }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        val updates = model.updates.value?.takeIf { it.deviceId == device.id }
        option(R.string.updates, "App updates") { updateDialog(device) }
        option(R.string.disconnect, "Disconnect this phone") { disconnect() }
        val newer = updates?.settings?.available(BuildConfig.VERSION_NAME)
        if (newer != null) {
            action("New version available · " + newer, false, top = 8) { updateDialog(device) }
        }
        val feedback = updates?.let {
            it.note.ifEmpty {
                when {
                    it.settings?.failed == true -> "Update check failed. Try again in Updates."
                    it.settings == null -> ""
                    it.settings.checkedAt == 0L -> "Waiting for the first update check."
                    newer == null -> "Daily checks on · No newer version found."
                    else -> ""
                }
            }
        }
        if (!feedback.isNullOrEmpty()) label(feedback, 13, color = muted, top = 4)
        if (queue.pending > 0) label("Waiting on this phone · ${queue.pending}. Only selected apps can send.", 13, color = muted, top = 8)
        if (!active && queue.groupPending > 0 && queue.group != null) {
            action("Review queued staff reports", false, top = 8) {
                AlertDialog.Builder(this).setTitle("Waiting for " + queue.group.title)
                    .setMessage("Staff reports waiting · " + queue.groupPending +
                        "\n\nResume the same group to send them. Before changing groups, check Team and Stock by hand. Discarding removes these reports from this phone only. Other alerts stay queued.")
                    .setNegativeButton("Keep reports", null)
                    .setPositiveButton("Discard reports") { _, _ -> model.discardReports(device, queue.group.key) }
                    .show().window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
        if (!active && view.message.isNotEmpty()) label(view.message, 13, color = muted, top = 12)
        action("I’m here", false, top = 12) { attendance(device) }
        label(model.staffAddress?.let { "Use your own staff PIN · " + it.site } ?: "Set up staff check-in on this phone.",
            12, color = muted, top = 8)
        content.addView(android.widget.Space(this), LinearLayout.LayoutParams(MATCH_PARENT,0,1f))
        if (active) {
            action("Pause listening", top = 18) { model.pause() }
        } else if (options.isNotEmpty()) {
            action(when {
                selected.isEmpty() -> "Choose apps"
                !allowed -> "Review notification access"
                !visible -> "Enable service notice"
                else -> "Start listening"
            }, top = 18) {
                when {
                    selected.isEmpty() -> chooseApps(options)
                    !allowed -> openListener()
                    !visible -> enableNotice()
                    ready -> confirmStart(device, selected)
                }
            }
        }
        label(if (active) "Pause before changing apps. Check the original apps for any missed alerts."
            else "Check the original apps and enter orders or payments by hand.", 12, color = muted, top = 10)
        if (offset > 0) scroll.post { scroll.scrollTo(0, offset) }
    }

    private fun updateDialog(device: Enrollment) {
        val status = model.updates.value?.takeIf { it.deviceId == device.id }
        val saved = status?.settings ?: return editUpdates(device, status?.note)
        val newer = saved.available(BuildConfig.VERSION_NAME)
        val body = column().apply { setPadding(dp(20), dp(12), dp(20), dp(12)) }
        val dialog = AlertDialog.Builder(this).setTitle(if (newer == null) "App updates" else "New version available")
            .setView(ScrollView(this).apply { addView(body) }).create()
        label("Installed · " + BuildConfig.VERSION_NAME, parent = body)
        if (newer != null) label("Available · " + newer, 16, true, top = 8, parent = body)
        label(saved.setup, 14, true, top = 12, parent = body)
        label(when {
            saved.failed -> "The last check failed. Verify the current version on Setup."
            saved.checkedAt == 0L -> "Waiting for the first check."
            else -> "Checked " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(saved.checkedAt))
        }, color = muted, top = 8, parent = body)
        label("Mise checks daily. Verify the download and install it yourself. Mark done only closes this window.",
            13, color = muted, top = 8, parent = body)
        fun current(): Boolean = model.view.value?.device === device &&
            model.updates.value?.settings?.setup == saved.setup && device.expiresAt > System.currentTimeMillis()
        action("Open Setup", parent = body) { if (current()) openLink(saved.setup) else dialog.dismiss() }
        action("Copy link", false, parent = body) { if (current()) copyLink("Setup", saved.setup) else dialog.dismiss() }
        action("Mark done", false, parent = body) { dialog.dismiss() }
        action("Check now", false, parent = body) {
            if (current()) model.checkVersion(device, saved)
            dialog.dismiss()
        }
        action("Change address", false, parent = body) { dialog.dismiss(); editUpdates(device) }
        action("Stop daily checks", false, parent = body) {
            if (current()) model.configureUpdates(device, null)
            dialog.dismiss()
        }
        dialog.show()
    }

    private fun editUpdates(device: Enrollment, note: String? = null) {
        val input = addressField(R.string.setup_address)
        val saved = model.updates.value?.takeIf { it.deviceId == device.id }?.settings
        input.setText(saved?.setup ?: model.staffAddress?.site?.removeSuffix("app/")?.plus("setup/").orEmpty())
        val builder = AlertDialog.Builder(this).setTitle("Daily update checks")
            .setMessage(listOfNotNull(note?.takeIf { it.isNotEmpty() },
                "Enter your shop’s public Setup page. Mise can check its download list once a day, even when listening is off. No shop keys or alerts are sent. You choose when to install.")
                .joinToString("\n\n"))
            .setView(input).setPositiveButton("Check address", null).setNegativeButton("Cancel", null)
        if (saved != null || !note.isNullOrEmpty()) builder.setNeutralButton("Turn off") { _, _ ->
            model.configureUpdates(device, null)
        }
        val dialog = builder.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val address = runCatching { setupAddress(input.text.toString().trim()) }.getOrNull()
            if (address == null) input.error = getString(R.string.invalid_setup)
            else {
                dialog.dismiss()
                AlertDialog.Builder(this).setTitle("Check this site daily?")
                    .setMessage(address + "\n\nConfirm the address with your manager. You can stop checks in Updates.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Check daily") { _, _ -> model.configureUpdates(device, address) }.show()
            }
        }
    }

    private fun attendance(device: Enrollment) {
        val address = model.staffAddress ?: return editAttendance(device)
        val body = column().apply { setPadding(dp(20), dp(12), dp(20), dp(12)) }
        val dialog = AlertDialog.Builder(this).setTitle("My shift")
            .setView(ScrollView(this).apply { addView(body) }).create()
        label(address.site, 15, true, parent = body)
        label("Check the address with your manager. Choose your name, enter your own PIN and confirm in My shift. Sign out before handing back the phone.",
            color = muted, top = 8, parent = body)
        fun currentLink(): String? {
            if (model.view.value?.device === device && model.staffAddress === address &&
                device.expiresAt > System.currentTimeMillis()) return address.link(device.shop)
            dialog.dismiss()
            Toast.makeText(this, "Check the phone’s connection with your manager.", Toast.LENGTH_LONG).show()
            return null
        }
        action("Open My shift", parent = body) { currentLink()?.let { openLink(it) } }
        action("Copy link", false, parent = body) { currentLink()?.let { copyLink("My shift", it) } }
        label("Can’t open your shift? Ask the manager to record your arrival in Team. Mark done only closes this window.",
            13, color = muted, top = 12, parent = body)
        action("Mark done", false, parent = body) { dialog.dismiss() }
        action("Change address", false, parent = body) { dialog.dismiss(); editAttendance(device) }
        dialog.show()
    }

    private fun openLink(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: RuntimeException) {
            Toast.makeText(this, "Copy the link into your shop browser.", Toast.LENGTH_LONG).show()
        }
    }

    private fun copyLink(name: String, url: String) {
        try {
            getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(name, url))
            Toast.makeText(this, "Copied. Paste into the shop browser.", Toast.LENGTH_SHORT).show()
        } catch (_: RuntimeException) {
            AlertDialog.Builder(this).setTitle("Select and copy this link")
                .setView(TextView(this).apply {
                    text = url
                    setTextIsSelectable(true)
                    setPadding(dp(20), dp(12), dp(20), dp(12))
                }).setPositiveButton("Close", null).show()
        }
    }

    private fun addressField(hint: Int) = EditText(this).apply {
            setHint(hint)
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            filters = arrayOf(InputFilter.LengthFilter(1025))
            setSingleLine()
            minimumHeight = dp(48)
        }
    private fun editAttendance(device: Enrollment) {
        val input = addressField(R.string.staff_address)
        val builder = AlertDialog.Builder(this).setTitle("Set up staff check-in")
            .setMessage("Ask the manager to pair this phone’s browser as a shared screen. On the PIN page, copy the order phone address and paste it here. The manager can also log your arrival in Team.")
            .setView(input).setPositiveButton("Check address", null).setNegativeButton("Cancel", null)
        if (model.staffAddress != null) builder.setNeutralButton("Remove") { _, _ -> model.setStaffAddress(device, null) }
        val dialog = builder.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val address = runCatching { AttendanceAddress(input.text.toString().trim()) }.getOrNull()
            if (address == null) input.error = getString(R.string.invalid_address)
            else {
                dialog.dismiss()
                AlertDialog.Builder(this).setTitle("Use this shop address?")
                    .setMessage(address.site + "\n\nCheck this address with your manager before anyone enters a PIN.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Save address") { _, _ -> model.setStaffAddress(device, address) }.show()
            }
        }
    }

    private fun chooseApps(options: List<AlertApp>) {
        val chosen = model.choices.toMutableSet()
        AlertDialog.Builder(this).setTitle("Choose shop apps")
            .setMultiChoiceItems(options.map { it.label }.toTypedArray(),
                BooleanArray(options.size) { options[it] in chosen }) { _, index, checked ->
                if (checked) chosen.add(options[index]) else chosen.remove(options[index])
            }
            .setPositiveButton("Save choices") { _, _ ->
                if (AlertApp.GROUP in chosen) chooseGroup(chosen.toSet())
                else {
                    model.chosenGroup = null
                    model.choices = chosen.toSet()
                    redraw()
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun chooseGroup(chosen: Set<AlertApp>) {
        val apps = listOf(AlertApp.CHAT, AlertApp.BUSINESS)
        AlertDialog.Builder(this).setTitle("Which app has the staff group?")
            .setItems(apps.map { it.label }.toTypedArray()) { _, index ->
                groupTitle(chosen, apps[index])
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun groupTitle(chosen: Set<AlertApp>, chat: AlertApp) {
        val field = EditText(this).apply {
            hint = "Exact group name"
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setText(model.chosenGroup?.takeIf { it.chat == chat }?.title)
            setSelection(length())
        }
        val body = column().apply { setPadding(dp(20), dp(12), dp(20), dp(12)) }
        label("Use the unique name in Team → Staff group. A group name alone cannot identify a sender.",
            parent = body)
        add(field, 12, body)
        val dialog = AlertDialog.Builder(this).setTitle("Staff group in " + chat.label)
            .setView(ScrollView(this).apply { addView(body) })
            .setNegativeButton("Cancel", null).setPositiveButton("Use group", null).show()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val selected = runCatching { StaffGroup(chat, field.text.toString()) }.getOrNull()
            if (selected == null) {
                field.error = "Enter 1–80 characters without spaces at the ends."
            } else if (model.queue.groupPending > 0 && model.queue.group?.key != selected.key) {
                field.error = "Review the waiting reports before choosing another group."
            } else {
                model.choices = chosen
                model.chosenGroup = selected
                dialog.dismiss()
                redraw()
            }
        }
    }

    private fun selections(apps: Set<AlertApp>, group: StaffGroup?) =
        apps.joinToString(", ") {
            if (it == AlertApp.GROUP && group != null) "Staff group · " + group.chat.label + " · " + group.title
            else it.label
        }

    private fun confirmStart(device: Enrollment, selected: Set<AlertApp>) {
        val group = model.chosenGroup
        val details = buildList {
            if (AlertApp.CHAT in selected || AlertApp.BUSINESS in selected) add("Customer names and direct messages")
            if (AlertApp.DIALER in selected) add("Missed caller labels")
            if (AlertApp.BKASH in selected || AlertApp.NAGAD in selected) add("Filtered payment text")
            if (AlertApp.GROUP in selected) add("Possible arrivals, delays and low stock with the sender’s number and time. Reports need manager confirmation. If a number is missing, use Team or Stock.")
        }
        val message = selections(selected, group) + "\n\n" + details.joinToString("\n") +
            "\n\nSend to " + device.shop.apiUrl +
            "\n\nAlerts wait encrypted on this phone until confirmed. Listening resumes after restart. Pause anytime here or in the service notice."
        AlertDialog.Builder(this).setTitle("Send selected shop alerts?")
            .setMessage(message)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Start listening") { _, _ ->
                if (model.view.value?.device === device && model.choices == selected &&
                    model.chosenGroup === group) model.listen()
            }.show().window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun settings(intent: Intent, fallback: Intent? = null) {
        try { startActivity(intent) } catch (_: RuntimeException) {
            if (fallback != null) settings(fallback)
            else Toast.makeText(this, "Open Android settings to check this permission.", Toast.LENGTH_LONG).show()
        }
    }

    private fun openListener() {
        AlertDialog.Builder(this).setTitle("Review Android access")
            .setMessage("Android grants access to notifications across apps. Use a dedicated shop phone. Mise only processes new alerts from the apps you select after you start listening. Turn access off here at any time.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Open settings") { _, _ ->
                val list = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                if (Build.VERSION.SDK_INT >= 30) settings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        ComponentName(this, PhoneNotifications::class.java).flattenToString()), list)
                else settings(list)
            }.show()
    }

    private fun enableNotice() {
        if (Build.VERSION.SDK_INT >= 33 && !model.noticeRequested &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
            model.noticeRequested = true
            noticePermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else settings(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
    }

    private fun disconnect() {
        AlertDialog.Builder(this).setTitle("Clear this connection?")
            .setMessage("This stops listening and daily checks and erases pending alerts, the staff address and this app’s connection. Check the original apps first. Revoke the order phone and its separate browser pairing in Mise.")
            .setNegativeButton("Keep", null).setPositiveButton("Clear access") { _, _ -> model.disconnect() }
            .show()
    }

    override fun onDestroy() {
        scanner?.close()
        super.onDestroy()
    }
}
