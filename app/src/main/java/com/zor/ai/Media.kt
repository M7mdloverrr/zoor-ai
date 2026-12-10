package com.zor.ai

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

class Media(private val ctx: Context, private val emit: (String, JSONObject) -> Unit) {

    fun saveToGallery(src: File, mime: String): Boolean = try {
        val video = mime.startsWith("video")
        if (Build.VERSION.SDK_INT >= 29) {
            val cv = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, src.name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, (if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES) + "/Al-Deiri")
            }
            val uri = ctx.contentResolver.insert(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv)!!
            ctx.contentResolver.openOutputStream(uri)!!.use { o -> src.inputStream().use { it.copyTo(o) } }
        } else {
            @Suppress("DEPRECATION") val dir = File(Environment.getExternalStoragePublicDirectory(if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES), "Zor AI")
            dir.mkdirs(); src.copyTo(File(dir, src.name), true)
        }
        true
    } catch (_: Throwable) { false }

    @Volatile private var sdProc: Process? = null

    /** Offline text-to-image with stable-diffusion.cpp (bundled as libsdcli.so). */
    fun localImage(id: String, model: File, prompt: String, neg: String, w: Int, h: Int, steps: Int, cfg: Double, seed: Long, fast: Boolean, out: File) = thread {
        try {
            require(model.exists()) { "model not downloaded" }
            sdProc?.destroy()
            val exe = File(ctx.applicationInfo.nativeLibraryDir, "libsdcli.so")
            require(exe.exists()) { "image engine missing" }
            out.parentFile?.mkdirs(); out.delete()
            val cores = Runtime.getRuntime().availableProcessors().coerceIn(2, 8)
            val cmd = mutableListOf(exe.path, "-m", model.path, "-p", prompt, "-W", "$w", "-H", "$h", "--steps", "$steps",
                "--cfg-scale", "$cfg", "-s", "$seed", "--sampling-method", "euler_a", "-t", "$cores", "-o", out.path)
            if (neg.isNotBlank()) cmd += listOf("-n", neg)
            if (fast) {
                val tae = File(ctx.filesDir, "sd/taesd.safetensors")
                if (!tae.exists()) { tae.parentFile?.mkdirs(); ctx.assets.open("sd/taesd.safetensors").use { i -> tae.outputStream().use { o -> i.copyTo(o) } } }
                cmd += listOf("--taesd", tae.path)
            }
            val p = ProcessBuilder(cmd).redirectErrorStream(true).directory(ctx.cacheDir).start()
            sdProc = p
            val tail = StringBuilder()
            val re = Regex("(\\d+)/(\\d+)\\s*-")
            val buf = StringBuilder()
            var last = -1
            p.inputStream.bufferedReader().use { r ->
                while (true) {
                    val c = r.read(); if (c < 0) break
                    if (c == '\r'.code || c == '\n'.code) {
                        val line = buf.toString(); buf.setLength(0)
                        if (line.isBlank()) continue
                        tail.append(line).append('\n'); if (tail.length > 4000) tail.delete(0, tail.length - 4000)
                        val m = re.findAll(line).lastOrNull()
                        if (m != null) {
                            val a = m.groupValues[1].toInt(); val b = m.groupValues[2].toInt().coerceAtLeast(1)
                            val pct = a * 100 / b
                            if (pct != last) { last = pct; emit("img", obj("id", id, "type", "progress", "step", a, "steps", b, "stage", if (b == steps) "denoise" else "load")) }
                        } else if (line.contains("sampling started")) emit("img", obj("id", id, "type", "progress", "stage", "sample"))
                        else if (line.contains("sample completed") || line.contains("decod", true)) emit("img", obj("id", id, "type", "progress", "stage", "decode"))
                    } else buf.append(c.toChar())
                }
            }
            val code = p.waitFor(); sdProc = null
            if (code == 0 && out.exists() && out.length() > 1000) emit("img", obj("id", id, "type", "done", "size", out.length()))
            else emit("img", obj("id", id, "type", "error", "error", if (code == 143 || code == 137) "cancelled" else tail.lines().filter { it.isNotBlank() }.takeLast(3).joinToString(" ").take(300).ifBlank { "exit $code" }))
        } catch (t: Throwable) {
            emit("img", obj("id", id, "type", "error", "error", t.message ?: t.toString()))
        }
    }
    fun localImageStop() { sdProc?.destroy() }

    /** Builds an MP4 from still images with slow zoom/pan and cross-fades (fully on-device). */
    fun makeVideo(id: String, images: List<File>, out: File, secsPer: Double, w: Int, h: Int) = thread {
        try {
            val fps = 30
            val bmps = images.mapNotNull { BitmapFactory.decodeFile(it.path) }
            require(bmps.isNotEmpty()) { "no images" }
            val fmt = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, w * h * 6)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            }
            val enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            enc.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val surface = enc.createInputSurface()
            enc.start()
            out.parentFile?.mkdirs()
            val mux = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            var track = -1
            var muxStarted = false
            var outFrames = 0L
            val info = MediaCodec.BufferInfo()
            fun drain(end: Boolean) {
                while (true) {
                    val idx = enc.dequeueOutputBuffer(info, if (end) 10_000 else 0)
                    if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) { if (!end) return else continue }
                    if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { track = mux.addTrack(enc.outputFormat); mux.start(); muxStarted = true; continue }
                    if (idx < 0) continue
                    val buf = enc.getOutputBuffer(idx)!!
                    if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                    if (info.size > 0 && muxStarted) {
                        info.presentationTimeUs = outFrames * 1_000_000L / fps; outFrames++
                        buf.position(info.offset); buf.limit(info.offset + info.size)
                        mux.writeSampleData(track, buf, info)
                    }
                    enc.releaseOutputBuffer(idx, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
            }
            val per = (secsPer * fps).toInt().coerceAtLeast(fps)
            val fade = (fps * 0.6).toInt()
            val total = per * bmps.size
            val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
            fun drawKb(c: Canvas, b: Bitmap, t: Float, idx: Int, alpha: Int) {
                val base = maxOf(w.toFloat() / b.width, h.toFloat() / b.height)
                val z = base * (1.0f + 0.12f * (if (idx % 2 == 0) t else 1 - t))
                val dx = (w - b.width * z) / 2 + (if (idx % 3 == 0) -1 else 1) * 0.04f * w * (t - 0.5f)
                val dy = (h - b.height * z) / 2
                val m = Matrix(); m.postScale(z, z); m.postTranslate(dx, dy)
                paint.alpha = alpha; c.drawBitmap(b, m, paint)
            }
            for (f in 0 until total) {
                val i = f / per; val local = f % per
                val c = surface.lockHardwareCanvas()
                c.drawColor(Color.BLACK)
                drawKb(c, bmps[i], local / per.toFloat(), i, 255)
                if (i + 1 < bmps.size && local > per - fade) {
                    val a = ((local - (per - fade)) * 255f / fade).toInt().coerceIn(0, 255)
                    drawKb(c, bmps[i + 1], 0f, i + 1, a)
                }
                surface.unlockCanvasAndPost(c)
                drain(false)
                if (f % 15 == 0) emit("vid", obj("id", id, "type", "progress", "pct", f * 100 / total))
            }
            enc.signalEndOfInputStream()
            drain(true)
            enc.stop(); enc.release(); surface.release()
            if (muxStarted) mux.stop()
            mux.release()
            emit("vid", obj("id", id, "type", "done", "size", out.length()))
        } catch (t: Throwable) {
            emit("vid", obj("id", id, "type", "error", "error", t.message ?: t.toString()))
        }
    }
}
