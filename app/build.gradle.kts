plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val ckApiBaseUrl: String = providers.gradleProperty("ckApiBaseUrl").get()

/**
 * Firebase settings for council notifications, from the git-ignored app/google-services.json
 * (CI writes it from the GOOGLE_SERVICES_JSON secret). Without the file the app builds and runs
 * with notifications from officers turned off. Read here instead of with the google-services
 * plugin, so a missing file never breaks the build.
 */
@Suppress("UNCHECKED_CAST")
val firebase: Map<String, String> = providers.fileContents(layout.projectDirectory.file("google-services.json")).asText.orNull
    ?.let { text ->
        val root = groovy.json.JsonSlurper().parseText(text) as Map<String, Any?>
        val project = root["project_info"] as Map<String, Any?>
        val client = (root["client"] as List<Map<String, Any?>>).first {
            val info = it["client_info"] as Map<String, Any?>
            (info["android_client_info"] as Map<String, Any?>)["package_name"] == "com.bismancatholic.cathedralknights"
        }
        val apiKey = (client["api_key"] as List<Map<String, Any?>>).first()["current_key"]
        mapOf(
            "google_app_id" to (client["client_info"] as Map<String, Any?>)["mobilesdk_app_id"].toString(),
            "google_api_key" to apiKey.toString(),
            "gcm_defaultSenderId" to project["project_number"].toString(),
            "project_id" to project["project_id"].toString(),
        )
    }
    .orEmpty()

android {
    namespace = "com.bismancatholic.cathedralknights"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }
    // The NDK that strips the libraries' native code and writes its debug symbols into the release bundle for Play.
    // Without one the build finds, the bundle carries no symbols and Play warns. This version is on GitHub's
    // Ubuntu and macOS runners; elsewhere Gradle installs it.
    ndkVersion = "29.0.14206865"

    defaultConfig {
        // Never changes after the first Play Store release.
        applicationId = "com.bismancatholic.cathedralknights"
        // Android 8 and later, so older phones in the council still work.
        minSdk = 26
        targetSdk = 36
        versionCode = providers.gradleProperty("ckVersionCode").get().toInt()
        versionName = providers.gradleProperty("ckVersionName").get()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "API_BASE_URL", "\"$ckApiBaseUrl\"")
        manifestPlaceholders["apiHost"] = ckApiBaseUrl.removePrefix("https://").substringBefore('/')
        // The same string resources the google-services plugin would make; Firebase starts itself from them.
        firebase.forEach { (name, value) -> resValue("string", name, value) }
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
            ndk {
                debugSymbolLevel = "FULL"
            }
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
        resValues = true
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
    // The Officers tab: passkeys in a web view, and its own cookies apart from Resources.
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.glance.appwidget)
    implementation(libs.androidx.glance.material3)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.zxing.core)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    // Firebase brings in an old Fragment; the notification permission request needs 1.3 or later.
    implementation(libs.androidx.fragment)
    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.kotlin.test)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.uiautomator)
}
