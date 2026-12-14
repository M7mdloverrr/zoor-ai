package com.zor.ai

import android.content.Context
import android.graphics.*
import android.view.View
import org.json.JSONObject
import kotlin.math.*

class Toon(val w: Int, val h: Int, val base: Bitmap, val frames: Map<String, Patch>, val trans: Map<String, List<String>>, val fps: Int) {
    class Patch(val x: Int, val y: Int, val bmp: Bitmap)

    fun has(k: String) = k == "base" || frames.containsKey(k)

    fun path(a: String, b: String): List<String> {
        if (a == b) return emptyList()
        trans["$a>$b"]?.let { return it }
        trans["$b>$a"]?.let { return it.dropLast(1).reversed() + b }
        if (a != "base" && b != "base") return path(a, "base") + path("base", b)
        return if (has(b)) listOf(b) else emptyList()
    }

    companion object {
        private val cache = HashMap<String, Toon>()
        fun ids(c: Context) = try { c.assets.list("avatars")?.filter { c.assets.list("avatars/$it")?.contains("anim.json") == true } ?: emptyList() } catch (_: Throwable) { emptyList() }
        fun icon(c: Context, id: String): Bitmap? = try { c.assets.open("avatars/$id/icon.png").use { BitmapFactory.decodeStream(it) } } catch (_: Throwable) { null }
        @Synchronized fun load(c: Context, id: String): Toon? {
            cache[id]?.let { return it }
            return try {
                val dir = "avatars/$id"
                val j = JSONObject(c.assets.open("$dir/anim.json").bufferedReader().readText())
                val o = BitmapFactory.Options().apply { inScaled = false }
                fun bmp(n: String) = c.assets.open("$dir/$n").use { BitmapFactory.decodeStream(it, null, o)!! }
                val fr = HashMap<String, Patch>()
                val fj = j.getJSONObject("frames")
                for (k in fj.keys()) { val p = fj.getJSONObject(k); fr[k] = Patch(p.getInt("x"), p.getInt("y"), bmp(p.getString("f"))) }
                val tr = HashMap<String, List<String>>()
                val tj = j.getJSONObject("trans")
                for (k in tj.keys()) { val a = tj.getJSONArray(k); tr[k] = List(a.length()) { a.getString(it) } }
                Toon(j.getInt("w"), j.getInt("h"), bmp(j.getString("base")), fr, tr, j.optInt("fps", 30)).also { cache.clear(); cache[id] = it }
            } catch (_: Throwable) { null }
        }
    }
}

class ToonView(c: Context, private val toon: Toon) : Assist.AvatarView(c) {
    private val d = resources.displayMetrics.density
    private val buf = Bitmap.createBitmap(toon.w, toon.h, Bitmap.Config.ARGB_8888)
    private val bc = Canvas(buf)
    private val src = Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC) }
    private val pp = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val bp = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val cam = Camera()
    private val mx = Matrix()
    private val q = ArrayDeque<Pair<String, Long>>()
    private var cur = "base"; private var shown = ""
    private var st = "idle"
    private var nextAt = 0L; private var lastState = ""
    private var blinkAt = 0L; private var actAt = 0L; private var talkType = 0; private var typeUntil = 0L
    private var mouth = "base"
    private val t0 = System.currentTimeMillis()
    private val step = 1000L / toon.fps

    init {
        val now = System.currentTimeMillis()
        st = if (Voice.playing) "speaking" else if (state == "speaking") "pause" else state
        blinkAt = now + 2500; actAt = now + 9000
        if (toon.has("wave")) {
            go("wave", step * 2, 260)
            repeat(2) { if (toon.has("wave2")) { go("wave2", step * 2, 60); go("wave", step * 2, 60) } }
            go("base", step * 2, 0)
        }
    }

    private fun rnd(a: Long, b: Long) = a + (Math.random() * (b - a)).toLong()
    private fun go(k: String, per: Long, hold: Long) {
        val from = q.lastOrNull()?.first ?: cur
        val p = toon.path(from, k)
        p.forEachIndexed { i, f -> q.addLast(f to if (i == p.lastIndex) per + hold else per) }
        if (p.isEmpty() && hold > 0) q.addLast(from to hold)
    }

    private val talkKeys = listOf(listOf("closed", "open"), listOf("open", "wide"), listOf("closed", "wide", "oh", "ee"))
    private fun plan(now: Long) {
        when (st) {
            "speaking" -> {
                val all = listOf("closed", "open", "wide", "oh", "ee").filter { toon.has(it) }
                val ks = if (now - Voice.levelAt < 250) {
                    val lv = Voice.level
                    (when { lv < 0.15f -> listOf("closed"); lv < 0.5f -> listOf("open", "oh", "ee", "base"); else -> listOf("wide", "open", "oh") }).filter { toon.has(it) }.ifEmpty { all }
                } else {
                    if (now > typeUntil) { talkType = (0..2).random(); typeUntil = now + rnd(1200, 2600) }
                    talkKeys[talkType].filter { toon.has(it) }.let { if (it.size < 2) all + "base" else it }
                }.ifEmpty { listOf("base") }
                var n = ks.random(); if (n == mouth && ks.size > 1) n = (ks - mouth).random()
                mouth = n
                go(n, step, rnd(25, if (talkType == 2) 90 else 60))
            }
            "thinking" -> {
                if (toon.has("think")) go("think", step * 2, 400) else go("base", step, 300)
            }
            else -> {
                if (cur != "base" && !(st == "listening" && cur == "rest")) { go("base", step * 2, 0); return }
                if (now > blinkAt && toon.has("blink")) {
                    blinkAt = now + rnd(2200, 5200)
                    go("blink", step, 50); go("base", step, 0)
                    if (Math.random() < 0.18) { go("blink", step, 40); go("base", step, 0) }
                    return
                }
                if (st != "listening" && st != "pause" && now > actAt) {
                    actAt = now + rnd(7000, 14000)
                    val acts = listOf("yawn", "lookl", "lookr", "rest", "half", "happy").filter { toon.has(it) }
                    if (acts.isNotEmpty()) { val a = acts.random(); go(a, step * 2, if (a == "yawn") 1100 else rnd(700, 1600)); go("base", step * 2, 0); return }
                }
                q.addLast("base" to 120)
            }
        }
    }

    override fun onDraw(cv: Canvas) {
        val now = System.currentTimeMillis()
        if (st != lastState) {
            val prev = lastState; lastState = st
            q.clear(); if (prev == "speaking") { mouth = "base"; go("base", step, 0) }
            nextAt = 0
        }
        if (now >= nextAt) {
            if (q.isEmpty()) plan(now)
            q.removeFirstOrNull()?.let { (f, dur) -> cur = f; nextAt = now + dur }
        }
        if (shown != cur) {
            shown = cur
            bc.drawColor(0, PorterDuff.Mode.CLEAR); bc.drawBitmap(toon.base, 0f, 0f, null)
            toon.frames[cur]?.let { bc.drawBitmap(it.bmp, it.x.toFloat(), it.y.toFloat(), src) }
        }
        val t = (now - t0) / 1000f
        val w = width.toFloat(); val h = height.toFloat()
        val s = min(w * 0.94f / toon.w, h * 0.84f / toon.h)
        val dw = toon.w * s; val dh = toon.h * s
        val cx = w / 2; val bottom = h / 2 + dh / 2
        val bob = sin(t * 2.1f) * 3.2f * d
        if (st == "listening" || st == "speaking") {
            val pulse = (sin(t * 5f) + 1) / 2
            pp.shader = RadialGradient(cx, h / 2, max(dw, dh) * 0.62f, intArrayOf(0x668B5CF6.toInt() + ((pulse * 40).toInt() shl 24), 0x334285F4, 0x00000000), floatArrayOf(0f, 0.6f, 1f), Shader.TileMode.CLAMP)
            cv.drawCircle(cx, h / 2, max(dw, dh) * 0.62f, pp); pp.shader = null
        }
        val sh = 1f - (bob / (3.2f * d) + 1) * 0.08f
        pp.color = 0x33000000; cv.drawOval(RectF(cx - dw * 0.32f * sh, bottom - 4 * d, cx + dw * 0.32f * sh, bottom + 4 * d), pp)
        cam.save()
        val ry = sin(t * 0.8f) * (if (st == "thinking") 12f else 7f); val rx = sin(t * 0.6f) * 3f
        cam.rotateY(ry); cam.rotateX(rx); cam.getMatrix(mx); cam.restore()
        mx.preTranslate(-cx, -h / 2); mx.postTranslate(cx, h / 2)
        cv.save(); cv.concat(mx)
        val br = 1f + 0.012f * sin(t * 2.4f)
        cv.translate(0f, bob)
        cv.scale(1f / br, br, cx, bottom)
        cv.drawBitmap(buf, null, RectF(cx - dw / 2, bottom - dh, cx + dw / 2, bottom), bp)
        cv.restore()
    }
}
