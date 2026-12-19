package com.bismancatholic.cathedralknights.widgets

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.bismancatholic.cathedralknights.MainActivity
import com.bismancatholic.cathedralknights.R
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.core.WidgetEvent
import java.time.Instant

/** Colors shared by the widgets; the same navy, gold and red as the app. */
object WidgetColors {
    val navy = Color(0xFF0B2A55)
    val gold = Color(0xFFE2B33C)
    val red = Color(0xFFC84234)
    val white = Color.White
    val faded = Color(0xCCFFFFFF)
}

fun open(context: Context, link: AppLink): Action =
    actionStartActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.toUri()), context, MainActivity::class.java))

fun openApp(context: Context): Action = actionStartActivity(Intent(context, MainActivity::class.java))

fun style(size: Int, color: Color = WidgetColors.white, bold: Boolean = false) =
    TextStyle(color = ColorProvider(color), fontSize = size.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)

/** The navy card every widget sits on. */
@Composable
fun WidgetFrame(action: Action, content: @Composable () -> Unit) {
    Box(
        modifier = GlanceModifier.fillMaxSize().background(WidgetColors.navy).cornerRadius(16.dp).padding(12.dp)
            .clickable(action),
        contentAlignment = Alignment.TopStart,
    ) { content() }
}

@Composable
fun WidgetHeader(title: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Image(ImageProvider(R.drawable.emblem_council), contentDescription = null, modifier = GlanceModifier.size(18.dp))
        Spacer(GlanceModifier.width(6.dp))
        Text(title.uppercase(), style = style(11, WidgetColors.gold, bold = true), maxLines = 1)
    }
}

@Composable
fun EventLine(event: WidgetEvent, now: Instant) {
    Column {
        Text(event.title, style = style(14, bold = true), maxLines = 1)
        Text(event.whenText(now), style = style(12, WidgetColors.faded), maxLines = 1)
    }
}

@Composable
fun EmptyText(text: String) {
    Text(text, style = style(13, WidgetColors.faded), maxLines = 3)
}
