plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.thinkbuddy.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.thinkbuddy.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isDebuggable = false
            val releaseApiUrl = providers.environmentVariable("THINKBUDDY_API_URL").orNull ?: ""
            val isReleaseBuild = gradle.startParameter.taskNames.any {
                it.contains("Release", ignoreCase = true)
            }
            if (isReleaseBuild) {
                if (releaseApiUrl.isBlank() || !releaseApiUrl.startsWith("https://") || releaseApiUrl.contains("placeholder") || releaseApiUrl.contains("example.com")) {
                    throw GradleException("Release builds strictly require an explicit HTTPS THINKBUDDY_API_URL environment variable (got: '$releaseApiUrl')")
                }
            }
            val configuredReleaseUrl = if (releaseApiUrl.isNotBlank()) releaseApiUrl else "https://api.thinkbuddy.internal/"
            buildConfigField("String", "API_BASE_URL", "\"$configuredReleaseUrl\"")
            buildConfigField("Boolean", "ENABLE_FAKE_AUTH", "false")
            buildConfigField("Boolean", "LOG_HTTP_BODIES", "false")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
            buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:8000/\"")
            buildConfigField("Boolean", "ENABLE_FAKE_AUTH", "true")
            buildConfigField("Boolean", "LOG_HTTP_BODIES", "true")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    lint {
        abortOnError = false
        checkDependencies = true
        textReport = true
        htmlReport = true
        disable += listOf("ObsoleteSdkInt")
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    
    // Jetpack Compose & Material 3 with WindowSizeClass
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material3.windowsize)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)

    // Coroutines
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)

    // Networking (Retrofit & OkHttp)
    implementation(libs.retrofit)
    implementation(libs.retrofit.converter.gson)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.okhttp.sse)

    // Keystore-backed storage & Play Integrity
    implementation(libs.play.services.integrity)

    // Vetted QR Code Generation (ISO/IEC 18004 Standard)
    implementation(libs.zxing.core)

    // Testing
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.ui.test.junit4)
    debugImplementation(libs.androidx.ui.tooling)
    debugImplementation(libs.androidx.ui.test.manifest)
}

tasks.configureEach {
    if (name.contains("Release", ignoreCase = true) && (name.startsWith("assemble") || name.startsWith("bundle"))) {
        doFirst {
            val url = providers.environmentVariable("THINKBUDDY_API_URL").orNull ?: ""
            if (url.isBlank() || url.contains("placeholder", ignoreCase = true) || url.contains("example.com", ignoreCase = true)) {
                throw GradleException("Release builds require a valid, non-placeholder API base URL via THINKBUDDY_API_URL environment variable.")
            }
        }
    }
}
