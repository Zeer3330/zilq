// mobile/app/src/main/java/top/izuna/zilq/MainActivity.kt
// 开发者入口：进正式应用（AppActivity），或者单独跑两个需要在真机上验的实验
// （后台播放、洛雪沙箱）+ 前台服务的起停。实验一（Node 能力）不在这个壳里跑，跑法见 dev/mobile-probe/README.md。
package top.izuna.zilq

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 72, 48, 48)
        }

        root.addView(TextView(this).apply {
            text = "Zilq 移动端"
            textSize = 22f
        })
        root.addView(TextView(this).apply {
            text = "「打开应用」是正式入口（WebView + 本机静态服务）；下面几个是待真机验证的实验。"
            textSize = 13f
            setPadding(0, 16, 0, 32)
        })

        root.addButton("打开应用（dist-mobile）") {
            startActivity(Intent(this, AppActivity::class.java))
        }
        root.addButton("打开应用并使用手机号登录（网易云）") {
            startActivity(Intent(this, AppActivity::class.java).putExtra(AppActivity.EXTRA_PHONE_LOGIN, "netease"))
        }
        root.addButton("打开应用并登录网易云（网页登录）") {
            startActivity(Intent(this, AppActivity::class.java).putExtra(AppActivity.EXTRA_LOGIN_PROVIDER, "netease"))
        }
        root.addButton("① 后台播放探针") {
            startActivity(ProbeWebViewActivity.intent(this, "audio-probe.html", intercept = false))
        }
        root.addButton("② 洛雪沙箱（原生拦截）") {
            startActivity(ProbeWebViewActivity.intent(this, "sandbox-probe.html?intercept=1", intercept = true))
        }
        root.addButton("② 洛雪沙箱（本地字节）") {
            startActivity(ProbeWebViewActivity.intent(this, "sandbox-probe.html", intercept = false))
        }
        root.addButton("启动前台服务（媒体播放类型）") {
            ContextCompat.startForegroundService(this, Intent(this, PlaybackService::class.java))
        }
        root.addButton("停止前台服务") {
            stopService(Intent(this, PlaybackService::class.java))
        }
        root.addView(TextView(this).apply {
            text = "步骤见 dev/mobile-probe/README.md。读取报告：\nadb logcat -s FoliaProbe"
            textSize = 12f
            setPadding(0, 32, 0, 0)
            gravity = Gravity.START
        })

        setContentView(ScrollView(this).apply { addView(root) })

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    private fun LinearLayout.addButton(label: String, action: () -> Unit) {
        addView(Button(this@MainActivity).apply {
            text = label
            textSize = 15f
            setOnClickListener { action() }
        })
    }
}
