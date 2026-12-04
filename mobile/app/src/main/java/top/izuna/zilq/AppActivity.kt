// mobile/app/src/main/java/top/izuna/zilq/AppActivity.kt
// 正式入口：用本机 HTTP 服务把 assets/www 发出去，WebView 打开 http://127.0.0.1:<port>/。
// 页面起不来时不留黑屏：控制台与加载错误都记进 logcat 和 filesDir/webview.log，屏幕上给出可读的失败原因。
package top.izuna.zilq

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.io.File

class AppActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "ZilqApp"
        private const val LOGIN_REQUEST = 4101
        private const val PHONE_LOGIN_REQUEST = 4102
        /** 启动即登录的平台 id：`MainActivity` 用它把网页登录串起来。 */
        const val EXTRA_LOGIN_PROVIDER = "loginProvider"
        /** 启动即打开手机号表单的平台 id。 */
        const val EXTRA_PHONE_LOGIN = "phoneLoginProvider"
        private const val KEEP_LINES = 60
        private const val LOG_LIMIT_BYTES = 128 * 1024
        // 手机上 node 起来 + 垫片接上要十几秒，太早判"没画出来"会误报（还会把页面整个换掉）。
        private const val HEALTH_DELAY_MS = 30000L
    }

    private var webView: WebView? = null
    private var server: LocalAssetServer? = null
    private var pendingLogin: String? = null
    private var pendingPhoneLogin: String? = null
    private var pageUrl: String = ""
    private val lines = ArrayDeque<String>()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingLogin = intent.getStringExtra(EXTRA_LOGIN_PROVIDER)
        pendingPhoneLogin = intent.getStringExtra(EXTRA_PHONE_LOGIN)

        // node 跑在 :node 进程里（libnode 和 WebView 的符号会互相串，同进程必崩）。
        // 页面加载时垫片会等宿主最多 20 秒，所以这里不用等它。
        NodeService.ensure(this)
        record("[app] 已请求 node 进程，宿主 ${NodeRuntime.hostUrl}")
        val assetServer = LocalAssetServer(
            context = this,
            onRequest = { path, status ->
                // 只记失败：正常请求一条一个会把日志淹掉。
                if (status != 200) record("[serve] $status $path")
            },
            hostUrl = NodeRuntime.hostUrl,
        )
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
                databaseEnabled = true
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
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        view.addJavascriptInterface(ShellBridge(), "ZilqShell")
        // 手机号表单在另一个 Activity 里，借这一处对页面求值。
        PhoneLoginBridgeHolder.attach { script, callback -> view.evaluateJavascript(script) { callback?.invoke(it) } }
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                record("[console:${message.messageLevel()}] ${message.message()} @${message.sourceId()}:${message.lineNumber()}")
                return true
            }
        }
        view.webViewClient = object : WebViewClient() {
            override fun onPageStarted(web: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                record("[page] 开始加载 $url")
            }

            override fun onPageFinished(web: WebView, url: String?) {
                record("[page] 加载完成 $url")
                val provider = pendingLogin
                if (provider != null) {
                    pendingLogin = null
                    startLogin(provider)
                }
                val phoneProvider = pendingPhoneLogin
                if (phoneProvider != null) {
                    pendingPhoneLogin = null
                    web.postDelayed({
                        startActivityForResult(Intent(this@AppActivity, PhoneLoginActivity::class.java), PHONE_LOGIN_REQUEST)
                    }, 1200)
                }
                web.postDelayed({ checkRendered(web) }, HEALTH_DELAY_MS)
            }

            override fun onReceivedError(web: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                record("[page] 加载失败 ${error.errorCode} ${error.description} ${request.url}")
                showFailure("页面加载失败", "${error.errorCode} ${error.description}\n${request.url}")
            }

            override fun onReceivedHttpError(web: WebView, request: WebResourceRequest, response: android.webkit.WebResourceResponse) {
                if (!request.isForMainFrame) return
                showFailure("页面 HTTP ${response.statusCode}", request.url.toString())
            }

            override fun onRenderProcessGone(web: WebView, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                record("[page] 渲染进程退出 crashed=${detail?.didCrash()}")
                showFailure("渲染进程退出", "didCrash=${detail?.didCrash()}，通常是内存不足")
                return true
            }
        }

        val root = FrameLayout(this).apply { addView(view) }
        setContentView(root)
        webView = view
        pageUrl = "http://127.0.0.1:$port/"
        record("[app] 加载 $pageUrl（assets/www，端口 $port）")
        view.loadUrl(pageUrl)
    }

    /** 页面调用的入口：打开某个平台的网页登录。 */
    inner class ShellBridge {
        @JavascriptInterface
        fun login(provider: String) {
            runOnUiThread { startLogin(provider) }
        }

        /** 手机号登录（原生表单）：目前只有网易云有这条 API。 */
        @JavascriptInterface
        fun phoneLogin(provider: String) {
            if (provider != "netease") {
                record("[login] $provider 还不支持手机号登录")
                return
            }
            runOnUiThread {
                startActivityForResult(Intent(this@AppActivity, PhoneLoginActivity::class.java), PHONE_LOGIN_REQUEST)
            }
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
        if (requestCode == PHONE_LOGIN_REQUEST) {
            if (resultCode == Activity.RESULT_OK) record("[login] 手机号登录成功")
            return
        }
        if (requestCode != LOGIN_REQUEST || resultCode != Activity.RESULT_OK) return
        val provider = data?.getStringExtra(LoginWebViewActivity.EXTRA_PROVIDER) ?: return
        val cookie = data.getStringExtra(LoginWebViewActivity.EXTRA_COOKIE) ?: return
        record("[login] $provider 登录成功，cookie 长度 ${cookie.length}")
        // 交给页面自己的回传入口：它写进音源页面存储并重读账号。
        val quoted = org.json.JSONObject.quote(cookie)
        webView?.evaluateJavascript("window.__zilqLoginResult && window.__zilqLoginResult(\"$provider\", $quoted)") { result ->
            record("[login] 页面回传结果：$result")
        }
    }

    /**
     * 加载完等一会看页面有没有真的画出来：React 没挂上时 WebView 只显示背景色，
     * 也就是用户说的"黑屏"。这里把原因摊到屏幕上，不用连电脑也能看到。
     */
    private fun checkRendered(web: WebView, attempt: Int = 0) {
        web.evaluateJavascript(
            """(() => {
                const root = document.getElementById('root');
                return JSON.stringify({
                    children: root ? root.children.length : -1,
                    bodyText: (document.body ? document.body.innerText : '').slice(0, 60),
                    hasBridge: typeof window.electron,
                });
            })()""",
        ) { raw ->
            record("[page] 渲染检查 $raw")
            val children = Regex("\"children\":(-?\\d+)").find(raw ?: "")?.groupValues?.get(1)?.toIntOrNull() ?: -1
            // 只记日志，不换界面：首屏在模拟器/慢设备上可能要等垫片，判早了会把好好的页面换掉。
            if (children <= 0 && attempt < 2) {
                web.postDelayed({ checkRendered(web, attempt + 1) }, 10000)
            }
        }
    }

    /** 出错时的整屏说明：错误 + 最近的控制台行 + 重试按钮。 */
    private fun showFailure(title: String, detail: String) {
        if (isFinishing) return
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#111318"))
            setPadding(48, 120, 48, 48)
        }
        panel.addView(TextView(this).apply {
            text = title
            textSize = 18f
            setTextColor(Color.parseColor("#f87171"))
            setPadding(0, 0, 0, 24)
        })
        val scroll = ScrollView(this)
        scroll.addView(TextView(this).apply {
            text = detail
            textSize = 11f
            setTextColor(Color.parseColor("#d4d4d8"))
        })
        panel.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        panel.addView(Button(this).apply {
            text = "重新加载"
            setOnClickListener { recreate() }
        })
        panel.addView(Button(this).apply {
            text = "把日志写到文件（${logFile().absolutePath}）"
            setOnClickListener { record("[app] 手动写入日志"); }
        })
        setContentView(panel)
    }

    /** 控制台与加载错误：logcat + filesDir/webview.log，两边都能查。 */
    private fun record(line: String) {
        Log.i(TAG, line)
        lines.addLast(line)
        while (lines.size > KEEP_LINES) lines.removeFirst()
        runCatching {
            val file = logFile()
            if (file.length() > LOG_LIMIT_BYTES) file.delete()
            file.appendText("${System.currentTimeMillis()} $line\n")
        }
    }

    private fun logFile(): File = File(filesDir, "webview.log")

    override fun onBackPressed() {
        val view = webView
        if (view != null && view.canGoBack()) view.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        webView?.let {
            it.loadUrl("about:blank")
            it.destroy()
        }
        PhoneLoginBridgeHolder.detach()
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
