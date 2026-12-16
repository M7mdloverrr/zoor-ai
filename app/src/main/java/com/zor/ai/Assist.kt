package com.zor.ai

import android.Manifest
import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.Base64
import android.util.DisplayMetrics
import android.view.*
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.*
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.*

object Assist {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var ctx: Context
    private lateinit var wm: WindowManager
    var labels = JSONObject()
    private fun L(k: String, d: String) = labels.optString(k, d)
    private fun dp(v: Float) = v * ctx.resources.displayMetrics.density
    private fun dpi(v: Int) = dp(v.toFloat()).toInt()

    private fun init(c: Context) { ctx = c.applicationContext; wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager }
    private fun ready() = MainActivity.inst?.isReady == true
    private fun emit(o: JSONObject): Boolean { val a = MainActivity.inst ?: return false; if (!a.isReady) return false; a.emit("assist", o); return true }
    private fun openApp(c: Context, mode: String?) = c.startActivity(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).apply { if (mode != null) putExtra("bubble", mode) })
    private fun overlayLp(w: Int, h: Int, focus: Boolean) = WindowManager.LayoutParams(w, h, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        (if (focus) 0 else WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE) or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT)
    private fun restoreBubble() = Bubble.hidden(Bg.visible)

    // ================= voice avatar =================
    private var avWin: FrameLayout? = null
    private var avatar: AvatarView? = null
    private var avLp: WindowManager.LayoutParams? = null
    private var avX = -1; private var avY = -1
    private var xWin: View? = null

    fun voice(c: Context) {
        init(c)
        if (c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED || !ready()) { openApp(c, "voice"); return }
        if (avWin == null) showAvatar()
        Bubble.hidden(true)
        emit(JSONObject().put("mode", "voice"))
    }

    private fun avIds(): List<String> { val have = Toon.ids(ctx); return listOf("bridge", "tower", "clippy").filter { it in have } + "classic" }

    private fun makeAvatar(id: String): AvatarView {
        val toon = if (id == "classic") null else Toon.load(ctx, id)
        return if (toon != null) ToonView(ctx, toon) else AvatarView(ctx)
    }

    private fun avSize(id: String): Pair<Int, Int> {
        val k = labels.optDouble("avSize", 1.0).toFloat().coerceIn(0.5f, 2f)
        val toon = if (id == "classic") null else Toon.load(ctx, id)
        val wide = toon != null && toon.w > toon.h * 1.3f
        return dpi(((if (wide) 220 else 160) * k).toInt()) to dpi((170 * k).toInt())
    }

    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private fun showAvatar() {
        val id = labels.optString("avatar", "bridge").let { if (it in avIds()) it else "bridge" }
        val (aw, ah) = avSize(id)
        val root = FrameLayout(ctx)
        val av = makeAvatar(id)
        root.addView(av, FrameLayout.LayoutParams(aw, ah))
        val dm = ctx.resources.displayMetrics
        val lp = overlayLp(-2, -2, false).apply {
            gravity = Gravity.TOP or Gravity.START
            x = if (avX >= 0) avX.coerceIn(0, max(0, dm.widthPixels - aw)) else (dm.widthPixels - aw) / 2
            y = if (avY >= 0) avY.coerceIn(0, max(0, dm.heightPixels - ah)) else dm.heightPixels - ah - dpi(120)
        }
        try { wm.addView(root, lp) } catch (_: Throwable) { return }
        avWin = root; avatar = av; avLp = lp
        attachDrag(av)
        av.scaleX = 0.3f; av.scaleY = 0.3f; av.animate().scaleX(1f).scaleY(1f).setDuration(320).setInterpolator(android.view.animation.OvershootInterpolator()).start()
    }

    private val longRun = Runnable { expand() }
    private fun expand() {
        if (avWin == null) return
        avatar?.performHapticFeedback(0)
        emit(JSONObject().put("mode", "expand"))
        hideAvatar()
        try { openApp(ctx, null) } catch (_: Throwable) {}
    }

    private fun applySize(k: Float) {
        val root = avWin ?: return; val av = avatar ?: return; val lp = avLp ?: return
        labels.put("avSize", k.toDouble())
        val (aw, ah) = avSize(labels.optString("avatar", "bridge"))
        val old = av.layoutParams ?: return
        if (old.width == aw && old.height == ah) return
        lp.x -= (aw - old.width) / 2; lp.y -= (ah - old.height) / 2; avX = lp.x; avY = lp.y
        av.layoutParams = FrameLayout.LayoutParams(aw, ah)
        try { wm.updateViewLayout(root, lp) } catch (_: Throwable) {}
    }

    fun syncSize() = main.post { if (avWin != null) applySize(labels.optDouble("avSize", 1.0).toFloat().coerceIn(0.5f, 2f)) }

    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private fun attachDrag(av: View) {
        var sx = 0f; var sy = 0f; var ox = 0; var oy = 0; var moved = false; var near = false
        var pinch = false; var d0 = 0f; var k0 = 1f
        fun dist(e: MotionEvent) = hypot(e.getX(0) - e.getX(1), e.getY(0) - e.getY(1))
        av.setOnTouchListener { v, e ->
            val lp = avLp ?: return@setOnTouchListener false
            val root = avWin ?: return@setOnTouchListener false
            val dm = ctx.resources.displayMetrics
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { sx = e.rawX; sy = e.rawY; ox = lp.x; oy = lp.y; moved = false; near = false; pinch = false; main.postDelayed(longRun, 550) }
                MotionEvent.ACTION_POINTER_DOWN -> if (e.pointerCount == 2) {
                    main.removeCallbacks(longRun); pinch = true; d0 = dist(e); k0 = labels.optDouble("avSize", 1.0).toFloat()
                    if (moved) { moved = false; near = false; xHide() }
                }
                MotionEvent.ACTION_MOVE -> if (pinch) {
                    if (e.pointerCount >= 2 && d0 > dp(8f)) applySize((k0 * dist(e) / d0).coerceIn(0.5f, 2f))
                } else {
                    val dx = e.rawX - sx; val dy = e.rawY - sy
                    if (!moved && dx * dx + dy * dy > dp(10f) * dp(10f)) { moved = true; main.removeCallbacks(longRun); xShow() }
                    if (moved) {
                        lp.x = (ox + dx.toInt()).coerceIn(-root.width / 3, dm.widthPixels - root.width * 2 / 3)
                        lp.y = (oy + dy.toInt()).coerceIn(0, dm.heightPixels - root.height / 2)
                        try { wm.updateViewLayout(root, lp) } catch (_: Throwable) {}
                        val cx = lp.x + root.width / 2f; val cy = lp.y + root.height / 2f
                        val xx = dm.widthPixels / 2f; val xy = dm.heightPixels - dp(56f) - dp(32f)
                        val n = hypot(cx - xx, cy - xy) < dp(110f)
                        if (n != near) { near = n; if (n) v.performHapticFeedback(0); xWin?.animate()?.scaleX(if (n) 1.35f else 1f)?.scaleY(if (n) 1.35f else 1f)?.setDuration(120)?.start() }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    main.removeCallbacks(longRun)
                    xHide()
                    if (pinch) {
                        val k = labels.optDouble("avSize", 1.0)
                        ctx.getSharedPreferences("zor", Context.MODE_PRIVATE).edit().putFloat("avSize", k.toFloat()).apply()
                        emit(JSONObject().put("mode", "avsize").put("k", k))
                    } else if (moved) {
                        avX = lp.x; avY = lp.y
                        if (near && e.actionMasked == MotionEvent.ACTION_UP) { emit(JSONObject().put("mode", "close")); hideAvatar() }
                    } else if (e.actionMasked == MotionEvent.ACTION_UP && e.eventTime - e.downTime < 550) { v.performHapticFeedback(1); emit(JSONObject().put("mode", "tap")) }
                    near = false; pinch = false
                }
            }
            true
        }
    }

    private fun xShow() {
        if (xWin != null) return
        val s = dpi(64)
        val t = TextView(ctx).apply {
            text = "✕"; textSize = 22f; setTextColor(Color.WHITE); gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xDD202026.toInt()); setStroke(dpi(2), 0x66FFFFFF) }
        }
        val lp = WindowManager.LayoutParams(s, s, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL; y = dpi(56)
        }
        try { wm.addView(t, lp); xWin = t; t.alpha = 0f; t.translationY = dp(40f); t.animate().alpha(1f).translationY(0f).setDuration(160).start() } catch (_: Throwable) {}
    }

    private fun xHide() { xWin?.let { try { wm.removeView(it) } catch (_: Throwable) {} }; xWin = null }

    private fun hideAvatar() {
        xHide()
        avWin?.let { try { wm.removeView(it) } catch (_: Throwable) {} }
        avWin = null; avatar?.stop(); avatar = null; avLp = null
        restoreBubble()
    }

    fun ui(state: String, @Suppress("UNUSED_PARAMETER") text: String) = main.post {
        if (state == "closed") { hideAvatar(); return@post }
        if (state.startsWith("mood:")) { avatar?.let { it.mood = state.substring(5); it.moodAt = System.currentTimeMillis() }; return@post }
        if (state.isNotEmpty()) avatar?.state = state
    }

    // ================= circle to search =================
    private var selWin: View? = null
    private var sel: SelectView? = null
    private var reply: TextView? = null
    private var replyBox: View? = null
    private var input: EditText? = null
    private var openBtn: View? = null
    private var shot: Bitmap? = null

    fun select(c: Context) {
        init(c)
        Bubble.hidden(true)
        if (ZorVIS.active(c) && ZorVIS.inst != null) main.postDelayed({ if (!ZorVIS.capture(ctx)) showSelect(null) }, 120)
        else showSelect(null)
    }

    fun showScreen(c: Context, b: Bitmap?) { init(c); Bubble.hidden(true); showSelect(b) }

    fun pickAssistant(c: Context) {
        for (a in listOf("android.settings.MANAGE_DEFAULT_APPS_SETTINGS", android.provider.Settings.ACTION_VOICE_INPUT_SETTINGS, android.provider.Settings.ACTION_SETTINGS))
            try { c.startActivity(Intent(a).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return } catch (_: Throwable) {}
    }

    private class KeyFrame(c: Context, val onBack: () -> Unit) : FrameLayout(c) {
        override fun dispatchKeyEvent(e: KeyEvent): Boolean {
            if (e.keyCode == KeyEvent.KEYCODE_BACK) { if (e.action == KeyEvent.ACTION_UP) onBack(); return true }
            return super.dispatchKeyEvent(e)
        }
    }
    private class MaxScroll(c: Context, val max: Int) : ScrollView(c) {
        override fun onMeasure(w: Int, h: Int) = super.onMeasure(w, View.MeasureSpec.makeMeasureSpec(max, View.MeasureSpec.AT_MOST))
    }

    private fun showSelect(b: Bitmap?) {
        closeSelect(false)
        shot = b
        val full = b != null
        val root = KeyFrame(ctx) { closeSelect(true) }
        val sv = if (full) SelectView(ctx, b, L("hint", "Circle anything to search")).also { root.addView(it, FrameLayout.LayoutParams(-1, -1)) } else null
        val x = TextView(ctx).apply {
            text = "✕"; setTextColor(Color.WHITE); textSize = 18f; gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xCC202026.toInt()) }
            setOnClickListener { closeSelect(true) }
        }
        if (full) root.addView(x, FrameLayout.LayoutParams(dpi(42), dpi(42), Gravity.TOP or Gravity.END).apply { topMargin = dpi(44); rightMargin = dpi(16) })
        val panel = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dpi(14), dpi(10), dpi(10), dpi(10))
            background = GradientDrawable().apply { cornerRadius = dp(26f); setColor(0xF2202026.toInt()) }; elevation = dp(10f)
        }
        val rb = MaxScroll(ctx, (ctx.resources.displayMetrics.heightPixels * 0.38).toInt()).apply { visibility = View.GONE }
        val rt = TextView(ctx).apply { setTextColor(Color.WHITE); textSize = 15f; setLineSpacing(0f, 1.15f); setTextIsSelectable(true); setPadding(dpi(4), dpi(4), dpi(4), dpi(8)) }
        rb.addView(rt)
        panel.addView(rb, LinearLayout.LayoutParams(-1, -2))
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val et = EditText(ctx).apply {
            hint = L("ph", "Ask about your screen…"); setHintTextColor(0xFF9A9AA2.toInt()); setTextColor(Color.WHITE); textSize = 16f
            background = null; maxLines = 4; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_SEND
            setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_SEND) { ask(); true } else false }
        }
        val open = TextView(ctx).apply { text = "↗"; setTextColor(Color.WHITE); textSize = 20f; gravity = Gravity.CENTER; visibility = View.GONE; setOnClickListener { closeSelect(true); openApp(ctx, null) } }
        val send = TextView(ctx).apply {
            text = "➤"; setTextColor(Color.BLACK); textSize = 18f; gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) }
            setOnClickListener { it.performHapticFeedback(1); ask() }
        }
        if (!full) {
            row.addView(x.apply { textSize = 15f }, LinearLayout.LayoutParams(dpi(34), dpi(34)).apply { rightMargin = dpi(6) })
            if (!ZorVIS.active(ctx)) panel.addView(TextView(ctx).apply {
                text = "📷  " + L("pick", "Set Al-Deiri as digital assistant to analyze the screen"); setTextColor(0xFF9AB8FF.toInt()); textSize = 13f
                setPadding(dpi(4), dpi(2), dpi(4), dpi(8)); setOnClickListener { closeSelect(true); pickAssistant(ctx) }
            }, LinearLayout.LayoutParams(-1, -2))
        }
        row.addView(et, LinearLayout.LayoutParams(0, -2, 1f))
        row.addView(open, LinearLayout.LayoutParams(dpi(40), dpi(40)))
        row.addView(send, LinearLayout.LayoutParams(dpi(42), dpi(42)).apply { leftMargin = dpi(6) })
        panel.addView(row, LinearLayout.LayoutParams(-1, -2))
        root.addView(panel, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(dpi(12), 0, dpi(12), dpi(24)) })
        if (!full) { root.setBackgroundColor(0x55000000); root.setOnClickListener { closeSelect(true) }; panel.isClickable = true }
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener { _, ins ->
            val bot = ins.getInsets(android.view.WindowInsets.Type.ime() or android.view.WindowInsets.Type.navigationBars()).bottom
            (panel.layoutParams as FrameLayout.LayoutParams).bottomMargin = dpi(16) + bot; panel.requestLayout(); ins
        }
        val lp = overlayLp(-1, -1, true).apply { softInputMode = if (Build.VERSION.SDK_INT >= 30) WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING else WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE; @Suppress("DEPRECATION") flags = flags or WindowManager.LayoutParams.FLAG_LAYOUT_INSET_DECOR }
        try { wm.addView(root, lp) } catch (_: Throwable) { restoreBubble(); return }
        if (!full) main.postDelayed({ et.requestFocus(); (ctx.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(et, 0) }, 250)
        selWin = root; sel = sv; reply = rt; replyBox = rb; input = et; openBtn = open
        root.alpha = 0f; root.animate().alpha(1f).setDuration(180).start()
    }

    private fun ask() {
        val et = input ?: return
        val q = et.text.toString().trim()
        val b = shot
        var path = ""; var b64 = ""
        if (b != null) try {
            val r = sel?.selection(b)
            val crop = if (r != null) Bitmap.createBitmap(b, r.left, r.top, r.width(), r.height()) else b
            val s = 1280f / max(crop.width, crop.height)
            val sc = if (s < 1f) Bitmap.createScaledBitmap(crop, (crop.width * s).toInt(), (crop.height * s).toInt(), true) else crop
            val bo = ByteArrayOutputStream(); sc.compress(Bitmap.CompressFormat.JPEG, 88, bo)
            val name = "screen-${System.currentTimeMillis()}.jpg"
            File(ctx.filesDir, "workspace/uploads").apply { mkdirs() }.let { File(it, name).writeBytes(bo.toByteArray()) }
            path = "workspace/uploads/$name"; b64 = Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP)
        } catch (_: Throwable) {}
        if (q.isEmpty() && b64.isEmpty()) return
        et.setText("")
        (ctx.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(et.windowToken, 0)
        replyBox?.visibility = View.VISIBLE; reply?.text = "…"
        val o = JSONObject().put("mode", "ask").put("text", q).put("b64", b64).put("path", path)
        if (!emit(o)) { closeSelect(true); ctx.startActivity(Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("assist", o.put("b64", "").put("reread", path).toString())) }
    }

    fun reply(text: String, done: Boolean) = main.post {
        val r = reply ?: return@post
        r.text = text.replace(Regex("```[a-zA-Z]*"), "").replace("**", "").replace(Regex("(?m)^#+\\s*"), "").trim().ifEmpty { "…" }
        (replyBox as? ScrollView)?.post { (replyBox as? ScrollView)?.fullScroll(View.FOCUS_DOWN) }
        if (done) openBtn?.visibility = View.VISIBLE
    }

    private fun closeSelect(user: Boolean) {
        selWin?.let { v -> try { wm.removeView(v) } catch (_: Throwable) {} }
        selWin = null; sel?.stop(); sel = null; reply = null; replyBox = null; input = null; openBtn = null; shot = null
        if (user) { emit(JSONObject().put("mode", "askclose")); restoreBubble() }
    }

    // ================= views =================
    open class AvatarView(c: Context) : View(c) {
        var state = "idle"
        @Volatile var mood = ""
        @Volatile var moodAt = 0L
        private val d = resources.displayMetrics.density
        private val p = Paint(Paint.ANTI_ALIAS_FLAG)
        private var t = 0f
        private var blinkAt = 2.5f
        @Volatile private var live = true
        private var lastNs = 0L
        private val tick = object : Choreographer.FrameCallback {
            override fun doFrame(ns: Long) {
                if (!live) return
                t += if (lastNs == 0L) 0.016f else ((ns - lastNs) / 1e9f).coerceIn(0f, 0.1f)
                lastNs = ns; invalidate(); Choreographer.getInstance().postFrameCallback(this)
            }
        }
        init { Choreographer.getInstance().postFrameCallback(tick) }
        var rms = 0f
        fun stop() { live = false }

        override fun onDraw(cv: Canvas) {
            val w = width.toFloat(); val h = height.toFloat(); val cx = w / 2; val cy = h / 2
            val breathe = 1f + 0.025f * sin(t * 2.2f)
            cv.save(); cv.scale(breathe, breathe, cx, cy)
            val r = min(w, h) / 2 - 10 * d
            if (state == "listening" || state == "speaking") {
                val pulse = (sin(t * 6f) + 1) / 2
                p.style = Paint.Style.STROKE; p.strokeWidth = 5 * d
                p.shader = SweepGradient(cx, cy, intArrayOf(0xFF4285F4.toInt(), 0xFFEA4335.toInt(), 0xFFFBBC05.toInt(), 0xFF34A853.toInt(), 0xFF4285F4.toInt()), null).apply { setLocalMatrix(Matrix().apply { setRotate(t * 120f, cx, cy) }) }
                p.alpha = (150 + 105 * pulse).toInt(); cv.drawCircle(cx, cy, r + 4 * d + 2 * d * pulse, p); p.shader = null; p.alpha = 255
            }
            p.style = Paint.Style.FILL; p.color = 0xFFF6F4EE.toInt(); p.setShadowLayer(8 * d, 0f, 3 * d, 0x55000000); cv.drawCircle(cx, cy, r, p); p.clearShadowLayer()
            // bridge
            val ink = 0xFF151517.toInt(); p.color = ink
            val tw = r * 0.16f; val tl = cx - r * 0.55f; val tr = cx + r * 0.55f; val top = cy - r * 0.62f; val deck = cy + r * 0.36f
            cv.drawRoundRect(RectF(tl - tw / 2, top, tl + tw / 2, cy + r * 0.62f), tw / 3, tw / 3, p)
            cv.drawRoundRect(RectF(tr - tw / 2, top, tr + tw / 2, cy + r * 0.62f), tw / 3, tw / 3, p)
            cv.drawRoundRect(RectF(cx - r * 0.92f, deck, cx + r * 0.92f, deck + r * 0.13f), r * 0.06f, r * 0.06f, p)
            p.style = Paint.Style.STROKE; p.strokeWidth = 3.2f * d; p.strokeCap = Paint.Cap.ROUND
            val cable = Path().apply { moveTo(cx - r * 0.95f, deck - r * 0.05f); quadTo(cx - r * 0.75f, top + r * 0.2f, tl, top + r * 0.04f); quadTo(cx, deck + r * 0.05f, tr, top + r * 0.04f); quadTo(cx + r * 0.75f, top + r * 0.2f, cx + r * 0.95f, deck - r * 0.05f) }
            cv.drawPath(cable, p)
            p.strokeWidth = 1.6f * d
            for (k in 1..4) { val xx = tl + (tr - tl) * k / 5f; val u = (xx - tl) / (tr - tl); val yy = top + r * 0.04f + (deck + r * 0.05f - top - r * 0.04f) * 4 * u * (1 - u) * 0.5f; if (yy < deck) cv.drawLine(xx, yy + r * 0.32f, xx, deck, p) }
            // face
            p.style = Paint.Style.FILL
            if (t > blinkAt) { if (t > blinkAt + 0.14f) blinkAt = t + 2.5f + (Math.random() * 2.5).toFloat() }
            val blink = t in blinkAt..(blinkAt + 0.14f)
            val ey = cy - r * 0.02f; val ex = r * 0.2f; val er = r * 0.15f
            var lx = 0f; var ly = 0f
            if (state == "thinking") { lx = cos(t * 4f) * er * 0.35f; ly = -er * 0.25f + sin(t * 4f) * er * 0.15f }
            for (s in intArrayOf(-1, 1)) {
                val x0 = cx + s * ex
                if (blink) { p.color = ink; cv.drawRoundRect(RectF(x0 - er, ey - 1.6f * d, x0 + er, ey + 1.6f * d), d, d, p); continue }
                p.color = Color.WHITE; cv.drawOval(RectF(x0 - er, ey - er * 1.12f, x0 + er, ey + er * 1.12f), p)
                p.color = ink; p.style = Paint.Style.STROKE; p.strokeWidth = 2 * d; cv.drawOval(RectF(x0 - er, ey - er * 1.12f, x0 + er, ey + er * 1.12f), p); p.style = Paint.Style.FILL
                cv.drawCircle(x0 + lx, ey + ly + er * 0.1f, er * 0.58f, p)
                p.color = Color.WHITE; cv.drawCircle(x0 + lx + er * 0.22f, ey + ly - er * 0.18f, er * 0.2f, p)
            }
            p.color = 0x66FF7A90; cv.drawCircle(cx - r * 0.42f, ey + r * 0.2f, r * 0.07f, p); cv.drawCircle(cx + r * 0.42f, ey + r * 0.2f, r * 0.07f, p)
            p.color = ink
            val my = ey + r * 0.24f
            if (state == "speaking" || Voice.playing) { val o = (abs(sin(t * 11f)) * 0.7f + 0.3f) * r * 0.08f; cv.drawOval(RectF(cx - r * 0.08f, my - o, cx + r * 0.08f, my + o), p) }
            else { p.style = Paint.Style.STROKE; p.strokeWidth = 2.4f * d; cv.drawArc(RectF(cx - r * 0.1f, my - r * 0.07f, cx + r * 0.1f, my + r * 0.07f), 20f, 140f, false, p); p.style = Paint.Style.FILL }
            cv.restore()
        }
    }

    class SelectView(c: Context, private val shot: Bitmap?, private val hint: String) : View(c) {
        private val d = resources.displayMetrics.density
        private val path = Path()
        private var drawing = false
        private var selRect: RectF? = null
        private var ang = 0f
        private var grad: SweepGradient? = null
        private val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 16 * d; alpha = 90 }
        private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 5 * d }
        private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 6 * d; color = Color.WHITE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND; setShadowLayer(6 * d, 0f, 0f, 0xAA4285F4.toInt()) }
        private val selP = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 3 * d; color = Color.WHITE }
        private val txt = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 16 * d; textAlign = Paint.Align.CENTER; setShadowLayer(4 * d, 0f, 1 * d, Color.BLACK) }
        private var alive = true
        fun stop() { alive = false }
        init { setLayerType(LAYER_TYPE_SOFTWARE, null) }

        override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
            grad = SweepGradient(w / 2f, h / 2f, intArrayOf(0xFF4285F4.toInt(), 0xFFA142F4.toInt(), 0xFFEA4335.toInt(), 0xFFFBBC05.toInt(), 0xFF34A853.toInt(), 0xFF4285F4.toInt()), null)
            glow.shader = grad; line.shader = grad
        }

        fun selection(b: Bitmap): Rect? {
            val s = selRect ?: return null
            val kx = b.width / width.toFloat(); val ky = b.height / height.toFloat()
            val r = Rect((s.left * kx).toInt(), (s.top * ky).toInt(), (s.right * kx).toInt(), (s.bottom * ky).toInt())
            return if (r.intersect(0, 0, b.width, b.height) && r.width() > 8 && r.height() > 8) r else null
        }

        override fun onDraw(cv: Canvas) {
            val w = width.toFloat(); val h = height.toFloat()
            if (shot != null) cv.drawBitmap(shot, null, RectF(0f, 0f, w, h), null)
            val s = selRect
            if (s != null) { cv.save(); cv.clipOutRect(s); cv.drawColor(0x99000000.toInt()); cv.restore(); cv.drawRoundRect(s, 14 * d, 14 * d, selP) }
            else { cv.drawColor(if (shot != null) 0x40000000 else 0x99000000.toInt()); if (!drawing) cv.drawText(hint, w / 2, h * 0.16f, txt) }
            if (drawing) cv.drawPath(path, ink)
            ang = (ang + 2.5f) % 360f
            grad?.setLocalMatrix(Matrix().apply { setRotate(ang, w / 2, h / 2) })
            val inset = 3 * d; val rr = RectF(inset, inset, w - inset, h - inset)
            cv.drawRoundRect(rr, 36 * d, 36 * d, glow); cv.drawRoundRect(rr, 36 * d, 36 * d, line)
            if (alive) postInvalidateOnAnimation()
        }

        override fun onTouchEvent(e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { path.reset(); path.moveTo(e.x, e.y); drawing = true; selRect = null }
                MotionEvent.ACTION_MOVE -> path.lineTo(e.x, e.y)
                MotionEvent.ACTION_UP -> {
                    drawing = false
                    val b = RectF(); path.computeBounds(b, true)
                    selRect = if (b.width() < 24 * d && b.height() < 24 * d) RectF(e.x - 110 * d, e.y - 70 * d, e.x + 110 * d, e.y + 70 * d) else b.apply { inset(-12 * d, -12 * d) }
                    selRect!!.intersect(0f, 0f, width.toFloat(), height.toFloat())
                    performHapticFeedback(1)
                }
            }
            return true
        }
    }
}

