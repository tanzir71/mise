package app.mise.orderphone

import android.app.Notification
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat

// Pass only new callbacks from this Android profile. Never enumerate old
// notifications or read extras before the device and app checks have passed.
internal fun PhoneVault.receivePosted(device: Enrollment, event: StatusBarNotification, dialer: String?): QueueResult {
    if (event.user != android.os.Process.myUserHandle()) return QueueResult.IGNORED
    return receiveNotification(device, event.packageName, dialer, event.postTime) { app, group ->
        projectNotification(app, event.notification, event.postTime, group)
    }
}

internal fun projectNotification(app: AlertApp, note: Notification, postedAt: Long, group: StaffGroup? = null): PhoneAlert? {
    if (note.flags and (Notification.FLAG_GROUP_SUMMARY or Notification.FLAG_ONGOING_EVENT or
            Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_LOCAL_ONLY) != 0) return null
    return when (app) {
        AlertApp.DIALER -> {
            // CATEGORY_CALL also includes ongoing and incoming calls. On a
            // dialer without the missed_call category, use manual entry.
            if (note.category != "missed_call") return null
            val name = note.extras?.getCharSequence(Notification.EXTRA_TITLE) ?: return null
            PhoneAlert.create(app, postedAt, name.toString(), "")
        }
        AlertApp.GROUP -> {
            if (group == null || note.category != Notification.CATEGORY_MESSAGE) return null
            val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(note) ?: return null
            if (!style.isGroupConversation || style.conversationTitle?.toString() != group.title) return null
            val message = style.messages.lastOrNull() ?: return null
            val sender = message.person ?: return null
            if (sender == style.user || message.dataUri != null || message.dataMimeType != null) return null
            val number = groupSender(sender.uri) ?: return null
            PhoneAlert.group(group.key, message.timestamp, number, message.text?.toString()?.trim() ?: return null)
        }
        AlertApp.CHAT, AlertApp.BUSINESS -> {
            if (note.category != Notification.CATEGORY_MESSAGE) return null
            val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(note) ?: return null
            if (style.isGroupConversation || style.conversationTitle != null) return null
            val message = style.messages.lastOrNull() ?: return null
            val sender = message.person ?: return null  // Self replies have no sender.
            if (sender == style.user || message.dataUri != null) return null
            PhoneAlert.create(app, message.timestamp, sender.name?.toString() ?: return null,
                message.text?.toString() ?: return null)
        }
        AlertApp.BKASH, AlertApp.NAGAD -> {
            val extras = note.extras ?: return null
            val text = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
                ?: extras.getCharSequence(Notification.EXTRA_TEXT) ?: return null
            PhoneAlert.create(app, postedAt, extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty(),
                text.toString())
        }
    }
}

internal class AlertDelivery(
    private val vault: PhoneVault, private val post: PhoneTransport = PhoneTransport(ShopTransport::capture)
) {
    // Read and commit under separate locks. On timeout, revocation or a
    // mismatched response nothing advances. Only a verified receipt removes data.
    fun sendNext(device: Enrollment): Boolean {
        val alert = vault.next(device) ?: return false
        val reply = post.send(device, alert.request(device))
        vault.acknowledge(device, alert, reply)
        return true
    }
}
