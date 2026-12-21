package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Autorenew
import androidx.compose.material.icons.filled.CreditCard
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.MemberProfile
import kotlinx.coroutines.launch

/**
 * Dues: when the member's dues are paid through, and whether he pays them automatically. Recurring members get a
 * link to manage the payment on the council website; everyone else gets Pay Dues Online.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DuesScreen(state: AppState, model: AppModel) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    Scaffold(topBar = { TopAppBar(title = { Text("Dues") }) }) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; model.refreshMember(); refreshing = false } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                val member = state.member
                if (member != null && state.signedIn) SignedIn(member, state, model) else SignedOut(state, model)
            }
        }
    }
}

@Composable
private fun SignedIn(member: MemberProfile, state: AppState, model: AppModel) {
    val context = LocalContext.current
    val payUrl = state.config?.links?.dues
    // Older servers don't send managePayments; fall back to the same page on the council website.
    val manageUrl = state.config?.links?.managePayments ?: state.config?.council?.website?.trimEnd('/')?.plus("/payments")

    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(
            if (member.duesCurrent) Icons.Filled.Verified else Icons.Filled.Error,
            contentDescription = null,
            tint = if (member.duesCurrent) Brand.green else Brand.red,
            modifier = Modifier.size(36.dp),
        )
        Spacer(Modifier.width(12.dp))
        Column {
            Text("Paid through December 31, ${member.duesPaidThrough}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(when { member.paymentBeingRecorded -> "Payment being recorded"; member.duesCurrent -> "In good standing"; else -> "Dues not current" }, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }

    when {
        member.paysRecurringDues -> {
            Section("Recurring payment") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Autorenew, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(Modifier.width(8.dp))
                        Text("You pay your dues automatically")
                    }
                    member.nextRecurringPayment?.let { Text("Next payment: January 1, $it", fontWeight = FontWeight.SemiBold) }
                    manageUrl?.let { OutlinedButton(onClick = { context.openInApp(it) }) { Text("Manage Recurring Payment") } }
                    Note("After the first payment, recurring dues come out on January 1 each year. Manage opens the council website, where you sign in to change or cancel your payment.")
                }
            }
            if (!member.duesCurrent) Unpaid(member, state, payUrl, model)
        }
        member.paymentBeingRecorded -> Section("Your payment") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val claim = member.duesClaim!!
                Text("You told us you paid on ${longDate(claim.claimedAt)}. Your card works until ${longDate(claim.validUntil)} while the Financial Secretary records your payment.")
                member.owedBalance?.let { Text("Balance due: ${dollars(it)}", fontWeight = FontWeight.SemiBold) }
                Note("Once your payment is recorded, your card updates itself. If it isn't recorded by then, your card goes on hold again.")
            }
        }
        member.duesCurrent -> Section("Pay your dues") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("You're all set for ${member.duesPaidThrough}. Pay online when it's time to renew.")
                payUrl?.let { OutlinedButton(onClick = { context.openInApp(it) }) { Text("Pay Dues Online") } }
                Note(FOOTER)
            }
        }
        else -> Unpaid(member, state, payUrl, model)
    }
}

private const val FOOTER = "The Financial Secretary records each payment, and your card updates itself."

@Composable
private fun Unpaid(member: MemberProfile, state: AppState, payUrl: String?, model: AppModel) {
    val context = LocalContext.current
    Section("Pay your dues") {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(state.duesMessage ?: "Our records show your dues paid through ${member.duesPaidThrough}.")
            member.owedBalance?.let { Text("Balance due: ${dollars(it)}", fontWeight = FontWeight.SemiBold) }
            payUrl?.let { Button(onClick = { context.openInApp(it) }) { Text("Pay Dues Online") } }
            ClaimDuesPaidButton(member, model)
            Note("Your membership card is on hold until your dues are paid. $FOOTER")
        }
    }
}

@Composable
private fun SignedOut(state: AppState, model: AppModel) {
    val context = LocalContext.current
    Icon(Icons.Filled.CreditCard, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(44.dp))
    Text("See your dues", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    Text(
        "Sign in with your member number and last name to see when your dues are paid through and whether you pay them automatically.",
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Button(onClick = { model.select(AppTab.CARD) }) { Text("Sign In") }
    state.config?.links?.dues?.let { OutlinedButton(onClick = { context.openInApp(it) }) { Text("Pay Dues Online") } }
}

@Composable
fun Note(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
