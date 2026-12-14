plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val ckApiBaseUrl: String = providers.gradleProperty("ckApiBaseUrl").get()

android {
    namespace = "com.bismancatholic.cathedralknights"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        // Never changes after the first Play Store release.
        applicationId = "com.bismancatholic.cathedralknights"
        // Android 8 and later, so older phones in the council still work.
        minSdk = 26
        targetSdk = 36
        versionCode = providers.gradleProperty("ckVersionCode").get().toInt()
        versionName = providers.gradleProperty("ckVersionName").get()
        buildConfigField("String", "API_BASE_URL", "\"$ckApiBaseUrl\"")
        manifestPlaceholders["apiHost"] = ckApiBaseUrl.removePrefix("https://").substringBefore('/')
    }

    signingConfigs {
        // CI passes the upload key through environment variables; local builds stay unsigned or debug-signed.
        val keystore = System.getenv("CK_UPLOAD_KEYSTORE")
        if (keystore != null) {
            create("upload") {
                storeFile = file(keystore)
                storePassword = System.getenv("CK_UPLOAD_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CK_UPLOAD_KEY_ALIAS")
                keyPassword = System.getenv("CK_UPLOAD_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("upload")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(project(":core"))

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.glance.appwidget)
    implementation(libs.androidx.glance.material3)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.zxing.core)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.kotlin.test)
}
