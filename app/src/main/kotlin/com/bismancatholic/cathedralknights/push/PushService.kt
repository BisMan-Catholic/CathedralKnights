package com.bismancatholic.cathedralknights.push

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.bismancatholic.cathedralknights.MainActivity
import com.bismancatholic.cathedralknights.R
import com.bismancatholic.cathedralknights.appModel
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.reminders.ReminderScheduler
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Officers' messages from the council server, through Firebase Cloud Messaging.
 * The Android counterpart of the iOS app's remote notifications.
 */
class PushService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        appModel.registerPush(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val title = data["title"] ?: message.notification?.title ?: return
        val body = data["body"] ?: message.notification?.body.orEmpty()
        show(this, title, body, data["messageId"]?.toIntOrNull())
        // Bring the Messages tab and the widgets up to date with the new message.
        appModel.refreshSoon()
    }

    companion object {
        /** True once Firebase has started, which needs the app built with google-services.json. */
        fun available(context: Context): Boolean = FirebaseApp.getApps(context).isNotEmpty()

        /** This phone's current token, or null when notifications from officers aren't set up. */
        suspend fun currentToken(context: Context): String? {
            if (!available(context)) return null
            return suspendCancellableCoroutine { cont ->
                FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                    cont.resume(if (task.isSuccessful) task.result else null)
                }
            }
        }

        /** Shows one officers' message. Tapping it opens that message in the Messages tab. */
        fun show(context: Context, title: String, body: String, messageId: Int?) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) return
            val open = Intent(Intent.ACTION_VIEW, Uri.parse(AppLink.Messages(messageId).toUri()), context, MainActivity::class.java)
            val tap = PendingIntent.getActivity(
                context, messageId ?: 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notification = NotificationCompat.Builder(context, ReminderScheduler.CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(context.getColor(R.color.navy))
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .build()
            try {
                NotificationManagerCompat.from(context).notify("message", messageId ?: 0, notification)
            } catch (_: SecurityException) {
                // Notifications were turned off between the check and the post.
            }
        }
    }
}
