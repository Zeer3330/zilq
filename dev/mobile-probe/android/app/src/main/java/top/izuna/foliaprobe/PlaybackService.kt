// dev/mobile-probe/android/app/src/main/java/top/izuna/foliaprobe/PlaybackService.kt
// 前台服务：实验二要证明的就是"有一个 mediaPlayback 类型的前台服务托着进程时，WebView 里的 AudioContext
// 会不会继续推进"。所以这里故意什么都不做，只负责挂着。
package top.izuna.foliaprobe

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.IBinder

class PlaybackService : Service() {

    companion object {
        private const val CHANNEL_ID = "probe-playback"
        private const val NOTIFICATION_ID = 42
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "探针播放", NotificationManager.IMPORTANCE_LOW),
            )
        }
        val notification: Notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Folia 探针")
            .setContentText("前台服务运行中（mediaPlayback）")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(true)
            .build()
        startForeground(NOTIFICATION_ID, notification)
        return START_STICKY
    }
}
