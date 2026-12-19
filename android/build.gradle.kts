plugins {
    alias(libs.plugins.android.application) apply false
    // Declaring the Kotlin plugins here puts one Kotlin version on the build classpath, which
    // the Android plugin's built-in Kotlin support then uses too.
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
