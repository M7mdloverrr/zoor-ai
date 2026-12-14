package com.zor.ai

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.widget.ImageView

class Bubble : Service() {
    companion object {
        @Volatile private var inst: Bubble? = null
        fun start(ctx: Context) = try { ctx.startForegroundService(Intent(ctx, Bubble::class.java)); true } catch (_: Throwable) { false }
        fun stop(ctx: Context) { try { ctx.stopService(Intent(ctx, Bubble::class.java)) } catch (_: Throwable) {} }
        fun hidden(h: Boolean) { inst?.let { b -> b.main.post { b.view?.visibility = if (h) View.GONE else View.VISIBLE } } }
    }

    private val main = Handler(Looper.getMainLooper())
    private var view: View? = null
    private lateinit var wm: WindowManager

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, f: Int, id: Int): Int {
        inst = this
        startForeground(3, notif())
        if (view == null) try { show() } catch (_: Throwable) { stopSelf() }
        return START_STICKY
    }

    override fun onDestroy() {
        try { view?.let { wm.removeView(it) } } catch (_: Throwable) {}
        view = null; inst = null
        super.onDestroy()
    }

    private fun notif(): Notification {
        val m = getSystemService(NotificationManager::class.java)
        if (m.getNotificationChannel("bubble") == null) m.createNotificationChannel(NotificationChannel("bubble", "الديري", NotificationManager.IMPORTANCE_MIN))
        val pi = PendingIntent.getActivity(this, 3, Intent(this, MainActivity::class.java).putExtra("bubble", "chat"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, "bubble").setSmallIcon(R.mipmap.ic_launcher).setContentTitle("الديري").setContentText("●").setContentIntent(pi).setOngoing(true).build()
    }

    private fun launch(mode: String) {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("bubble", mode))
    }

    private fun show() {
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val dm = resources.displayMetrics; val d = dm.density
        val size = (56 * d).toInt()
        val iv = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xFF0D0D0F.toInt()) }
            outlineProvider = ViewOutlineProvider.BACKGROUND; clipToOutline = true; elevation = 8 * d; alpha = 0.92f
        }
        val lp = WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START; x = dm.widthPixels - size - (6 * d).toInt(); y = (dm.heightPixels * 0.62).toInt()
        }
        var sx = 0f; var sy = 0f; var ox = 0; var oy = 0; var moved = false; var held = false
        val long = Runnable { if (!moved) { held = true; iv.performHapticFeedback(0); launch("chat") } }
        iv.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { sx = e.rawX; sy = e.rawY; ox = lp.x; oy = lp.y; moved = false; held = false; main.postDelayed(long, 550) }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - sx; val dy = e.rawY - sy
                    if (!moved && !held && dx * dx + dy * dy > 100 * d * d) { moved = true; main.removeCallbacks(long) }
                    if (moved) { lp.x = ox + dx.toInt(); lp.y = oy + dy.toInt(); wm.updateViewLayout(v, lp) }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    main.removeCallbacks(long)
                    if (moved) { lp.x = if (lp.x + size / 2 < dm.widthPixels / 2) (6 * d).toInt() else dm.widthPixels - size - (6 * d).toInt(); wm.updateViewLayout(v, lp) }
                    else if (!held && e.actionMasked == MotionEvent.ACTION_UP) { v.performHapticFeedback(1); launch("voice") }
                }
            }
            true
        }
        wm.addView(iv, lp); view = iv
    }
}
