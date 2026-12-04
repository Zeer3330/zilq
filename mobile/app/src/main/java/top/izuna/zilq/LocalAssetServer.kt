// mobile/app/src/main/java/top/izuna/zilq/LocalAssetServer.kt
// 把 APK 里的 assets/www 用本机 HTTP 服务发出去，WebView 以 http://127.0.0.1:<port>/ 打开。
// 为什么不用 file://：ES module 在 file:// 下会被当成跨源、直接拒绝执行，而构建产物是原生 ESM。
// 这个服务只监听 127.0.0.1、只读 assets、只允许 GET/HEAD，不提供目录列表。
package top.izuna.zilq

import android.content.Context
import android.net.Uri
import android.util.Log
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket

class LocalAssetServer(
    private val context: Context,
    private val assetRoot: String = "www",
    /** 每个请求的结果（路径、状态码），用来在页面上排查"某个 chunk 404 了"。 */
    private val onRequest: ((String, Int) -> Unit)? = null,
    /** 设备上宿主（node）的地址：注入 index.html，页面据此装 window.electron 垫片。 */
    private val hostUrl: String? = null,
) {
    companion object {
        private const val TAG = "ZilqAssetServer"
        /** 固定源，页面 localStorage 才不会每次启动换一个。 */
        private const val PREFERRED_PORT = 8750
        private val MIME = mapOf(
            "html" to "text/html; charset=utf-8",
            "js" to "text/javascript; charset=utf-8",
            "mjs" to "text/javascript; charset=utf-8",
            "css" to "text/css; charset=utf-8",
            "json" to "application/json; charset=utf-8",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "webp" to "image/webp",
            "gif" to "image/gif",
            "ico" to "image/x-icon",
            "woff" to "font/woff",
            "woff2" to "font/woff2",
            "ttf" to "font/ttf",
            "otf" to "font/otf",
            "wasm" to "application/wasm",
            "mp3" to "audio/mpeg",
            "m4a" to "audio/mp4",
            "webmanifest" to "application/manifest+json",
            "txt" to "text/plain; charset=utf-8",
        )
    }

    private var server: ServerSocket? = null
    private var worker: Thread? = null

    /** 已经监听上的端口；没启动时是 0。 */
    @Volatile
    var port: Int = 0
        private set

    /** 产物是否真的打进了 APK（Gradle 的 syncWebAssets 没跑或 dist-mobile 不存在时会是空）。 */
    fun hasAssets(): Boolean = (context.assets.list(assetRoot)?.isNotEmpty() == true)

    fun start(): Int {
        if (server != null) return port
        // 端口必须固定：页面在 http://127.0.0.1:<port>/ 这个源上存 localStorage（设置、首启引导、凭据），
        // 随机端口会让每次启动都换源，用户数据看着像"全丢了"。
        // Android 每个应用有自己的网络命名空间，127.0.0.1:8750 不会和别人的进程撞。
        val address = InetAddress.getByName("127.0.0.1")
        val socket = runCatching { ServerSocket(PREFERRED_PORT, 32, address) }
            .getOrElse { ServerSocket(0, 32, address) }

        server = socket
        port = socket.localPort
        worker = Thread({ acceptLoop(socket) }, "zilq-asset-server").apply {
            isDaemon = true
            start()
        }
        Log.i(TAG, "listening on 127.0.0.1:$port root=$assetRoot")
        return port
    }

    fun stop() {
        runCatching { server?.close() }
        server = null
        worker = null
    }

    private fun acceptLoop(socket: ServerSocket) {
        while (!socket.isClosed) {
            val client = try {
                socket.accept()
            } catch (error: IOException) {
                // 关闭服务时 accept 会抛，属于正常退出。
                break
            }
            Thread({ serve(client) }, "zilq-asset-conn").apply {
                isDaemon = true
                start()
            }
        }
    }

    private fun serve(client: Socket) {
        client.use { socket ->
            socket.soTimeout = 10_000
            val input = BufferedInputStream(socket.getInputStream())
            val output = BufferedOutputStream(socket.getOutputStream())
            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(' ')
            if (parts.size < 2) return respond(output, 400, "text/plain; charset=utf-8", "bad request".toByteArray())
            val method = parts[0].uppercase()
            if (method != "GET" && method != "HEAD") {
                return respond(output, 405, "text/plain; charset=utf-8", "method not allowed".toByteArray())
            }
            // 请求头读到空行为止：这里只需要把请求读完，不解析。
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
            }

            // 根路径就是 index.html：不补这一步，MIME 会按空扩展名给成 application/octet-stream，
            // WebView 拿到 text/html 以外的东西就不渲染（表现为整页空白，且连脚本都不执行）。
            val requested = Uri.decode(parts[1].substringBefore('?'))
            val path = if (requested.isEmpty() || requested == "/") "/index.html" else requested
            var bytes = readAsset(path)
            onRequest?.invoke(path, if (bytes != null) 200 else 404)
            if (bytes != null && path.endsWith("index.html") && hostUrl != null) {
                bytes = injectHostUrl(bytes)
            }
            if (bytes != null) {
                respond(output, 200, mimeOf(path), if (method == "HEAD") ByteArray(0) else bytes, bytes.size)
            } else {
                // SPA：没有扩展名的路径一律回 index.html，交给前端路由。
                val index = readAsset("/index.html")
                if (index == null) {
                    respond(output, 404, "text/plain; charset=utf-8", "assets/www 没有构建产物".toByteArray())
                } else if (!path.substringAfterLast('/', "").contains('.')) {
                    respond(output, 200, MIME.getValue("html"), if (method == "HEAD") ByteArray(0) else index, index.size)
                } else {
                    respond(output, 404, "text/plain; charset=utf-8", "not found".toByteArray())
                }
            }
        }
    }

    /** 在 </head> 前塞一句宿主地址：页面读 window.__zilqHost 决定要不要装垫片。 */
    private fun injectHostUrl(bytes: ByteArray): ByteArray {
        val html = String(bytes, Charsets.UTF_8)
        // 用字符串拼接而不是 Kotlin 模板：模板里的 ${'$'} 会被当成字面量，生成出无效的 JS。
        val script = "<script>window.__zilqHost={url:" + org.json.JSONObject.quote(hostUrl) + "};</script>"
        val at = html.indexOf("</head>")
        val patched = if (at >= 0) html.substring(0, at) + script + html.substring(at) else script + html
        return patched.toByteArray(Charsets.UTF_8)
    }

    private fun readAsset(path: String): ByteArray? {
        val relative = path.trimStart('/').ifEmpty { "index.html" }
        // 挡掉 ../ 与绝对路径：只允许读 assets/www 下的文件。
        if (relative.contains("..")) return null
        return runCatching {
            context.assets.open("$assetRoot/$relative").use { it.readBytes() }
        }.getOrNull()
    }

    private fun mimeOf(path: String): String {
        val extension = path.substringAfterLast('.', "").lowercase()
        return MIME[extension] ?: "application/octet-stream"
    }

    private fun readLine(input: BufferedInputStream): String? {
        val buffer = StringBuilder()
        while (true) {
            val byte = input.read()
            if (byte == -1) return if (buffer.isEmpty()) null else buffer.toString()
            if (byte == '\n'.code) return buffer.toString().trimEnd('\r')
            if (buffer.length > 8192) return null
            buffer.append(byte.toChar())
        }
    }

    private fun respond(
        output: BufferedOutputStream,
        status: Int,
        contentType: String,
        body: ByteArray,
        contentLength: Int = body.size,
    ) {
        val head = buildString {
            append("HTTP/1.1 $status ${if (status == 200) "OK" else "Error"}\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: $contentLength\r\n")
            append("Cache-Control: no-store\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(head.toByteArray())
        if (body.isNotEmpty()) output.write(body)
        output.flush()
    }
}
