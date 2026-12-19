package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** The council's colors, the same as the iPhone app's. */
object Brand {
    val navy = Color(0xFF0B2A55)
    val gold = Color(0xFFE2B33C)
    val red = Color(0xFFC84234)
    val councilCard = Color(0xFFF4F4F6)
    val assemblyCard = Color(0xFFBEC0D8)
    val cardLabel = Color(0xFFC84234)
    val green = Color(0xFF2E7D32)
}

private val Light = lightColorScheme(
    primary = Brand.navy,
    onPrimary = Color.White,
    secondary = Brand.gold,
    onSecondary = Brand.navy,
    tertiary = Brand.red,
    error = Brand.red,
)

private val Dark = darkColorScheme(
    primary = Color(0xFF9DB7E3),
    onPrimary = Brand.navy,
    secondary = Brand.gold,
    onSecondary = Brand.navy,
    tertiary = Color(0xFFFF8A7A),
    error = Color(0xFFFF8A7A),
)

@Composable
fun CathedralKnightsTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}
