// mobile/app/build.gradle.kts
// 手机端的壳：WebView 加载构建产物，前台服务、洛雪沙箱、本机静态服务都在这里。
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "top.izuna.zilq"
    compileSdk = 34

    defaultConfig {
        applicationId = "top.izuna.zilq"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.9.1"
    }

    // 探针页面与 node 侧脚本留在 dev/mobile-probe/：桌面浏览器与 Electron 用的是同一份，不复制。
    sourceSets["main"].assets.srcDir("../../dev/mobile-probe/web")
    sourceSets["main"].assets.srcDir("../../dev/mobile-probe/node")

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

// 渲染层产物（npm run build:mobile → dist-mobile/）在打包前同步进 assets/www。
// 产物不进仓库（.gitignore 里有 assets/www）；没有产物时构建照常完成，App 打开会显示一句提示。
val syncWebAssets by tasks.registering(Sync::class) {
    from(rootProject.projectDir.resolve("../dist-mobile"))
    into(layout.projectDirectory.dir("src/main/assets/www"))
}

tasks.named("preBuild") { dependsOn(syncWebAssets) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    // 接 libnode / nodejs-mobile 时把 AAR 放到 app/libs/，再取消下面这行注释：
    // implementation(fileTree(mapOf("dir" to "libs", "include" to listOf("*.aar", "*.jar"))))
}
