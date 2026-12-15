package app.mise.orderphone

import android.Manifest
import android.app.AlertDialog
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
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

    private fun action(value: String, primary: Boolean = true, top: Int = 12, click: () -> Unit) =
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
        }, top)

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
        label(title, 26, true).let { ViewCompat.setAccessibilityHeading(it, true) }
        label(explanation, 15, color = muted, top = 8)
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
        begin("Start service", "Check this phone’s connection and the channels your manager assigned.")
        val group = card()
        fun row(title: String, description: String, ok: Boolean = false) {
            if (group.isNotEmpty()) add(View(this).apply { setBackgroundColor(border) }, 12, group, dp(1))
            label(title, 15, true, top = if (group.isEmpty()) 4 else 12, parent = group)
            label(description, 14, color = if (ok) positive else muted, top = 4, parent = group)
        }
        row("Shop connection", device.shop.apiUrl)
        row("Assigned channels", device.sources.joinToString(", ") { channels.getValue(it) })
        row("Mise heartbeat", view.lastCheck?.let {
            "Last confirmed " + DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(it))
        } ?: "Check the connection to report to the shop.", view.lastCheck != null)
        row("Notification access", "Listening is off in this preview. Check alerts on the phone and save orders by hand in the Inbox.")
        if (view.message.isNotEmpty()) label(view.message, color = muted, top = 12)
        action("Check connection", top = 20) { model.connect() }
        action("Disconnect this phone", false) { disconnect() }
    }

    private fun disconnect() {
        AlertDialog.Builder(this).setTitle("Clear this connection?")
            .setMessage("This removes the saved access on this phone. Also revoke the device in Mise.")
            .setNegativeButton("Keep", null).setPositiveButton("Clear access") { _, _ -> model.disconnect() }
            .show()
    }

    override fun onDestroy() {
        scanner?.close()
        super.onDestroy()
    }
}
