// mobile/app/build.gradle.kts
// 手机端的壳：WebView 加载构建产物，前台服务、洛雪沙箱、本机静态服务都在这里。
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "top.izuna.zilq"
    compileSdk = 34
    // 跟 npm 上 nodejs-mobile-react-native 18.20.4 那份 libnode 对齐：用它那一代的 libc++_shared。
    ndkVersion = "26.1.10909125"

    defaultConfig {
        applicationId = "top.izuna.zilq"
        ndk {
            // nodejs-mobile 的预编包有 arm64-v8a / x86_64（还有 32 位两个，用不上）：
            // 真机走 arm64，模拟器走 x86_64。
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
        externalNativeBuild {
            cmake {
                // libnode.so 依赖 libc++_shared.so：用 c++_shared 让 Gradle 把它一起打进 APK。
                arguments.add("-DANDROID_STL=c++_shared")
            }
        }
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

    // libnode.so 有 42MB：不压缩直接映射进内存时加载会出问题（别人踩过的坑），
    // 改成安装时解压到磁盘（老的 extractNativeLibs 行为）。
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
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

// 设备上的 node 跑的是仓库里的宿主脚本与音源产物：打包前拷一份进 assets/node，
// 目录结构与仓库一致（host.mjs 用 --repo 指到这里，相对路径能对上）。
val syncNodeAssets by tasks.registering(Sync::class) {
    val repoRoot = rootProject.projectDir.parentFile
    into(layout.projectDirectory.dir("src/main/assets/node"))
    from(repoRoot.resolve("mobile/node")) { into("mobile/node") }
    from(repoRoot.resolve("shared/hostApi.json")) { into("shared") }
    from(repoRoot.resolve("electron")) {
        include("karaokeTakes.cjs", "modSystem/builtinSources.cjs")
        into("electron")
    }
    from(repoRoot.resolve("dist-mods")) { into("dist-mods") }
    // 版本戳：内容变了才重新解包
    doLast {
        // 文件名不能以点开头：aapt 不打包 assets 里的隐藏文件，运行时就读不到版本戳了。
        val stamp = layout.projectDirectory.file("src/main/assets/node/stamp.txt").asFile
        stamp.parentFile.mkdirs()
        stamp.writeText(System.currentTimeMillis().toString())
    }
}

tasks.named("preBuild") { dependsOn(syncNodeAssets) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    // 接 libnode / nodejs-mobile 时把 AAR 放到 app/libs/，再取消下面这行注释：
    // implementation(fileTree(mapOf("dir" to "libs", "include" to listOf("*.aar", "*.jar"))))
}
