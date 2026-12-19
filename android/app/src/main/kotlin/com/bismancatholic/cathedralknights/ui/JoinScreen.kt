package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.BuildConfig

private const val JOIN_NEW = "https://cathedralknights.church/new"
private const val JOIN_TRANSFER = "https://cathedralknights.church/transfer"

/** Join tab. Prospects register on the council website; members get a QR code and a link to invite a friend. */
@Composable
fun JoinScreen(state: AppState) {
    val context = LocalContext.current
    val joinUrl = state.config?.links?.join ?: (BuildConfig.API_BASE_URL.trimEnd('/') + "/join")

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (state.signedIn) {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Brand.gold.copy(alpha = 0.15f)).padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Invite a man to join", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "Have him scan this with his phone's camera. It opens the council's join page.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                val qr = joinUrl + (if ('?' in joinUrl) "&" else "?") + "src=qr"
                QrCode(qr, Modifier.size(200.dp), contentDescription = "QR code for the council's join page")
                OutlinedButton(onClick = {
                    context.share(
                        "I'd love for you to join the Knights of Columbus at the Cathedral. Tap to join: $joinUrl",
                        subject = "Join the Cathedral Knights",
                    )
                }) {
                    Icon(Icons.Filled.Share, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Share invite link")
                }
            }
        }
        CouncilBanner("Join the Knights", "Charity · Unity · Fraternity · Patriotism")
        Text(
            "Catholic men 18 and older are invited to join the Cathedral Knights at ${state.config?.council?.parish ?: "the Cathedral of the Holy Spirit"}. Serve your parish, grow in faith and stand with your brothers. Your family is protected and supported along the way.",
            style = MaterialTheme.typography.bodyMedium,
        )
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            JoinChoice("I'm new to the Knights", "Register as a new Knight", Icons.Filled.PersonAdd, filled = true) {
                context.openOutside(state.config?.links?.joinNew ?: JOIN_NEW)
            }
            JoinChoice("I'm transferring", "Already a Knight? Move your membership to Council 6540", Icons.Filled.SwapHoriz, filled = false) {
                context.openOutside(state.config?.links?.joinTransfer ?: JOIN_TRANSFER)
            }
            Note("Both open the registration form on cathedralknights.church. A Brother Knight will follow up with next steps.")
        }
    }
}

@Composable
private fun JoinChoice(title: String, detail: String, icon: ImageVector, filled: Boolean, onClick: () -> Unit) {
    val fg = if (filled) Color.White else MaterialTheme.colorScheme.primary
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (filled) Brand.navy else MaterialTheme.colorScheme.primary.copy(alpha = 0.1f))
            .clickable(onClick = onClick).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = fg)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = fg, fontWeight = FontWeight.Bold)
            Text(detail, color = fg.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
        }
        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, tint = fg)
    }
}
