package com.zor.ai

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.os.PowerManager

class Bg : Service() {
    companion object {
        @Volatile var visible = true
        @Volatile private var inst: Bg? = null
        @Volatile var text = "الديري يعمل…"
        @Volatile var doneText = "الديري خلّص ✓"
        private val keys = HashSet<String>()
        private const val CH = "work"

        fun hold(ctx: Context, key: String) {
            val first = synchronized(keys) { keys.add(key) && keys.size == 1 }
            if (first) try { ctx.startForegroundService(Intent(ctx, Bg::class.java)) } catch (_: Throwable) {}
        }

        fun release(ctx: Context, key: String) {
            val last = synchronized(keys) { keys.remove(key) && keys.isEmpty() }
            if (!last) return
            inst?.let { b -> android.os.Handler(android.os.Looper.getMainLooper()).post { synchronized(keys) { if (keys.isEmpty()) { b.stopForeground(true); b.stopSelf() } } } }
            if (!visible) try { nm(ctx).notify(2, build(ctx, doneText, false)) } catch (_: Throwable) {}
        }

        private fun nm(ctx: Context): NotificationManager {
            val m = ctx.getSystemService(NotificationManager::class.java)
            if (m.getNotificationChannel(CH) == null) m.createNotificationChannel(NotificationChannel(CH, "الديري", NotificationManager.IMPORTANCE_LOW))
            return m
        }

        private fun build(ctx: Context, t: String, ongoing: Boolean): Notification {
            nm(ctx)
            val pi = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            return Notification.Builder(ctx, CH).setSmallIcon(R.mipmap.ic_launcher).setContentTitle("الديري").setContentText(t)
                .setContentIntent(pi).setOngoing(ongoing).setAutoCancel(!ongoing).build()
        }
    }

    private var wl: PowerManager.WakeLock? = null

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        startForeground(1, build(this, text, true))
        inst = this
        if (wl == null) wl = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zor:bg").apply { acquire(6 * 3600_000L) }
        synchronized(keys) { if (keys.isEmpty()) stopSelf() }
        return START_NOT_STICKY
    }

    override fun onDestroy() { inst = null; try { wl?.let { if (it.isHeld) it.release() } } catch (_: Throwable) {}; wl = null; super.onDestroy() }
    override fun onBind(i: Intent?): IBinder? = null
}
