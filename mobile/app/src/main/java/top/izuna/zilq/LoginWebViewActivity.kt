// mobile/app/src/main/java/top/izuna/zilq/LoginWebViewActivity.kt
// 网页登录：壳里开一个 WebView 打开平台的登录页，登录完成后把 cookie 交回。
// 为什么不用"调起 App 再回跳"：那需要对方开放平台把我们的包名与签名加进白名单，
// 个人项目拿不到；网页登录是同一件事的可落地方案，用户不用第二台手机扫码。
package top.izuna.zilq

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isVisible
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/**
 * 一个平台的网页登录配置。
 * @param startUrl 登录页（手机 UA 打开时是手机号/验证码那一版）
 * @param cookieOrigin 读 cookie 的站点，必须是登录后 cookie 真正落在的域
 * @param marker 这个平台"登录成功"的标志 cookie 名：读到了才能判定成功
 */
data class WebLoginTarget(val providerId: String, val startUrl: String, val cookieOrigin: String, val marker: String) {
    companion object {
        /** 目前只有网易云的 cookie 存在渲染层，另外两家要 provider 自己写会话，见 docs/mobile-dev-plan.md。 */
        fun of(providerId: String): WebLoginTarget? = when (providerId) {
            "netease" -> WebLoginTarget(
                providerId = "netease",
                startUrl = "https://music.163.com/login?targetUrl=%2Fdiscover",
                cookieOrigin = "https://music.163.com",
                marker = "MUSIC_U=",
            )
            else -> null
        }
    }
}

class LoginWebViewActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "ZilqLogin"
        const val EXTRA_PROVIDER = "provider"
        const val EXTRA_COOKIE = "cookie"
        private const val POLL_MS = 1500L
    }

    private lateinit var webView: WebView
    private var target: WebLoginTarget? = null
    private var done = false
    private val poller = object : Runnable {
        override fun run() {
            if (done) return
            checkCookies()
            if (!done) webView.postDelayed(this, POLL_MS)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        target = WebLoginTarget.of(intent.getStringExtra(EXTRA_PROVIDER).orEmpty())
        if (target == null) {
            Log.w(TAG, "不支持的平台：${intent.getStringExtra(EXTRA_PROVIDER)}")
            finish()
            return
        }

        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)

        webView = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                // 用手机 UA：打开的是手机号 + 验证码那一版登录页，而不是桌面扫码页。
                userAgentString = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
            }
            cookies.setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) {
                    isVisible = true
                    checkCookies()
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = false
            }
        }

        val status = TextView(this).apply {
            text = "登录完成后会自动返回"
            textSize = 12f
            setPadding(32, 32, 32, 16)
        }
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        root.addView(progress, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 8))
        root.addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(status)
        setContentView(FrameLayout(this).apply { addView(root) })

        webView.loadUrl(target!!.startUrl)
        webView.postDelayed(poller, POLL_MS)
    }

    /** 读到标志 cookie 就算登录成功：把整段 cookie 交回调用方。 */
    private fun checkCookies() {
        val target = target ?: return
        val cookie = CookieManager.getInstance().getCookie(target.cookieOrigin).orEmpty()
        if (!cookie.contains(target.marker)) return
        done = true
        Log.i(TAG, "${target.providerId} 登录成功，cookie 长度 ${cookie.length}")
        setResult(RESULT_OK, Intent().putExtra(EXTRA_PROVIDER, target.providerId).putExtra(EXTRA_COOKIE, cookie))
        finish()
    }

    override fun onDestroy() {
        webView.removeCallbacks(poller)
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }
}
