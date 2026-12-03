// mobile/app/src/main/java/top/izuna/zilq/AppActivity.kt
// 正式入口：用本机 HTTP 服务把 assets/www 发出去，WebView 打开 http://127.0.0.1:<port>/。
// 现在是「能跑起来」的壳：渲染层拿不到 window.electron 会走它自己的 Web 降级路径，
// 所以先能看到界面、能验证布局与性能；RPC 垫片接上以后再变成完整版。
package top.izuna.zilq

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class AppActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "ZilqApp"
        private const val LOGIN_REQUEST = 4101
        /** 启动即登录的平台 id：`MainActivity` 用它把网页登录串起来。 */
        const val EXTRA_LOGIN_PROVIDER = "loginProvider"
    }

    private var webView: WebView? = null
    private var server: LocalAssetServer? = null
    /** 页面加载完成后要自动发起的登录（由 MainActivity 带参数进来，方便在手机上验证）。 */
    private var pendingLogin: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 由 MainActivity 带进来的"启动即登录"（手机上验证用；正式入口以后由页面按钮触发）。
        pendingLogin = intent.getStringExtra(EXTRA_LOGIN_PROVIDER)

        val assetServer = LocalAssetServer(this)
        if (!assetServer.hasAssets()) {
            setContentView(hint("assets/www 里没有构建产物。\n先跑 npm run build:mobile，再重新 assembleDebug。"))
            return
        }

        val port = assetServer.start()
        server = assetServer

        // Chrome 的 adb 检查（chrome://inspect）能连上，调界面时比 logcat 好用。
        WebView.setWebContentsDebuggingEnabled(true)

        val view = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                displayZoomControls = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                // 让 WebView 以移动端 UA 访问，渲染层据此走移动布局（platform.ts 以外的地方也读它）。
                userAgentString = "$userAgentString ZilqMobile"
            }
            setBackgroundColor(0xFF111318.toInt())
            webViewClient = WebViewClient()
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        // 页面可以主动调 window.ZilqShell.login('netease') 打开网页登录。
        view.addJavascriptInterface(ShellBridge(), "ZilqShell")
        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(web: WebView, url: String?) {
                val provider = pendingLogin ?: return
                pendingLogin = null
                startLogin(provider)
            }
        }

        val root = FrameLayout(this).apply { addView(view) }
        setContentView(root)
        webView = view
        val url = "http://127.0.0.1:$port/"
        Log.i(TAG, "loading $url")
        view.loadUrl(url)
    }

    /** 页面调用的入口：打开某个平台的网页登录。 */
    inner class ShellBridge {
        @JavascriptInterface
        fun login(provider: String) {
            runOnUiThread { startLogin(provider) }
        }
    }

    private fun startLogin(provider: String) {
        if (WebLoginTarget.of(provider) == null) {
            Log.w(TAG, "这个平台还不支持网页登录：$provider")
            return
        }
        startActivityForResult(
            Intent(this, LoginWebViewActivity::class.java).putExtra(LoginWebViewActivity.EXTRA_PROVIDER, provider),
            LOGIN_REQUEST,
        )
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != LOGIN_REQUEST || resultCode != Activity.RESULT_OK) return
        val provider = data?.getStringExtra(LoginWebViewActivity.EXTRA_PROVIDER) ?: return
        val cookie = data.getStringExtra(LoginWebViewActivity.EXTRA_COOKIE) ?: return
        // 交给页面自己的回传入口：它写进音源页面存储并重读账号。
        val quoted = org.json.JSONObject.quote(cookie)
        val script = "window.__zilqLoginResult && window.__zilqLoginResult(\"$provider\", $quoted)"
        webView?.evaluateJavascript(script) { result ->
            Log.i(TAG, "登录 cookie 已交给页面：$result")
        }
    }

    override fun onBackPressed() {
        val view = webView
        if (view != null && view.canGoBack()) view.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        webView?.let {
            it.loadUrl("about:blank")
            it.destroy()
        }
        webView = null
        server?.stop()
        server = null
        super.onDestroy()
    }

    private fun hint(text: String) = TextView(this).apply {
        this.text = text
        textSize = 14f
        setPadding(64, 160, 64, 64)
    }
}
