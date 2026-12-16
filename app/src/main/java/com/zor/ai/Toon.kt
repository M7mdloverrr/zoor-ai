package com.zor.ai

import android.content.Context
import android.graphics.*
import android.view.View
import org.json.JSONObject
import kotlin.math.*

class Toon(val w: Int, val h: Int, val base: Bitmap, val frames: Map<String, Patch>, val trans: Map<String, List<String>>, val fps: Int, val face: Face? = null) {
    class Patch(val x: Int, val y: Int, val bmp: Bitmap)
    class Brow(val x: Int, val y: Int, val dir: Int, val bmp: Bitmap)
    class Face(val eyes: List<FloatArray>, val cheeks: List<FloatArray>, val head: FloatArray, val lid: Int, val lash: Int, val brows: List<Brow>, val bubble: PointF?)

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
                val face = j.optJSONObject("face")?.let { f ->
                    fun arrs(k: String) = f.optJSONArray(k)?.let { a -> List(a.length()) { i -> a.getJSONArray(i).let { e -> FloatArray(e.length()) { n -> e.getDouble(n).toFloat() } } } } ?: emptyList()
                    val hd = f.optJSONArray("head")?.let { e -> FloatArray(e.length()) { n -> e.getDouble(n).toFloat() } } ?: floatArrayOf(j.getInt("w") / 2f, j.getInt("h") / 3f, j.getInt("w") / 3f, j.getInt("h") / 4f)
                    val bj = f.optJSONArray("brows")
                    val brows = if (bj == null) emptyList() else List(bj.length()) { i -> bj.getJSONObject(i).let { b -> Toon.Brow(b.getInt("x"), b.getInt("y"), b.optInt("in", 1), bmp(b.getString("f"))) } }
                    val bb = f.optJSONArray("bubble")?.let { PointF(it.getDouble(0).toFloat(), it.getDouble(1).toFloat()) }
                    Toon.Face(arrs("eyes"), arrs("cheeks"), hd, Color.parseColor(f.optString("lid", "#F5D5C0")), Color.parseColor(f.optString("lash", "#3A2018")), brows, bb)
                }
                Toon(j.getInt("w"), j.getInt("h"), bmp(j.getString("base")), fr, tr, j.optInt("fps", 30), face).also { cache.clear(); cache[id] = it }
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
    private var st = "idle"; private var lastState = ""
    private var nextAt = 0L; private var blinkAt = 0L; private var actAt = 0L
    private var style = 0; private var styleUntil = 0L
    private var act = ""; private var lastAct = ""; private var actT0 = 0L; private var actDur = 1L
    private var energy = 0f; private var tilt = 0f; private var lean = 0f; private var sway = 0f; private var glow = 0f
    private val t0 = System.currentTimeMillis(); private var last = t0
    private val step = 1000L / toon.fps
    private val star = Path()
    private var md = ""; private var mdraw = ""; private var moodSeen = 0L; private var moodT0 = 0L; private var moodUntil = 0L; private var mk = 0f; private var bubK = 0f; private var bubEmo = ""
    private val fp = Paint(Paint.ANTI_ALIAS_FLAG)
    private val clr = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
    private val atop = PorterDuffXfermode(PorterDuff.Mode.SRC_ATOP)
    private val emo = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val bubP = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val clip = Path(); private val lidP = Path(); private val edgeP = Path()
    private fun moodLen(m: String) = when (m) { "angry" -> 5500L; "shy" -> 4500L; "happy" -> 4000L; "sad" -> 5500L; "surprised" -> 2800L; "bored" -> 8000L; "love" -> 4500L; else -> 3500L }
    private fun moodEmoji(m: String) = when (m) { "angry" -> "😠"; "shy" -> "😳"; "happy" -> "😄"; "sad" -> "😢"; "surprised" -> "😮"; "bored" -> "🥱"; "love" -> "😍"; else -> "" }
    private fun moodMouth(): String? = if (md.isEmpty()) null else when (md) {
        "angry", "sad" -> pick("frown", "closed").firstOrNull(); "bored" -> pick("flat", "closed").firstOrNull(); "surprised" -> pick("oh").firstOrNull()
        "happy", "love" -> pick("wide", "open").firstOrNull(); "shy" -> pick("closed").firstOrNull(); else -> null }

    init { blinkAt = t0 + 1800; actAt = t0 + 4500; startAct("hop", t0) }

    private fun rnd(a: Long, b: Long) = a + (Math.random() * (b - a)).toLong()
    private fun rf() = Math.random().toFloat()
    private fun go(k: String, per: Long, hold: Long) {
        val from = q.lastOrNull()?.first ?: cur
        val p = toon.path(from, k)
        p.forEachIndexed { i, f -> q.addLast(f to if (i == p.lastIndex) per + hold else per) }
        if (p.isEmpty() && hold > 0) q.addLast(from to hold)
    }
    private var lvMax = 0.2f; private var liveAt = 0L; private var lastOpen = ""; private var syl = 0; private var pauseAt = 9; private var lastPlay = 0L
    private fun say(k: String, hold: Long) {
        val from = q.lastOrNull()?.first ?: cur
        val p = toon.path(from, k)
        if (p.size >= 3 && "base" !in p.dropLast(1)) q.addLast(p[p.size / 2 - (if (p.size % 2 == 0) 1 else 0)] to 34L)
        q.addLast(k to hold)
    }
    private fun pick(vararg ks: String) = ks.filter { toon.has(it) }
    private fun startAct(a: String, now: Long) {
        act = a; lastAct = a; actT0 = now
        actDur = when (a) { "hop" -> 900; "spin" -> 1400; "wiggle" -> 900; "nod" -> 1000; "lookl", "lookr" -> 1800; "tiltl", "tiltr" -> 1700; "happy" -> 1500; "peek" -> 1300; "yawn" -> 1900; else -> 1000 }
    }
    private fun energyOf(k: String) = when (k) { "closed" -> 0.08f; "half" -> 0.4f; "oh" -> 0.6f; "open" -> 0.78f; "wide", "base" -> 1f; else -> if (k.endsWith("#0")) 0.3f else 0.55f }

    private fun mouthFor(lv: Float): List<String> = when {
        lv < 0.13f -> pick("closed")
        lv < 0.38f -> pick("half", "closed", "oh")
        lv < 0.68f -> pick("open", "oh", "half")
        else -> pick("wide", "base", "open")
    }.ifEmpty { pick("open", "closed", "base") }

    private fun synth(): Float {
        val gap = when (style) { 0 -> 0.14; 1 -> 0.08; else -> 0.1 }
        if (Math.random() < gap) return 0.04f
        return when (style) { 0 -> 0.18f + rf() * 0.45f; 1 -> 0.3f + rf() * 0.7f; else -> if (cur == "closed" || cur == "half") 0.6f + rf() * 0.4f else rf() * 0.4f }
    }

    private fun plan(now: Long) {
        when (st) {
            "speaking" -> {
                if (now > styleUntil) { style = (0..2).random(); styleUntil = now + rnd(1500, 3600) }
                val fresh = now - Voice.levelAt < 250
                val lv = if (fresh) Voice.level else 0f
                if (lv > lvMax) lvMax = lv else lvMax = max(0.2f, lvMax - 0.004f)
                if (fresh && lv > 0.22f) liveAt = now
                val live = now - liveAt < 1200
                val shut = cur == "closed" || cur == "half" || cur == "blink"
                if (shut) {
                    val rel = if (live) lv / lvMax else -1f
                    val ks = when {
                        rel in 0f..0.18f -> pick("closed")
                        rel in 0.18f..0.5f -> pick("oh", "half", "open")
                        rel > 0.5f -> pick("open", "base", "wide", "oh")
                        style == 0 -> pick("open", "open", "oh", "base")
                        style == 1 -> pick("open", "oh", "half", "open")
                        else -> pick("base", "wide", "open", "oh", "open")
                    }.ifEmpty { pick("open", "base") }
                    var n = ks.random(); if (n == lastOpen && ks.size > 1) n = (ks - lastOpen).random()
                    if (n != "closed") lastOpen = n
                    say(n, when (style) { 0 -> rnd(105, 165); 1 -> rnd(75, 120); else -> rnd(125, 215) })
                } else {
                    syl++
                    if (syl >= pauseAt && !live) { syl = 0; pauseAt = rnd(7, 14).toInt(); say(pick("closed").firstOrNull() ?: "base", rnd(150, 240)) }
                    else say(if (Math.random() < 0.3) pick("half", "closed").firstOrNull() ?: "base" else pick("closed").firstOrNull() ?: "base", rnd(45, 85))
                }
            }
            "thinking" -> {
                if (now > blinkAt && toon.has("blink")) { blinkAt = now + rnd(2600, 4800); go("blink", step, 60); go("closed", step, 0); return }
                val ks = pick("closed", "closed", "oh", "half")
                if (ks.isEmpty()) { q.addLast(cur to 300); return }
                go(ks.random(), step * 2, rnd(500, 1100))
            }
            else -> {
                val rest = moodMouth() ?: "base"
                if (md.isNotEmpty() && rest != "base") { if (cur != rest) { go(rest, step * 2, 0); return }; q.addLast(rest to 120); return }
                if (now > blinkAt && toon.has("blink")) {
                    blinkAt = now + rnd(2000, 4800)
                    go("blink", step, 55); go("base", step, 0)
                    if (Math.random() < 0.2) { go("blink", step, 45); go("base", step, 0) }
                    return
                }
                if ((st == "idle" || st == "listening") && act.isEmpty() && md.isEmpty() && now > actAt) {
                    actAt = now + rnd(4400, 5600)
                    val pool = if (st == "listening") listOf("tiltl", "tiltr", "nod", "lookl", "lookr", "peek")
                        else listOf("hop", "wiggle", "lookl", "lookr", "tiltl", "tiltr", "nod", "happy", "peek", "yawn", "spin", "hop", "happy")
                    val a = (pool - lastAct).random()
                    startAct(a, now)
                    when (a) {
                        "yawn" -> { if (toon.has("oh")) { go(pick("half").firstOrNull() ?: "oh", step * 2, 150); go("oh", step * 3, 900); go(pick("closed").firstOrNull() ?: "base", step * 2, 250); if (toon.has("blink")) { go("blink", step, 80); } }; go("base", step * 2, 0) }
                        "happy" -> { go(pick("wide", "open").firstOrNull() ?: "base", step * 2, 700); go("base", step * 2, 0) }
                        "peek" -> { if (toon.has("oh")) { go("oh", step * 2, 600); go("base", step * 2, 0) } }
                    }
                    return
                }
                if (cur != "base") { go("base", step * 2, 0); return }
                q.addLast("base" to 120)
            }
        }
    }

    private var aTy = 0f; private var aRz = 0f; private var aRy = 0f; private var aRx = 0f; private var aSx = 1f; private var aSy = 1f; private var aLift = 0f
    private fun bell(p: Float, a: Float = 0.22f): Float { val x = when { p < a -> p / a; p > 1 - a -> (1 - p) / a; else -> 1f }; return x * x * (3 - 2 * x) }
    private fun ease(p: Float) = if (p < 0.5f) 4 * p * p * p else 1 - (-2 * p + 2).pow(3) / 2
    private fun actT(now: Long) {
        aTy = 0f; aRz = 0f; aRy = 0f; aRx = 0f; aSx = 1f; aSy = 1f; aLift = 0f
        if (act.isEmpty()) return
        val p = ((now - actT0).toFloat() / actDur).coerceIn(0f, 1f)
        val pi = PI.toFloat()
        when (act) {
            "hop" -> when {
                p < 0.18f -> { val k = sin(p / 0.18f * pi / 2); aSy = 1 - 0.1f * k; aSx = 1 + 0.07f * k }
                p < 0.72f -> { val k = (p - 0.18f) / 0.54f; aLift = sin(k * pi); aTy = -16 * d * aLift; aSy = 1 + 0.06f * sin(k * pi * 0.5f + pi / 2).coerceAtLeast(0f); aSx = 2 - aSy }
                else -> { val k = (p - 0.72f) / 0.28f; val sq = sin(k * pi) * (1 - k); aSy = 1 - 0.09f * sq; aSx = 1 + 0.06f * sq }
            }
            "wiggle" -> aRz = sin(p * pi * 6) * 9 * (1 - p)
            "nod" -> { aRx = sin(p * pi * 4) * 12 * (1 - p); aTy = sin(p * pi * 4).absoluteValue * 2.5f * d * (1 - p) }
            "lookl" -> { aRy = -30 * bell(p); aRz = -3 * bell(p) }
            "lookr" -> { aRy = 30 * bell(p); aRz = 3 * bell(p) }
            "tiltl" -> aRz = -11 * bell(p, 0.25f)
            "tiltr" -> aRz = 11 * bell(p, 0.25f)
            "happy" -> { val b = sin(p * pi * 3).absoluteValue * (1 - p * 0.6f); aLift = b * 0.6f; aTy = -10 * d * b; aRz = sin(p * pi * 3) * 5 }
            "peek" -> { val k = bell(p, 0.3f); aSx = 1 + 0.12f * k; aSy = aSx; aRx = -8 * k }
            "yawn" -> { val k = bell(p, 0.3f); aSy = 1 + 0.08f * k; aSx = 1 - 0.04f * k; aRx = -10 * k; aRz = sin(p * pi * 2) * 3 * k }
            "spin" -> { aRy = 360 * ease(p); aLift = sin(p * pi) * 0.5f; aTy = -8 * d * sin(p * pi) }
        }
    }

    private fun sparkle(cv: Canvas, x: Float, y: Float, r: Float, col: Int) {
        star.reset(); star.moveTo(x, y - r); star.quadTo(x, y, x + r, y); star.quadTo(x, y, x, y + r); star.quadTo(x, y, x - r, y); star.quadTo(x, y, x, y - r); star.close()
        pp.color = col; cv.drawPath(star, pp)
    }

    private var moodDrawn = false

    private fun moodBuf(now: Long) {
        val f = toon.face ?: return
        val m = mdraw; val k = mk; val t = (now - t0) / 1000f
        if (f.brows.isNotEmpty() && (m == "angry" || m == "sad" || m == "surprised")) for (b in f.brows) {
            val rot = (if (m == "angry") 22f else if (m == "sad") -16f else 0f) * k * b.dir
            val dy = (if (m == "angry") 7f else if (m == "sad") 2f else -9f) * k
            bc.drawRect(b.x.toFloat(), b.y.toFloat(), (b.x + b.bmp.width).toFloat(), (b.y + b.bmp.height).toFloat(), clr)
            bc.save(); bc.rotate(rot, b.x + b.bmp.width / 2f, b.y + b.bmp.height / 2f + dy); bc.drawBitmap(b.bmp, b.x.toFloat(), b.y + dy, null); bc.restore()
        }
        val lm = when (m) { "angry" -> 1; "bored" -> 2; "sad" -> 3; "happy", "love", "shy" -> 4; else -> 0 }
        if (lm != 0) for (e in f.eyes) {
            if (e.size < 4) continue
            val ex = e[0]; val ey = e[1]; val rx = e[2]; val ry = e[3]
            val inn = if (f.head[0] > ex) 1f else -1f
            val o = ex - inn * rx * 1.15f; val i = ex + inn * rx * 1.15f
            clip.reset(); clip.addOval(RectF(ex - rx * 1.05f, ey - ry * 1.05f, ex + rx * 1.05f, ey + ry * 1.05f), Path.Direction.CW)
            lidP.reset(); edgeP.reset()
            val top = ey - ry * 1.2f; val bot = ey + ry * 1.2f
            when (lm) {
                1, 3 -> {
                    val yo = ey - ry + ry * (if (lm == 1) 0.25f else 0.7f) * k; val yi = ey - ry + ry * (if (lm == 1) 0.95f else 0.2f) * k
                    lidP.moveTo(o, top); lidP.lineTo(i, top); lidP.lineTo(i, yi); lidP.lineTo(o, yo); lidP.close()
                    edgeP.moveTo(o, yo); edgeP.lineTo(i, yi)
                }
                2 -> {
                    val y = ey - ry + ry * 1.05f * k
                    lidP.moveTo(o, top); lidP.lineTo(i, top); lidP.lineTo(i, y); lidP.quadTo(ex, y + ry * 0.12f * k, o, y); lidP.close()
                    edgeP.moveTo(o, y); edgeP.quadTo(ex, y + ry * 0.12f * k, i, y)
                }
                else -> {
                    val y = ey + ry - ry * 0.75f * k
                    lidP.moveTo(o, bot); lidP.lineTo(o, y + ry * 0.35f * k); lidP.quadTo(ex, y - ry * 0.4f * k, i, y + ry * 0.35f * k); lidP.lineTo(i, bot); lidP.close()
                    edgeP.moveTo(o, y + ry * 0.35f * k); edgeP.quadTo(ex, y - ry * 0.4f * k, i, y + ry * 0.35f * k)
                }
            }
            bc.save(); bc.clipPath(clip)
            fp.style = Paint.Style.FILL; fp.color = f.lid; fp.alpha = (255 * k.coerceIn(0f, 1f)).toInt(); bc.drawPath(lidP, fp)
            fp.style = Paint.Style.STROKE; fp.strokeWidth = ry * 0.09f; fp.strokeCap = Paint.Cap.ROUND; fp.color = f.lash; fp.alpha = (255 * k).toInt(); bc.drawPath(edgeP, fp)
            bc.restore(); fp.alpha = 255; fp.style = Paint.Style.FILL
        }
        if (m == "angry" || m == "sad") {
            val hx = f.head[0]; val hy = f.head[1] - f.head[3] * 0.35f; val r = max(f.head[2], f.head[3]) * 1.1f
            val a = ((if (m == "angry") 165f * (0.82f + 0.18f * sin(t * 6f)) else 80f) * k).toInt().coerceIn(0, 255)
            val col = if (m == "angry") 0xFF1A1A else 0x3A6BFF
            fp.shader = RadialGradient(hx, hy, r, intArrayOf((a shl 24) or col, ((a * 0.55f).toInt() shl 24) or col, 0), floatArrayOf(0f, 0.6f, 1f), Shader.TileMode.CLAMP)
            fp.xfermode = atop; bc.drawRect(0f, 0f, toon.w.toFloat(), toon.h.toFloat(), fp); fp.xfermode = null; fp.shader = null
        }
        val blush = (when (m) { "shy" -> 1f; "love" -> 0.85f; "happy" -> 0.4f; else -> 0f }) * k
        if (blush > 0.01f) for (c in f.cheeks) {
            if (c.size < 3) continue
            val r = c[2] * 1.6f
            fp.shader = RadialGradient(c[0], c[1], r, intArrayOf(((210 * blush).toInt() shl 24) or 0xFF2E50, ((120 * blush).toInt() shl 24) or 0xFF3C5A, 0), floatArrayOf(0f, 0.5f, 1f), Shader.TileMode.CLAMP)
            fp.xfermode = atop; bc.drawCircle(c[0], c[1], r, fp); fp.xfermode = null; fp.shader = null
            if (m == "shy") {
                fp.style = Paint.Style.STROKE; fp.strokeWidth = c[2] * 0.12f; fp.strokeCap = Paint.Cap.ROUND; fp.color = Color.argb((200 * blush).toInt(), 0xD8, 0x20, 0x48)
                for (n in -1..1) { val x = c[0] + n * c[2] * 0.45f; bc.drawLine(x + c[2] * 0.12f, c[1] - c[2] * 0.3f, x - c[2] * 0.12f, c[1] + c[2] * 0.3f, fp) }
                fp.style = Paint.Style.FILL
            }
        }
        if (m == "sad" && k > 0.3f) for (e in f.eyes) {
            if (e.size < 4) continue
            val inn = if (f.head[0] > e[0]) 1f else -1f
            for (n in 0..1) {
                val ph = (t * 0.8f + n * 0.5f) % 1f
                val x = e[0] - inn * e[2] * 0.55f; val y = e[1] + e[3] * 0.7f + ph * e[3] * 1.4f; val r = e[2] * 0.13f
                fp.color = Color.argb((k * (1 - ph) * 230).toInt(), 0x78, 0xC4, 0xFF)
                star.reset(); star.moveTo(x, y - r * 2.2f); star.quadTo(x + r * 1.1f, y - r * 0.4f, x + r, y); star.arcTo(RectF(x - r, y - r, x + r, y + r), 0f, 180f); star.quadTo(x - r * 1.1f, y - r * 0.4f, x, y - r * 2.2f); star.close()
                bc.drawPath(star, fp)
            }
        }
    }

    private fun moodPose(now: Long) {
        if (mk < 0.005f) return
        val k = mk; val p = (now - moodT0) / 1000f; val t = (now - t0) / 1000f
        when (mdraw) {
            "angry" -> { aRz += sin(t * 38f) * 2.4f * k * (if (p < 1.2f) 1f else 0.35f); aSx *= 1 + 0.03f * k; aSy *= 1 - 0.02f * k }
            "shy" -> { aRx += 10 * k; aRz += -7 * k; aSx *= 1 - 0.05f * k; aSy *= 1 - 0.05f * k; aTy += 3 * d * k }
            "sad" -> { aRx += 12 * k; aTy += 5 * d * k; aSy *= 1 - 0.03f * k }
            "surprised" -> { val j = if (p < 0.4f) sin(p / 0.4f * PI.toFloat()) else 0f; aTy -= 12 * d * j; aSx *= 1 + 0.06f * k; aSy *= 1 + 0.06f * k }
            "happy", "love" -> { val b = abs(sin(t * 5f)); aTy -= 4 * d * b * k; aRz += sin(t * 5f) * 3 * k }
            "bored" -> { aRz += sin(t * 0.9f) * 5 * k; aTy += 4 * d * k; aRx += 6 * k }
        }
    }

    private fun bubble(cv: Canvas, w: Float, h: Float, cx: Float, top: Float, dw: Float, dh: Float, s: Float, bottom: Float, off: Float, t: Float) {
        val k = bubK; val pop = if (k < 1f) (1 + 0.25f * sin(k * PI.toFloat())) * k else 1f
        val R = 17 * d * pop
        val anchor = toon.face?.bubble
        var bx = if (anchor != null) cx - dw / 2 + anchor.x * s else cx + dw * 0.36f
        var by = (if (anchor != null) bottom - dh + anchor.y * s else top) + off + sin(t * 2f) * 2 * d - R * 0.4f
        bx = bx.coerceIn(R + 3 * d, w - R - 3 * d); by = by.coerceIn(R + 3 * d, h - R - 3 * d)
        val al = (k * 245).toInt().coerceIn(0, 255)
        bubP.alpha = al; bubP.setShadowLayer(4 * d, 0f, 1.5f * d, Color.argb(al / 3, 0, 0, 0))
        val hx = cx + (bx - cx) * 0.25f; val hy = top + dh * 0.05f
        cv.drawCircle(hx + (bx - hx) * 0.35f, hy + (by - hy) * 0.35f, 2.6f * d * pop, bubP)
        cv.drawCircle(hx + (bx - hx) * 0.62f, hy + (by - hy) * 0.62f, 4.2f * d * pop, bubP)
        cv.drawCircle(bx - R * 0.55f, by + R * 0.15f, R * 0.7f, bubP); cv.drawCircle(bx + R * 0.55f, by + R * 0.1f, R * 0.72f, bubP); cv.drawCircle(bx, by - R * 0.25f, R * 0.85f, bubP)
        bubP.clearShadowLayer()
        cv.drawCircle(bx - R * 0.55f, by + R * 0.15f, R * 0.7f, bubP); cv.drawCircle(bx + R * 0.55f, by + R * 0.1f, R * 0.72f, bubP); cv.drawCircle(bx, by - R * 0.25f, R * 0.85f, bubP)
        emo.textSize = R * 1.05f; emo.alpha = al
        cv.drawText(bubEmo, bx, by + emo.textSize * 0.32f, emo)
    }

    override fun onDraw(cv: Canvas) {
        val now = System.currentTimeMillis()
        val dt = (now - last).coerceIn(0, 100) / 1000f; last = now
        if (Voice.playing) lastPlay = now
        st = if (Voice.playing || state == "speaking" && now - lastPlay < 900) "speaking" else if (state == "speaking") "pause" else state
        if (st != lastState) {
            val prev = lastState; lastState = st
            q.clear(); nextAt = 0
            if (prev == "speaking") go(pick("closed").firstOrNull() ?: "base", step, 60)
            if (st == "speaking" || st == "thinking") act = ""
            if (st == "idle" || st == "listening") actAt = now + rnd(3000, 4500)
        }
        if (moodAt != moodSeen) { moodSeen = moodAt; md = mood; mdraw = md; moodT0 = now; moodUntil = now + moodLen(md); act = ""; if (st != "speaking") { q.clear(); nextAt = 0 } }
        if (md.isNotEmpty() && now > moodUntil) { md = ""; if (st != "speaking") { q.clear(); nextAt = 0 } }
        mk += ((if (md.isNotEmpty()) 1f else 0f) - mk) * (1 - exp(-dt / 0.16f))
        if (act.isNotEmpty() && now - actT0 > actDur) act = ""
        if (now >= nextAt) {
            if (q.isEmpty()) plan(now)
            q.removeFirstOrNull()?.let { (f, dur) -> cur = f; nextAt = now + dur }
        }
        if (shown != cur || mk > 0.004f || moodDrawn) {
            shown = cur
            bc.drawColor(0, PorterDuff.Mode.CLEAR); bc.drawBitmap(toon.base, 0f, 0f, null)
            toon.frames[cur]?.let { bc.drawBitmap(it.bmp, it.x.toFloat(), it.y.toFloat(), src) }
            moodDrawn = mk > 0.004f
            if (moodDrawn) moodBuf(now)
        }
        val t = (now - t0) / 1000f
        val k = 1 - exp(-dt / 0.28f)
        val eT = if (st == "speaking") energyOf(cur) else 0f
        energy += (eT - energy) * (1 - exp(-dt / 0.07f))
        val tiltT = when (st) { "listening" -> sin(t * 0.9f) * 6; "thinking" -> sin(t * 0.7f) * 7; "speaking" -> sin(t * 1.6f) * (2f + style * 1.5f); else -> sin(t * 0.5f) * 1.5f }
        val leanT = when (st) { "listening" -> 9f; "thinking" -> -7f; "speaking" -> energy * 5; else -> 0f }
        val swayT = when (st) { "thinking" -> sin(t * 1.25f) * 16; "listening" -> sin(t * 0.6f) * 5; else -> sin(t * 0.8f) * 6 }
        val glowT = when (st) { "listening" -> 1f; "speaking" -> 0.5f + energy * 0.5f; "thinking" -> 0.8f; else -> 0f }
        tilt += (tiltT - tilt) * k; lean += (leanT - lean) * k; sway += (swayT - sway) * k; glow += (glowT - glow) * (1 - exp(-dt / 0.2f))
        actT(now)
        moodPose(now)

        val w = width.toFloat(); val h = height.toFloat()
        val s = min(w * 0.88f / toon.w, h * 0.72f / toon.h)
        val dw = toon.w * s; val dh = toon.h * s
        val cx = w / 2; val bottom = h / 2 + dh / 2 + 6 * d; val cy = bottom - dh / 2
        val bob = sin(t * (if (st == "listening") 1.5f else 2.1f)) * 3f * d - energy * 3.5f * d
        val pi = PI.toFloat()

        if (glow > 0.01f) {
            val gr = max(dw, dh) * 0.62f
            when (st) {
                "listening" -> {
                    pp.style = Paint.Style.STROKE; pp.strokeWidth = 2.2f * d
                    for (i in 0..2) {
                        val ph = (t * 0.7f + i / 3f) % 1f
                        pp.color = Color.argb((glow * (1 - ph) * 170).toInt(), 0x5E, 0xA8, 0xFF)
                        cv.drawOval(RectF(cx - gr * (0.55f + 0.5f * ph), cy - gr * (0.38f + 0.35f * ph), cx + gr * (0.55f + 0.5f * ph), cy + gr * (0.38f + 0.35f * ph)), pp)
                    }
                    pp.style = Paint.Style.FILL
                }
                else -> {
                    val c1 = if (st == "thinking") 0x8B5CF6 else 0x4285F4
                    pp.shader = RadialGradient(cx, cy, gr, intArrayOf(((glow * 110).toInt() shl 24) or c1, ((glow * 40).toInt() shl 24) or c1, 0), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP)
                    cv.drawCircle(cx, cy, gr, pp); pp.shader = null
                }
            }
        }
        val lift = aLift
        val sh = (1f - (bob / (3f * d) + 1) * 0.05f) * (1 - lift * 0.35f)
        pp.color = Color.argb((0x38 * (1 - lift * 0.5f)).toInt(), 0, 0, 0)
        cv.drawOval(RectF(cx - dw * 0.3f * sh, bottom - 3.5f * d, cx + dw * 0.3f * sh, bottom + 3.5f * d), pp)

        cam.save()
        cam.rotateY(sway * 0.6f + aRy); cam.rotateX(lean + aRx + sin(t * 0.6f) * 2f); cam.getMatrix(mx); cam.restore()
        mx.preTranslate(-cx, -cy); mx.postTranslate(cx, cy)
        cv.save()
        cv.translate(0f, bob + aTy)
        cv.concat(mx)
        cv.rotate(tilt + aRz, cx, bottom)
        val br = 1f + 0.012f * sin(t * 2.4f) + energy * 0.02f
        cv.scale(aSx / br, aSy * br, cx, bottom)
        cv.drawBitmap(buf, null, RectF(cx - dw / 2, bottom - dh, cx + dw / 2, bottom), bp)
        cv.restore()

        val top = bottom - dh + aTy + bob
        val want = if (mk > 0.05f && md.isNotEmpty()) moodEmoji(md) else if (st == "thinking") "🤔" else ""
        if (want.isNotEmpty() && want != bubEmo) { if (bubK < 0.2f || bubEmo.isEmpty()) bubEmo = want else bubK -= dt * 8 }
        bubK = (bubK + (if (want.isNotEmpty() && want == bubEmo) dt else -dt) * 4.5f).coerceIn(0f, 1f)
        if (bubK < 0.01f && want.isEmpty()) bubEmo = ""
        if (bubK > 0.01f && bubEmo.isNotEmpty()) bubble(cv, w, h, cx, top, dw, dh, s, bottom, bob + aTy, t)
        if (mk > 0.05f && mdraw == "angry") for (i in 0..1) {
            val ph = (t * 1.3f + i * 0.5f) % 1f; val sx2 = cx + (if (i == 0) -1 else 1) * dw * 0.26f
            pp.color = Color.argb((mk * (1 - ph) * 150).toInt(), 0xEE, 0xEE, 0xEE)
            cv.drawCircle(sx2 + sin(ph * 6f) * 3 * d, top + dh * 0.12f - ph * 26 * d, (3 + ph * 6) * d, pp)
        }
        if (act == "happy" || act == "hop" && now - actT0 < 500) {
            val p = ((now - actT0).toFloat() / actDur).coerceIn(0f, 1f)
            for (i in 0..3) {
                val a = i * 1.7f + 0.6f
                val rr = dw * (0.42f + 0.12f * p)
                val al = (sin(p * pi) * 230).toInt().coerceIn(0, 255)
                sparkle(cv, cx + cos(a) * rr, cy - abs(sin(a)) * dh * 0.55f - p * 6 * d, (3f + (i % 2) * 2f) * d * (0.6f + sin(p * pi + i)), Color.argb(al, 0xFF, 0xD5, 0x4F))
            }
        }
    }
}
