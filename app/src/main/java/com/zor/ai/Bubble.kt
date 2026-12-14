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
import android.widget.TextView
import org.json.JSONObject

class Bubble : Service() {
    companion object {
        @Volatile private var inst: Bubble? = null
        fun start(ctx: Context) = try { ctx.startForegroundService(Intent(ctx, Bubble::class.java)); true } catch (_: Throwable) { false }
        fun stop(ctx: Context) { try { ctx.stopService(Intent(ctx, Bubble::class.java)) } catch (_: Throwable) {} }
        fun refresh() { inst?.let { b -> b.main.post { (b.view as? ImageView)?.let { b.icon(it) } } } }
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
        xHide(); view = null; inst = null
        super.onDestroy()
    }

    private fun notif(): Notification {
        val m = getSystemService(NotificationManager::class.java)
        if (m.getNotificationChannel("bubble") == null) m.createNotificationChannel(NotificationChannel("bubble", "الديري", NotificationManager.IMPORTANCE_MIN))
        val pi = PendingIntent.getActivity(this, 3, Intent(this, MainActivity::class.java).putExtra("bubble", "chat"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, "bubble").setSmallIcon(R.mipmap.ic_launcher).setContentTitle("الديري").setContentText("●").setContentIntent(pi).setOngoing(true).build()
    }

    private var xv: View? = null
    private fun xShow(d: Float) {
        if (xv != null) return
        val s = (64 * d).toInt()
        val t = TextView(this).apply {
            text = "✕"; textSize = 22f; setTextColor(0xFFFFFFFF.toInt()); gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xDD202026.toInt()); setStroke((2 * d).toInt(), 0x66FFFFFF) }
        }
        val lp = WindowManager.LayoutParams(s, s, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL; y = (56 * d).toInt()
        }
        try { wm.addView(t, lp); xv = t; t.alpha = 0f; t.translationY = 40 * d; t.animate().alpha(1f).translationY(0f).setDuration(150).start() } catch (_: Throwable) {}
    }
    private fun xHide() { xv?.let { try { wm.removeView(it) } catch (_: Throwable) {} }; xv = null }
    private fun xNear(v: View, d: Float): Boolean {
        val x = xv ?: return false
        val a = IntArray(2); val b = IntArray(2); v.getLocationOnScreen(a); x.getLocationOnScreen(b)
        val dx = (a[0] + v.width / 2) - (b[0] + x.width / 2); val dy = (a[1] + v.height / 2) - (b[1] + x.height / 2)
        return dx * dx + dy * dy < (80 * d) * (80 * d)
    }
    private fun closeByX() {
        getSharedPreferences("zor", MODE_PRIVATE).edit().putBoolean("bubbleX", true).apply()
        MainActivity.inst?.let { if (it.isReady) it.emit("assist", JSONObject().put("mode", "bubbleOff")) }
        xHide(); stopSelf()
    }

    private fun icon(iv: ImageView) {
        val id = getSharedPreferences("zor", MODE_PRIVATE).getString("avatar", "bridge") ?: "bridge"
        val b = if (id == "classic") null else Toon.icon(this, id)
        if (b != null) iv.setImageBitmap(b) else iv.setImageResource(R.mipmap.ic_launcher)
    }

    private fun show() {
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val dm = resources.displayMetrics; val d = dm.density
        val size = (56 * d).toInt()
        val iv = ImageView(this).apply {
            icon(this)
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xFF0D0D0F.toInt()) }
            outlineProvider = ViewOutlineProvider.BACKGROUND; clipToOutline = true; elevation = 8 * d; alpha = 0.92f
        }
        val lp = WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START; x = dm.widthPixels - size - (6 * d).toInt(); y = (dm.heightPixels * 0.62).toInt()
        }
        var sx = 0f; var sy = 0f; var ox = 0; var oy = 0; var moved = false; var held = false; var near = false
        val long = Runnable { if (!moved) { held = true; iv.performHapticFeedback(0); Assist.select(this) } }
        iv.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { sx = e.rawX; sy = e.rawY; ox = lp.x; oy = lp.y; moved = false; held = false; main.postDelayed(long, 550) }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - sx; val dy = e.rawY - sy
                    if (!moved && !held && dx * dx + dy * dy > 100 * d * d) { moved = true; main.removeCallbacks(long); xShow(d) }
                    if (moved) {
                        lp.x = ox + dx.toInt(); lp.y = oy + dy.toInt(); wm.updateViewLayout(v, lp)
                        val n = xNear(v, d)
                        if (n != near) { near = n; if (n) v.performHapticFeedback(0); xv?.animate()?.scaleX(if (n) 1.3f else 1f)?.scaleY(if (n) 1.3f else 1f)?.setDuration(120)?.start() }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    main.removeCallbacks(long)
                    if (moved && near && e.actionMasked == MotionEvent.ACTION_UP) { near = false; closeByX(); return@setOnTouchListener true }
                    near = false; xHide()
                    if (moved) { lp.x = if (lp.x + size / 2 < dm.widthPixels / 2) (6 * d).toInt() else dm.widthPixels - size - (6 * d).toInt(); wm.updateViewLayout(v, lp) }
                    else if (!held && e.actionMasked == MotionEvent.ACTION_UP) { v.performHapticFeedback(1); Assist.voice(this) }
                }
            }
            true
        }
        wm.addView(iv, lp); view = iv
    }
}
