package com.bismancatholic.cathedralknights.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Celebration
import androidx.compose.material.icons.filled.Church
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Paid
import androidx.compose.material.icons.filled.SelfImprovement
import androidx.compose.material.icons.filled.VolunteerActivism
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.R
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.EventCategory
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request

// Pieces the screens share: opening links, the council banner, section cards, event rows and QR codes.

/** Opens a website page in a browser tab over the app, like SafariView on iPhone. */
fun Context.openInApp(url: String) {
    val colors = CustomTabColorSchemeParams.Builder().setToolbarColor(Brand.navy.toArgb()).build()
    runCatching { CustomTabsIntent.Builder().setDefaultColorSchemeParams(colors).setShowTitle(true).build().launchUrl(this, Uri.parse(url)) }
        .onFailure { openOutside(url) }
}

/** Hands a link to whatever app handles it: the browser, a calendar, maps, the meeting app. */
fun Context.openOutside(url: String) {
    try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
    }
}

fun Context.share(text: String, subject: String? = null) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    subject?.let { send.putExtra(Intent.EXTRA_SUBJECT, it) }
    startActivity(Intent.createChooser(send, null))
}

/** Google Calendar can subscribe to the council's calendar feed (the iPhone app uses webcal:// for Apple Calendar). */
fun calendarSubscribeUrl(feed: String): String {
    val webcal = feed.replaceFirst(Regex("^https?://"), "webcal://")
    return "https://calendar.google.com/calendar/render?cid=" + Uri.encode(webcal)
}

val EventCategory.icon: ImageVector
    get() = when (this) {
        EventCategory.MEETING -> Icons.Filled.Groups
        EventCategory.MASS -> Icons.Filled.Church
        EventCategory.PRAYER -> Icons.Filled.SelfImprovement
        EventCategory.MENS_GROUP -> Icons.Filled.Groups
        EventCategory.SOCIAL -> Icons.Filled.Celebration
        EventCategory.SERVICE -> Icons.Filled.VolunteerActivism
        EventCategory.FUNDRAISER -> Icons.Filled.Paid
        EventCategory.PARISH -> Icons.Filled.Church
        EventCategory.OTHER -> Icons.Filled.Event
    }

/** Navy banner with the council emblem, at the top of Home, Join and McGivney. */
@Composable
fun CouncilBanner(title: String, subtitle: String) {
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Brand.navy).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(painterResource(R.drawable.emblem_council), contentDescription = null, modifier = Modifier.size(56.dp))
        Spacer(Modifier.width(14.dp))
        Column {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Color.White)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = Brand.gold)
        }
    }
}

/** A titled, rounded section, like the iPhone app's grouped cards. */
@Composable
fun Section(title: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Surface(shape = RoundedCornerShape(14.dp), tonalElevation = 2.dp, modifier = Modifier.fillMaxWidth()) {
            Box(Modifier.padding(14.dp)) { content() }
        }
    }
}

@Composable
fun EventRow(event: CalendarEvent, showDate: Boolean, remind: Boolean, onClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            Modifier.size(32.dp).clip(CircleShape).background(Brand.gold.copy(alpha = 0.25f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(event.category.icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(event.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(event.whenLabel(showDate), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (event.location.isNotEmpty()) {
                Text(event.location, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (event.isJoinable()) {
                Text(
                    "Tap to Join",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.clip(RoundedCornerShape(50)).background(Brand.red).padding(horizontal = 8.dp, vertical = 3.dp),
                )
            } else if (event.meetingUrl != null) {
                Icon(Icons.Outlined.Videocam, contentDescription = "Online option", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (remind) Icon(Icons.Filled.Notifications, contentDescription = "Reminder on", tint = Brand.gold, modifier = Modifier.size(16.dp))
        }
    }
}

/** Big red button shown while a meeting with an online link is about to start or in progress. */
@Composable
fun TapToJoinCard(event: CalendarEvent, onJoin: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Brand.red).clickable(onClick = onJoin).padding(16.dp)
            .semantics { contentDescription = "Tap to Join, ${event.title}. Opens the online meeting." },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Videocam, contentDescription = null, tint = Color.White)
        Spacer(Modifier.width(14.dp))
        Column {
            Text("Tap to Join", color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            val whenText = if (event.isHappening()) "happening now" else "starts ${com.bismancatholic.cathedralknights.core.Formats.time(event.start)}"
            Text("${event.title} · $whenText", color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** A QR code drawn with ZXing, black on white so any phone camera can read it. */
@Composable
fun QrCode(text: String, modifier: Modifier = Modifier, contentDescription: String? = null) {
    val bitmap = remember(text) { qrBitmap(text, 512) }
    Image(
        bitmap.asImageBitmap(),
        contentDescription = contentDescription,
        modifier = modifier.clip(RoundedCornerShape(12.dp)).background(Color.White).padding(12.dp),
    )
}

private fun qrBitmap(text: String, size: Int): Bitmap {
    val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 0))
    val pixels = IntArray(size * size) { i -> if (matrix[i % size, i / size]) android.graphics.Color.BLACK else android.graphics.Color.WHITE }
    return Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
}

/** A news picture from the council website, loaded over the same connection the app already uses. */
@Composable
fun RemoteImage(url: String?, modifier: Modifier = Modifier) {
    var bitmap by remember(url) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(url) {
        if (url == null) return@LaunchedEffect
        bitmap = withContext(Dispatchers.IO) {
            runCatching {
                ApiClient.defaultHttp.newCall(Request.Builder().url(url).build()).execute().use { r ->
                    if (r.isSuccessful) BitmapFactory.decodeStream(r.body.byteStream()) else null
                }
            }.getOrNull()
        }
    }
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        bitmap?.let { Image(it.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
    }
}

/** A full-width button row used by the quick links and McGivney links. */
@Composable
fun LinkTile(title: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(
        modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.08f))
            .clickable(onClick = onClick).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
    }
}
