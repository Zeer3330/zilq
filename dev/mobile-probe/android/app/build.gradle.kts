// dev/mobile-probe/android/app/build.gradle.kts
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "top.izuna.foliaprobe"
    compileSdk = 34

    defaultConfig {
        applicationId = "top.izuna.foliaprobe"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    // 探针页面直接放在 dev/mobile-probe/web/，和 Android 工程分开：桌面浏览器也能开同一份。
    sourceSets["main"].assets.srcDir("../../web")
    // Node 侧的探针脚本（probe-core.mjs）也带进 assets，接上 libnode 后可以直接跑。
    sourceSets["main"].assets.srcDir("../node")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    // 接 libnode / nodejs-mobile 时把 AAR 放到 app/libs/，再取消下面这行注释：
    // implementation(fileTree(mapOf("dir" to "libs", "include" to listOf("*.aar", "*.jar"))))
}
