// mobile/app/src/main/java/top/izuna/zilq/NodeRuntime.kt
// 设备上的 node：nodejs-mobile 预编的 libnode.so + 一层薄 JNI，把仓库里的宿主脚本跑起来。
// 第一次启动会把 APK 里 assets/node/** 拷进私有目录（node 需要真实文件路径），之后直接复用。
package top.izuna.zilq

import android.content.Context
import android.util.Log
import java.io.File

object NodeRuntime {

    private const val TAG = "ZilqNode"
    private const val ASSET_ROOT = "node"
    private const val HOST_PORT = 8790
    /** 资源版本戳。名字不能以点开头：aapt 不会把 assets 里的隐藏文件打进 APK。 */
    private const val STAMP = "stamp.txt"

    private var thread: Thread? = null

    /** node 起来了没有（进程活着且脚本没退出）。 */
    @Volatile
    var running: Boolean = false
        private set

    /** 宿主的地址：页面通过 window.__zilqHost 拿到它。 */
    val hostUrl: String = "http://127.0.0.1:$HOST_PORT"

    /** 起 node 跑 mobile/node/host.mjs；已经起过就返回 true。 */
    fun start(context: Context): Boolean {
        if (running) return true
        val root = prepare(context) ?: return false
        return try {
            // 先加载 libnode 再加载我们的 JNI 壳：后者的符号依赖它。
            System.loadLibrary("node")
            System.loadLibrary("zilqnode")
            val script = File(root, "mobile/node/host.mjs")
            if (!script.exists()) {
                Log.w(TAG, "找不到宿主脚本：${script.absolutePath}")
                return false
            }
            running = true
            thread = Thread({
                Log.i(TAG, "node 启动：${script.absolutePath}")
                val logFile = File(root, "node.log")
                val code = nativeStart(script.absolutePath, root.absolutePath, logFile.absolutePath)
                running = false
                Log.i(TAG, "node 退出，code=$code")
            }, "zilq-node").apply {
                isDaemon = true
                start()
            }
            true
        } catch (error: Throwable) {
            running = false
            Log.e(TAG, "node 起不来", error)
            false
        }
    }

    /** 把 assets/node 拷到 filesDir/node（内容有变化时重拷，用时间戳文件判断版本）。 */
    private fun prepare(context: Context): File? {
        val target = File(context.filesDir, "node")
        val stamp = File(target, STAMP)
        val version = runCatching {
            context.assets.open("$ASSET_ROOT/$STAMP").bufferedReader().use { it.readText().trim() }
        }.getOrNull() ?: return null.also { Log.w(TAG, "assets/node 没有打包进来") }

        if (stamp.exists() && stamp.readText().trim() == version) return target

        Log.i(TAG, "解包 assets/node → ${target.absolutePath}")
        target.deleteRecursively()
        target.mkdirs()
        copyAssetDir(context, ASSET_ROOT, target)
        File(target, STAMP).writeText(version)
        return target
    }

    private fun copyAssetDir(context: Context, assetPath: String, targetDir: File) {
        val children = context.assets.list(assetPath) ?: return
        if (children.isEmpty()) {
            // 是文件
            targetDir.parentFile?.mkdirs()
            context.assets.open(assetPath).use { input ->
                targetDir.outputStream().use { output -> input.copyTo(output) }
            }
            return
        }
        targetDir.mkdirs()
        for (child in children) {
            copyAssetDir(context, "$assetPath/$child", File(targetDir, child))
        }
    }

    private external fun nativeStart(scriptPath: String, workDir: String, logPath: String): Int
}
