// dev/mobile-probe/android/app/src/main/java/top/izuna/foliaprobe/ProbeWebViewActivity.kt
// 一个 WebView 装两个探针页面。沙箱模式打开一个 WebViewClient，把 https://lx-probe.local/* 在本地应答
// （等价于桌面 sources/lxmusic/main/sandboxHost.ts 的 intercept：只补这一个出口，别的一律不接）。
package top.izuna.zilq

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.GZIPOutputStream

class ProbeWebViewActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "FoliaProbe"
        private const val EXTRA_ASSET = "asset"
        private const val EXTRA_INTERCEPT = "intercept"
        private const val SANDBOX_HOST = "lx-probe.local"

        fun intent(context: Context, asset: String, intercept: Boolean): Intent =
            Intent(context, ProbeWebViewActivity::class.java)
                .putExtra(EXTRA_ASSET, asset)
                .putExtra(EXTRA_INTERCEPT, intercept)
    }

    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                // 探针要能自动出声，不然 start() 被浏览器策略挡掉，测的就不是后台播放了。
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                allowFileAccess = false
                allowContentAccess = false
            }
            if (savedInstanceState != null) restoreState(savedInstanceState)
        }

        val intercept = intent.getBooleanExtra(EXTRA_INTERCEPT, false)
        if (intercept) {
            webView.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val url = request.url
                    if (url.host != SANDBOX_HOST) return null
                    Log.i(TAG, "intercept ${url.path}")
                    // 应答体按桌面洛雪脚本的形状：gzip 过的 JSON，让探针页必须走 DecompressionStream 才能解。
                    val payload = """{"url":"https://example.invalid/from-intercept.mp3","source":"native-intercept"}"""
                    val gz = ByteArrayOutputStream().also { out ->
                        GZIPOutputStream(out).use { it.write(payload.toByteArray()) }
                    }.toByteArray()
                    return WebResourceResponse(
                        "application/json",
                        "utf-8",
                        200,
                        "OK",
                        // 探针页是从 file:// 打开的（源是 null），跨源 fetch 要 CORS 头，否则报 "Failed to fetch"。
                        mapOf(
                            "Content-Encoding" to "identity",
                            "X-Probe" to "intercepted",
                            "Access-Control-Allow-Origin" to "*",
                            "Access-Control-Allow-Headers" to "*",
                            "Access-Control-Allow-Methods" to "GET, POST, OPTIONS",
                        ),
                        ByteArrayInputStream(gz),
                    )
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("file:///android_asset/${intent.getStringExtra(EXTRA_ASSET) ?: "audio-probe.html"}")
    }

    override fun onResume() {
        super.onResume()
        // 每 5 秒把页面里的 __probeReport() 打进 logcat，省得手抄；两个页面都暴露了这个函数。
        webView.evaluateJavascript(
            "(function(){ setInterval(function(){ try { if (window.__probeReport) " +
                "console.log('REPORT ' + JSON.stringify(window.__probeReport())); } catch (e) {} }, 5000); })()",
            null,
        )
        webView.evaluateJavascript("(window.__probeReport ? JSON.stringify(window.__probeReport()) : 'pending')") { value ->
            Log.i(TAG, "report@resume $value")
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }
}
