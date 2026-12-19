package com.bismancatholic.cathedralknights.ui

import android.view.LayoutInflater
import android.view.View
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.bismancatholic.cathedralknights.R

/**
 * Google's own "Add to Google Wallet" button: the layout and artwork from the Google Wallet brand
 * guidelines (res/layout/add_to_googlewallet_button.xml and the drawables it uses), used unchanged,
 * with the 8 dp of clear space the guidelines ask for.
 */
@Composable
fun AddToGoogleWalletButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    AndroidView(
        factory = { context -> LayoutInflater.from(context).inflate(R.layout.add_to_googlewallet_button, null) },
        update = { view: View ->
            view.isEnabled = enabled
            view.setOnClickListener { onClick() }
        },
        modifier = modifier.fillMaxWidth().padding(8.dp),
    )
}
