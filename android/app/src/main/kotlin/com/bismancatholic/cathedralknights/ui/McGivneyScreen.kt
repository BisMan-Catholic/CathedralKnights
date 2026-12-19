package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.SelfImprovement
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.R

/**
 * McGivney tab: Blessed Michael McGivney, founder of the Knights of Columbus. Facts are from the Order's own pages
 * (kofc.org "Our Founder" and the Father McGivney Guild's "Life of Father McGivney"); the prayers are linked.
 */
@Composable
fun McGivneyScreen() {
    val context = LocalContext.current
    val facts = listOf(
        "Born" to "August 12, 1852, Waterbury, Connecticut",
        "Ordained" to "December 22, 1877, Baltimore",
        "Founded the Knights" to "1882, St. Mary's Church, New Haven",
        "Died" to "August 14, 1890, Thomaston, Connecticut",
        "Beatified" to "October 31, 2020, Cathedral of St. Joseph, Hartford",
        "Feast day" to "August 13",
    )
    val links = listOf(
        Triple("Prayers and devotions", Icons.Filled.SelfImprovement, "https://www.kofc.org/resources/faith-formation/faith-resources/father-mcgivney/toolkit/"),
        Triple("Report an answered prayer", Icons.Filled.Mail, "https://www.fathermcgivney.org/sainthood-cause/answered-prayers/"),
        Triple("Join the Father McGivney Guild", Icons.Filled.Groups, "https://www.fathermcgivney.org/join-the-guild/"),
        Triple("Read about his life", Icons.Filled.MenuBook, "https://www.fathermcgivney.org/his-life/"),
    )

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        CouncilBanner("Blessed Michael McGivney", "Founder of the Knights of Columbus")
        Image(
            painterResource(R.drawable.mcgivney_guild),
            contentDescription = "Father Michael J. McGivney Guild emblem with his portrait",
            modifier = Modifier.widthIn(max = 260.dp).align(Alignment.CenterHorizontally),
        )
        Text(
            "In 1882, Father Michael J. McGivney gathered the men of St. Mary's Parish in New Haven, Connecticut, to found the Knights of Columbus, so Catholic men could stand by one another in faith and care for the families of brothers who died. He later served as pastor of St. Thomas Parish in Thomaston.",
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            "He was beatified in 2020. One more miracle approved by the Church is needed for him to be declared a saint.",
            style = MaterialTheme.typography.bodyMedium,
        )
        Section("His life") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                facts.forEach { (label, value) ->
                    Column {
                        Text(label.uppercase(), color = Brand.red, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                        Text(value, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
        Section("Pray for his canonization") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Note("Ask for Blessed Michael's intercession, and let the Father McGivney Guild know when a prayer is answered.")
                links.forEach { (title, icon, url) -> LinkTile(title, icon, Modifier.fillMaxWidth()) { context.openInApp(url) } }
            }
        }
    }
}
