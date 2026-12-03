// mobile/app/src/main/java/top/izuna/zilq/PhoneLoginActivity.kt
// 手机号登录的原生表单：手机号 + 验证码，走页面的 window.__zilqPhoneLogin（它再打本机 API 写 cookie）。
// 为什么在壳里做：登录窗口的扫码是桌面共用的界面，手机号这种移动端专有的入口放在壳里，不碰共享 UI。
// 前提：手机上要有本机 API（node 宿主）。宿主没起来时这里会明确报"后端还没起来"。
package top.izuna.zilq

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.util.Log
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

/** 让 `PhoneLoginActivity` 够得着主界面 WebView 的求值入口（同进程、单窗口，用一处静态持有最省事）。 */
object PhoneLoginBridgeHolder {
    fun attach(run: (String, ((String) -> Unit)?) -> Unit) {
        PhoneLoginActivity.evaluate = run
    }

    fun detach() {
        PhoneLoginActivity.evaluate = null
    }
}

class PhoneLoginActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "ZilqPhoneLogin"

        /**
         * 页面求值的入口，由 `AppActivity` 装上：`evaluate(js) { 结果 }`。
         * 登录表单在另一个 Activity 里，拿不到那个 WebView，只能借这一处。
         */
        var evaluate: ((String, ((String) -> Unit)?) -> Unit)? = null
    }

    private lateinit var phone: EditText
    private lateinit var code: EditText
    private lateinit var status: TextView

    @SuppressLint("SetTextI18n")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(64, 160, 64, 64)
        }
        root.addView(TextView(this).apply {
            text = "网易云 · 手机号登录"
            textSize = 20f
        })
        root.addView(TextView(this).apply {
            text = "登录状态会写进音源存储，和扫码、网页登录是同一处。"
            textSize = 12f
            setPadding(0, 12, 0, 32)
        })

        phone = EditText(this).apply {
            hint = "手机号"
            inputType = InputType.TYPE_CLASS_PHONE
            setSingleLine()
        }
        code = EditText(this).apply {
            hint = "验证码"
            inputType = InputType.TYPE_CLASS_NUMBER
            setSingleLine()
        }
        root.addView(phone)
        root.addView(code)

        root.addView(Button(this).apply {
            text = "发送验证码"
            setOnClickListener { sendCode() }
        })
        root.addView(Button(this).apply {
            text = "登录"
            setOnClickListener { submit() }
        })

        status = TextView(this).apply {
            textSize = 13f
            setPadding(0, 24, 0, 0)
        }
        root.addView(status, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        setContentView(root)
    }

    private fun call(script: String) {
        val evaluate = evaluate
        if (evaluate == null) {
            status.text = "页面还没准备好（先打开应用）"
            return
        }
        evaluate(script) { raw ->
            runOnUiThread { onResult(raw) }
        }
    }

    /** 页面回的是 `{ ok, error?, nickname? }` 的 JSON 字符串。 */
    private fun onResult(raw: String?) {
        val text = raw?.trim() ?: ""
        if (text.isEmpty() || text == "null") {
            status.text = "没有结果（页面未响应）"
            return
        }
        runCatching {
            // evaluateJavascript 会把字符串再套一层引号，先解成 JSON 字符串。
            val decoded = if (text.startsWith("\"")) JSONObject("{\"v\":$text}").getString("v") else text
            val body = JSONObject(decoded)
            val ok = body.optBoolean("ok", false)
            if (ok) {
                val nickname = body.optString("nickname", "")
                status.text = if (nickname.isNotEmpty()) "登录成功：$nickname" else "登录成功"
                Log.i(TAG, "登录成功")
                if (succeeded) {
                    setResult(RESULT_OK)
                    finish()
                }
            } else {
                status.text = "失败：${body.optString("error", "未知原因")}"
            }
        }.onFailure { error ->
            status.text = "解析结果失败：$text".take(200)
            Log.w(TAG, "解析结果失败 ${error.message}")
        }
    }

    /** 只有"登录"这一路成功才关窗口；发验证码成功留在页面上。 */
    private var succeeded = false

    private fun sendCode() {
        val digits = phone.text.toString().trim()
        succeeded = false
        call("window.__zilqPhoneLogin && window.__zilqPhoneLogin.sendCode(${JSONObject.quote(digits)})")
        status.text = "正在发送…"
    }

    private fun submit() {
        val digits = phone.text.toString().trim()
        val captcha = code.text.toString().trim()
        succeeded = true
        status.text = "正在登录…"
        call("window.__zilqPhoneLogin && window.__zilqPhoneLogin.login(${JSONObject.quote(digits)}, ${JSONObject.quote(captcha)})")
    }
}
