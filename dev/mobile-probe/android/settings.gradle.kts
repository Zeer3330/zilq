// dev/mobile-probe/android/settings.gradle.kts
// 探针工程：三个实验里需要"真设备"的两个（后台播放、洛雪沙箱）都在这个壳里跑。
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "folia-mobile-probe"
include(":app")
