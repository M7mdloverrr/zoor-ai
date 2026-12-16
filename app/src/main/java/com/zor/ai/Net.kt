package com.zor.ai

import android.content.Context
import android.os.PowerManager
import android.util.Base64
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class Net(private val ctx: Context, private val emit: (String, JSONObject) -> Unit) {
    val client: OkHttpClient = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(180, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS).followRedirects(true).retryOnConnectionFailure(true).build()
    private val calls = ConcurrentHashMap<String, Call>()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()

    fun cancel(id: String) { cancelled.add(id); calls.remove(id)?.cancel() }

    private fun build(method: String, url: String, headers: JSONObject, body: String?): Request {
        val b = Request.Builder().url(url)
        var ct = "application/json"
        headers.keys().forEach { k -> val v = headers.getString(k); if (k.startsWith("x-zor-", true)) return@forEach; if (k.equals("content-type", true)) ct = v; b.header(k, v) }
        if (!headers.has("User-Agent")) b.header("User-Agent", "ZorAI/1.0 (Android)")
        val rb = when {
            body == null -> if (method == "GET" || method == "HEAD" || method == "DELETE") null else ByteArray(0).toRequestBody(ct.toMediaTypeOrNull())
            body.startsWith("b64:") -> Base64.decode(body.substring(4), Base64.DEFAULT).toRequestBody(ct.toMediaTypeOrNull())
            else -> body.toByteArray().toRequestBody(ct.toMediaTypeOrNull())
        }
        return b.method(method, rb).build()
    }

    /** mode: text | sse | b64 | file:<abs path> */
    fun request(id: String, method: String, url: String, headers: JSONObject, body: String?, mode: String) = thread {
        var last = System.currentTimeMillis(); var got = false; var stalled = false; var fin = false
        try {
            val call = client.newCall(build(method, url, headers, body)); calls[id] = call
            val firstMs = headers.optLong("x-zor-first", 0); val idleMs = headers.optLong("x-zor-idle", 0)
            // native stall guard: JS timers are throttled when the app is in the background
            if (firstMs > 0) thread(isDaemon = true) {
                while (!fin) {
                    Thread.sleep(500)
                    if (!fin && System.currentTimeMillis() - last > (if (got) idleMs else firstMs)) { stalled = true; call.cancel(); break }
                }
            }
            call.execute().use { r ->
                val st = r.code
                val hdr = JSONObject(); r.headers.names().forEach { hdr.put(it.lowercase(), r.header(it)) }
                when {
                    mode == "sse" && r.isSuccessful -> {
                        val src = r.body!!.source()
                        while (!src.exhausted()) {
                            val line = src.readUtf8Line() ?: break
                            if (line.isEmpty()) continue
                            if (!line.startsWith(":") && line.length > 12) { last = System.currentTimeMillis(); got = true }
                            emit("http", obj("id", id, "type", "line", "data", line))
                        }
                        emit("http", obj("id", id, "type", "done", "status", st, "headers", hdr))
                    }
                    mode.startsWith("file:") && r.isSuccessful -> {
                        val f = File(mode.substring(5)); f.parentFile?.mkdirs()
                        f.outputStream().use { o -> r.body!!.byteStream().copyTo(o) }
                        emit("http", obj("id", id, "type", "done", "status", st, "headers", hdr, "size", f.length()))
                    }
                    mode == "b64" -> emit("http", obj("id", id, "type", "done", "status", st, "headers", hdr, "body", Base64.encodeToString(r.body!!.bytes(), Base64.NO_WRAP)))
                    else -> emit("http", obj("id", id, "type", "done", "status", st, "headers", hdr, "body", r.body?.string() ?: ""))
                }
            }
        } catch (t: Throwable) {
            emit("http", obj("id", id, "type", "error", "error", if (cancelled.remove(id)) "cancelled" else if (stalled) "stalled" else (t.message ?: t.toString())))
        } finally { fin = true; calls.remove(id) }
    }

    fun download(id: String, url: String, dest: File, headers: JSONObject) = thread {
        val wl = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zor:dl")
        wl.acquire(6 * 3600_000L)
        Bg.hold(ctx, "dl:$id")
        cancelled.remove(id)
        val part = File(dest.path + ".part")
        var attempt = 0
        try {
            dest.parentFile?.mkdirs()
            while (true) {
                try {
                    val have = if (part.exists()) part.length() else 0L
                    val b = Request.Builder().url(url).header("User-Agent", "ZorAI/1.0")
                    headers.keys().forEach { k -> b.header(k, headers.getString(k)) }
                    if (have > 0) b.header("Range", "bytes=$have-")
                    val call = client.newCall(b.build()); calls[id] = call
                    call.execute().use { r ->
                        if (r.code == 416) { /* already complete */ }
                        else {
                            if (!r.isSuccessful) throw RuntimeException("HTTP ${r.code}")
                            val append = r.code == 206
                            val len = r.body!!.contentLength()
                            val total = if (len > 0) (if (append) have + len else len) else -1L
                            RandomAccessFile(part, "rw").use { raf ->
                                if (!append) raf.setLength(0)
                                raf.seek(if (append) have else 0)
                                var got = if (append) have else 0L
                                val buf = ByteArray(1 shl 16)
                                val ins = r.body!!.byteStream()
                                var last = 0L
                                while (true) {
                                    val n = ins.read(buf); if (n < 0) break
                                    raf.write(buf, 0, n); got += n
                                    val now = System.currentTimeMillis()
                                    if (now - last > 400) { last = now; emit("dl", obj("id", id, "type", "progress", "got", got, "total", total)) }
                                }
                            }
                        }
                    }
                    break
                } catch (t: Throwable) {
                    if (cancelled.contains(id)) throw t
                    if (++attempt > 8) throw t
                    Thread.sleep(2000L * attempt)
                }
            }
            if (dest.exists()) dest.delete()
            part.renameTo(dest)
            emit("dl", obj("id", id, "type", "done", "size", dest.length()))
        } catch (t: Throwable) {
            emit("dl", obj("id", id, "type", "error", "error", if (cancelled.remove(id)) "cancelled" else (t.message ?: t.toString())))
        } finally { calls.remove(id); if (wl.isHeld) wl.release(); Bg.release(ctx, "dl:$id") }
    }
}
