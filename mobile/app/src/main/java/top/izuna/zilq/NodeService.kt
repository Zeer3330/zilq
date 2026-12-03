// mobile/app/src/main/java/top/izuna/zilq/NodeService.kt
// node 跑在独立进程（android:process=":node"）里：libnode 和 WebView 都带着自己的 v8/ICU 符号，
// 装进同一个进程会互相串（实测主进程刚起 node 就 SIGABRT：pthread_mutex_lock on a destroyed mutex）。
// 分开以后进程间只靠 TCP（宿主本来就是 127.0.0.1:8790 的 HTTP 服务）说话。
package top.izuna.zilq

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.util.Log

class NodeService : Service() {

    companion object {
        private const val TAG = "ZilqNodeService"

        /** 起（或确保已起）node 进程。重复调用无害。 */
        fun ensure(context: Context) {
            runCatching {
                context.startService(Intent(context, NodeService::class.java))
            }.onFailure { error ->
                Log.w(TAG, "起 node 服务失败", error)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        NodeRuntime.start(this)
        return START_STICKY
    }
}
