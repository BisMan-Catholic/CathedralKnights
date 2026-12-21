package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Badge
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.R
import com.bismancatholic.cathedralknights.core.ApiException
import com.bismancatholic.cathedralknights.core.MemberProfile
import com.bismancatholic.cathedralknights.core.PassKind
import kotlinx.coroutines.launch

/** Membership card: sign in with member number and last name, then see the card in the app (it works offline). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardScreen(state: AppState, model: AppModel) {
    Scaffold(topBar = { TopAppBar(title = { Text("Membership Card") }) }) { padding ->
        val member = state.member
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (member != null && state.signedIn) MemberCard(member, state, model) else SignIn(state, model)
        }
    }
}

@Composable
private fun SignIn(state: AppState, model: AppModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var memberNumber by rememberSaveable { mutableStateOf("") }
    var lastName by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<ApiException?>(null) }
    val ready = memberNumber.count(Char::isDigit) >= 5 && lastName.isNotBlank() && !busy

    fun submit() {
        if (!ready) return
        busy = true
        error = null
        scope.launch {
            try {
                model.signIn(memberNumber, lastName)
            } catch (e: ApiException) {
                error = e
            } catch (e: Exception) {
                error = ApiException.Server(0, "unknown", e.message, null)
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(Icons.Filled.Badge, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(44.dp))
        Text("Get your membership card", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(
            "Enter your member number and last name as the Council has them. Members whose dues are current see their Council card here, and Sir Knights of the 4th Degree also see their Assembly card.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = memberNumber,
            onValueChange = { memberNumber = it.filter(Char::isDigit) },
            label = { Text("Member number") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = lastName,
            onValueChange = { lastName = it },
            label = { Text("Last name") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Go),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onGo = { submit() }),
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            "Your member number is on the membership card the Council emails you each year as a PDF (or your printed card, if you asked for one). The Financial Secretary can also look it up for you.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        error?.let { e ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Error, contentDescription = null, tint = Brand.red)
                Spacer(Modifier.width(6.dp))
                Text(e.message.orEmpty(), color = Brand.red)
            }
            val dues = (e as? ApiException.Server)?.duesUrl ?: if (e.isDuesUnpaid) state.config?.links?.dues else null
            dues?.let { url -> TextButton(onClick = { context.openInApp(url) }) { Text("Pay Dues Online") } }
        }
        Button(onClick = ::submit, enabled = ready, modifier = Modifier.fillMaxWidth()) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Text("Get My Card", fontWeight = FontWeight.Bold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MemberCard(member: MemberProfile, state: AppState, model: AppModel) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val pager = rememberPagerState { member.passes.size }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = { scope.launch { refreshing = true; model.refreshMember(); refreshing = false } },
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            // A member who's behind gets no card until he pays or taps "I just paid my dues".
            if (member.cardOnHold) {
                Column(Modifier.padding(horizontal = 16.dp)) { CardHoldPanel(member, state, model) }
            } else {
                HorizontalPager(pager, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp), pageSpacing = 12.dp) { page ->
                    CardFace(member, member.passes[page], state.config?.council?.supremeKnight ?: "Patrick E. Kelly")
                }
            }
            if (!member.cardOnHold && member.passes.size > 1) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    repeat(member.passes.size) { i ->
                        Spacer(
                            Modifier.size(8.dp).clip(CircleShape)
                                .background(if (pager.currentPage == i) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant)
                        )
                    }
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    if (member.duesCurrent) Icons.Filled.Verified else Icons.Filled.Error,
                    contentDescription = null,
                    tint = if (member.duesCurrent) Brand.green else Brand.red,
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    when {
                        member.paymentBeingRecorded -> "Good until ${longDate(member.validUntil)} while your payment is recorded"
                        member.duesCurrent -> "In good standing · ${member.degreeTitle} Degree"
                        else -> "Dues paid through ${member.duesPaidThrough}"
                    },
                    style = MaterialTheme.typography.titleSmall,
                )
            }

            val verify = member.verifyUrl
            if (verify != null && member.duesCurrent) {
                QrCode(verify, Modifier.size(200.dp), contentDescription = "Code to check your membership card")
                Text(
                    "Show this code when someone needs to check your card.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 32.dp),
                )
            }

            if (member.duesCurrent && state.config?.googleWalletEnabled == true) {
                GoogleWalletSection(model)
            }


            TextButton(onClick = { confirmSignOut = true }) { Text("Sign Out", color = Brand.red) }
        }
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            title = { Text("Sign out of your membership card?") },
            text = { Text("You can sign in again any time with your member number and last name.") },
            confirmButton = {
                TextButton(onClick = { confirmSignOut = false; scope.launch { model.signOut() } }) { Text("Sign Out", color = Brand.red) }
            },
            dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text("Cancel") } },
        )
    }
}

/** Adds the member's cards to Google Wallet: the server signs a link and Google Wallet opens it. */
@Composable
private fun GoogleWalletSection(model: AppModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 16.dp)) {
        AddToGoogleWalletButton(
            enabled = !busy,
            onClick = {
                busy = true
                error = null
                scope.launch {
                    try {
                        context.openOutside(model.api.googleWalletUrl())
                    } catch (e: ApiException) {
                        error = e.message
                    } finally {
                        busy = false
                    }
                }
            },
        )
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        error?.let { Text(it, color = Brand.red, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center) }
    }
}

/** The card as the app draws it, matching the Wallet card's layout on iPhone. */
@Composable
fun CardFace(member: MemberProfile, kind: PassKind, supremeKnight: String) {
    val assembly = kind == PassKind.ASSEMBLY
    val description = buildString {
        append(if (assembly) "Assembly card. " else "Council card. ")
        if (assembly && !member.assemblyOfficerTitles.isNullOrEmpty()) append("${member.assemblyOfficerTitles!!.joinToString(", ")}. ")
        append("${member.name}, member number ${member.memberNumber}, ")
        append(if (assembly) "Assembly ${member.assemblyNumber.orEmpty()}, " else "Council ${member.councilNumber}, ")
        append("dues paid to December 31, ${member.duesPaidThrough}.")
    }
    Column(
        Modifier.fillMaxWidth()
            .shadow(10.dp, RoundedCornerShape(18.dp))
            .clip(RoundedCornerShape(18.dp))
            .background(if (assembly) Brand.assemblyCard else Brand.councilCard)
            .border(BorderStroke(1.dp, Color.Black.copy(alpha = 0.08f)), RoundedCornerShape(18.dp))
            .padding(20.dp)
            .clearAndSetSemantics { contentDescription = description },
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Knights of Columbus", color = Color.Black, fontWeight = FontWeight.SemiBold)
        Row(verticalAlignment = Alignment.Top) {
            Field(member.cardLabel(kind), member.name, big = true, modifier = Modifier.weight(1f))
            Image(
                painterResource(if (assembly) R.drawable.emblem_assembly else R.drawable.emblem_council),
                contentDescription = null,
                modifier = Modifier.size(64.dp),
            )
        }
        Row {
            Field("MEMBER NO", member.memberNumber, modifier = Modifier.weight(1f))
            Field(
                if (assembly) "ASSEMBLY NO" else "COUNCIL NO",
                if (assembly) member.assemblyNumber.orEmpty() else member.councilNumber,
                end = true,
                modifier = Modifier.weight(1f),
            )
        }
        Row {
            Field("DUES PAID TO", "December 31, ${member.duesPaidThrough}", modifier = Modifier.weight(1f))
            Field("SUPREME KNIGHT", supremeKnight, end = true, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun Field(label: String, value: String, modifier: Modifier = Modifier, big: Boolean = false, end: Boolean = false) {
    Column(modifier, horizontalAlignment = if (end) Alignment.End else Alignment.Start) {
        Text(label, color = Brand.cardLabel, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 11.sp)
        Text(value, color = Color.Black, fontSize = if (big) 24.sp else 17.sp, maxLines = 2, textAlign = if (end) TextAlign.End else TextAlign.Start)
    }
}
