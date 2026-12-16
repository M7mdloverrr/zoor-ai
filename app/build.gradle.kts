plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

val abiList = (project.findProperty("abis") as String? ?: "arm64-v8a").split(",")
val vCode = (project.findProperty("vcode") as String? ?: "1").toInt()
val vName = project.findProperty("vname") as String? ?: "1.0.$vCode"

android {
    namespace = "com.zor.ai"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.zor.ai"
        minSdk = 28
        // 28 keeps exec() of the bundled proot/Linux binaries allowed (W^X rules start at 29)
        targetSdk = 28
        versionCode = vCode
        versionName = vName
        ndk { abiFilters += abiList }
    }
    signingConfigs {
        create("release") {
            val ks = System.getenv("ZOR_KEYSTORE")
            if (ks != null && file(ks).exists()) {
                storeFile = file(ks)
                storePassword = System.getenv("ZOR_KS_PASS")
                keyAlias = System.getenv("ZOR_KEY_ALIAS") ?: "zor"
                keyPassword = System.getenv("ZOR_KS_PASS")
            } else {
                val dbg = signingConfigs.getByName("debug")
                storeFile = dbg.storeFile; storePassword = dbg.storePassword; keyAlias = dbg.keyAlias; keyPassword = dbg.keyPassword
            }
        }
    }
    buildTypes {
        release { isMinifyEnabled = false; signingConfig = signingConfigs.getByName("release") }
    }
    lint { checkReleaseBuilds = false; abortOnError = false }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    packaging { jniLibs { useLegacyPackaging = true } }
    androidResources { noCompress += listOf("gz", "tgz", "so") }
    buildFeatures { buildConfig = true }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.20.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
