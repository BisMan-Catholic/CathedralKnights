package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Error
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.ApiException
import com.bismancatholic.cathedralknights.core.MemberProfile
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.launch

/** "December 11, 2026", in the phone's time zone. */
fun longDate(instant: Instant): String =
    DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withZone(ZoneId.systemDefault()).format(instant)

fun dollars(amount: Double): String = NumberFormat.getCurrencyInstance(Locale.US).format(amount)

/**
 * Shown in place of the membership card while a member's dues are behind: why the card is held, what he owes,
 * Pay Dues Online and "I just paid my dues".
 */
@Composable
fun CardHoldPanel(member: MemberProfile, state: AppState, model: AppModel) {
    val context = LocalContext.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Brand.red.copy(alpha = 0.08f)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Error, contentDescription = null, tint = Brand.red)
            Spacer(Modifier.width(6.dp))
            Text("Your card is on hold", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = Brand.red)
        }
        Text(
            state.duesMessage ?: "Our records show your dues paid through ${member.duesPaidThrough}. Your card will be ready once your dues are paid.",
            style = MaterialTheme.typography.bodyMedium,
        )
        member.owedBalance?.let { Text("Balance due: ${dollars(it)}", fontWeight = FontWeight.SemiBold) }
        state.config?.links?.dues?.let { url ->
            Button(onClick = { context.openInApp(url) }, colors = ButtonDefaults.buttonColors(containerColor = Brand.navy)) { Text("Pay Dues Online") }
        }
        ClaimDuesPaidButton(member, model)
    }
}

/**
 * "I just paid my dues": makes the card good for the council's grace period while the Financial Secretary records the
 * payment. Offered once for each year he owes, and only when the council sets a grace period.
 */
@Composable
fun ClaimDuesPaidButton(member: MemberProfile, model: AppModel) {
    if (!member.canSayDuesPaid) return
    val scope = rememberCoroutineScope()
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val days = (member.graceDays ?: 0).let { if (it == 1) "1 day" else "$it days" }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedButton(onClick = { confirming = true }, enabled = !busy) {
            if (busy) {
                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(6.dp))
            }
            Text("I just paid my dues")
        }
        Text(
            "Already paid? Your card works for $days while the Financial Secretary records your payment.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Brand.red) }
    }

    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Did you just pay your dues?") },
            text = { Text("Your card will work for $days while your payment is recorded. You can do this once for each year of dues.") },
            confirmButton = {
                TextButton(onClick = {
                    confirming = false
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            model.claimDuesPaid()
                        } catch (e: ApiException) {
                            error = e.message
                            model.refreshMember()
                        } finally {
                            busy = false
                        }
                    }
                }) { Text("Yes, I Paid My Dues") }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Cancel") } },
        )
    }
}
