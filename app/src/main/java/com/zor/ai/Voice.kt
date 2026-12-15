package com.zor.ai

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class Voice(private val ctx: Context, private val emit: (String, JSONObject) -> Unit) {
    companion object { @Volatile var level = 0f; @Volatile var levelAt = 0L; @Volatile var playing = false }
    private var sr: SpeechRecognizer? = null
    private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()

    // ---------- speech to text ----------
    private fun recognizer(): android.content.ComponentName? = try {
        val def = android.provider.Settings.Secure.getString(ctx.contentResolver, "voice_recognition_service")?.let { android.content.ComponentName.unflattenFromString(it) }
        if (def != null && def.packageName != ctx.packageName) null else {
            val l = ctx.packageManager.queryIntentServices(android.content.Intent(android.speech.RecognitionService.SERVICE_INTERFACE), 0).map { it.serviceInfo }.filter { it.packageName != ctx.packageName }
            val pref = listOf("com.google.android.tts", "com.google.android.as", "com.google.android.googlequicksearchbox", "com.samsung.android.bixby.agent")
            (l.sortedBy { s -> pref.indexOf(s.packageName).let { if (it < 0) 99 else it } }.firstOrNull())?.let { android.content.ComponentName(it.packageName, it.name) }
        }
    } catch (_: Throwable) { null }

    fun sttStart(lang: String, offline: Boolean) {
        sttStop()
        val r = if (offline && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx))
            SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx) else recognizer()?.let { SpeechRecognizer.createSpeechRecognizer(ctx, it) } ?: SpeechRecognizer.createSpeechRecognizer(ctx)
        sr = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(p: Bundle?) { emit("stt", obj("type", "ready")) }
            override fun onBeginningOfSpeech() { emit("stt", obj("type", "begin")) }
            override fun onRmsChanged(v: Float) { emit("stt", obj("type", "rms", "v", v.toDouble())) }
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() { emit("stt", obj("type", "end")) }
            override fun onError(e: Int) { emit("stt", obj("type", "error", "code", e)) }
            override fun onResults(b: Bundle) { emit("stt", obj("type", "final", "text", b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")) }
            override fun onPartialResults(b: Bundle) { emit("stt", obj("type", "partial", "text", b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")) }
            override fun onEvent(t: Int, b: Bundle?) {}
        })
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, offline)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 850L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 600L)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        try { r.startListening(i) } catch (t: Throwable) { emit("stt", obj("type", "error", "code", -1)) }
    }

    fun sttStop() { try { sr?.destroy() } catch (_: Throwable) {}; sr = null }

    // ---------- text to speech ----------
    private class Item(val gen: Int, val id: String, val file: File?, val text: String, val lang: String, val rate: Int)
    @Volatile private var gen = 0
    private val synth = Executors.newFixedThreadPool(3)
    private val queue = LinkedBlockingQueue<java.util.concurrent.Future<Item?>>()
    private var mp: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    @Volatile private var pending = 0

    init {
        thread(isDaemon = true, name = "zor-player") {
            while (true) {
                val it = try { queue.take().get() } catch (_: Throwable) { null }
                if (it == null || it.gen != gen) { done(); continue }
                emit("tts", obj("id", it.id, "type", "start"))
                if (it.file != null) playFile(it.file) else playSystem(it)
                emit("tts", obj("id", it.id, "type", "end"))
                done()
            }
        }
    }

    private fun done() { synchronized(this) { pending--; if (pending <= 0) { pending = 0; emit("tts", obj("type", "idle")) } } }

    fun speak(id: String, text: String, voice: String, rate: Int, engine: String, online: Boolean) {
        val g = gen
        synchronized(this) { pending++ }
        queue.put(synth.submit<Item?> {
            if (g != gen) return@submit null
            val clean = text.replace(Regex("https?://\\S+"), " ").replace(Regex("[\\x{1F000}-\\x{1FAFF}\\x{2600}-\\x{27BF}\\x{FE0F}\\x{200D}]"), " ")
                .replace(Regex("[*_#`>|~\\[\\]{}]"), " ").replace(Regex("[\\u064B-\\u0652\\u0670\\u0640]"), "").replace(Regex("\\s+"), " ").trim()
            if (clean.isEmpty()) return@submit null
            val arabic = clean.any { it in '\u0600'..'\u06FF' }
            val lang = if (arabic) "ar" else voice.take(2)
            var f: File? = null
            val useG = online && gKey.isNotBlank() && System.currentTimeMillis() > gCool && (engine == "gemini" || engine == "auto")
            if (useG && System.currentTimeMillis() > gSlow) { val t0 = System.currentTimeMillis(); f = try { gemini(clean) } catch (t: Throwable) { gCool = System.currentTimeMillis() + 600_000; null }; if (f != null && System.currentTimeMillis() - t0 > 4000) gSlow = System.currentTimeMillis() + 300_000 }
            if (f == null && engine != "system" && online) f = try { edge(clean, voice, rate) } catch (t: Throwable) { try { Thread.sleep(400); edge(clean, voice, rate) } catch (_: Throwable) { null } }
            if (g != gen) null else Item(g, id, f, clean, lang, rate)
        })
    }

    fun stop() {
        gen++
        queue.clear()
        try { mp?.stop() } catch (_: Throwable) {}
        try { tts?.stop() } catch (_: Throwable) {}
        synchronized(this) { pending = 0 }
        emit("tts", obj("type", "idle"))
    }

    fun release() { stop(); try { tts?.shutdown() } catch (_: Throwable) {}; sttStop() }

    private fun playFile(f: File) {
        val l = CountDownLatch(1)
        try {
            val p = MediaPlayer()
            p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            p.setDataSource(f.path)
            p.setOnCompletionListener { l.countDown() }
            p.setOnErrorListener { _, _, _ -> l.countDown(); true }
            p.prepare(); mp = p; p.start()
            val g = gen
            val vz = try { android.media.audiofx.Visualizer(p.audioSessionId).apply { measurementMode = android.media.audiofx.Visualizer.MEASUREMENT_MODE_PEAK_RMS; enabled = true } } catch (_: Throwable) { null }
            val pk = android.media.audiofx.Visualizer.MeasurementPeakRms()
            playing = true
            while (!l.await(40, TimeUnit.MILLISECONDS)) {
                if (g != gen) break
                if (vz != null) try { if (vz.getMeasurementPeakRms(pk) == 0) { level = ((pk.mRms + 4800) / 3600f).coerceIn(0f, 1f); levelAt = System.currentTimeMillis() } } catch (_: Throwable) {}
            }
            playing = false; level = 0f
            try { vz?.release() } catch (_: Throwable) {}
            try { p.release() } catch (_: Throwable) {}
            mp = null
        } catch (_: Throwable) {}
        f.delete()
    }

    private fun playSystem(it: Item) {
        if (tts == null) {
            val l = CountDownLatch(1)
            tts = TextToSpeech(ctx, { s -> ttsReady = s == TextToSpeech.SUCCESS; l.countDown() }, "com.google.android.tts")
            l.await(5, TimeUnit.SECONDS)
        }
        val t = tts ?: return
        if (!ttsReady) return
        val l = CountDownLatch(1)
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(u: String?) {}
            override fun onDone(u: String?) { l.countDown() }
            @Deprecated("") override fun onError(u: String?) { l.countDown() }
        })
        t.language = Locale.forLanguageTag(it.lang)
        t.setSpeechRate(1f + it.rate / 100f)
        playing = true
        t.speak(it.text, TextToSpeech.QUEUE_FLUSH, null, "u" + System.nanoTime())
        val g = gen
        val deadline = System.currentTimeMillis() + 120_000
        while (!l.await(150, TimeUnit.MILLISECONDS)) if (g != gen || System.currentTimeMillis() > deadline) break
        playing = false
    }

    private fun xml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;")

    @Volatile var gKey = ""
    @Volatile var gVoice = "Charon"
    @Volatile private var gCool = 0L
    @Volatile private var gSlow = 0L
    @Volatile private var gModel = "gemini-3.8-flash-tts"
    private val gHttp by lazy { OkHttpClient.Builder().callTimeout(6, TimeUnit.SECONDS).build() }

    private fun gemini(text: String): File {
        fun body(m: String) = JSONObject()
            .put("contents", org.json.JSONArray().put(JSONObject().put("parts", org.json.JSONArray().put(JSONObject().put("text",
                if (m.startsWith("gemini-2.5")) "Say this like a real, warm person talking casually, with natural rhythm and emotion. Keep the exact dialect and accent the text is written in:\n$text" else "[warm, casual, natural, human, same dialect as the text] $text")))))
            .put("generationConfig", JSONObject().put("responseModalities", org.json.JSONArray().put("AUDIO"))
                .put("speechConfig", JSONObject().put("voiceConfig", JSONObject().put("prebuiltVoiceConfig", JSONObject().put("voiceName", gVoice)))))
        var pcm = ByteArray(0)
        var wav = false
        val t0 = System.currentTimeMillis()
        for (m in listOf(gModel, "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts").distinct()) {
            if (System.currentTimeMillis() - t0 > 4000) break
            val req = Request.Builder().url("https://generativelanguage.googleapis.com/v1beta/models/$m:generateContent")
                .header("x-goog-api-key", gKey)
                .post(body(m).toString().toRequestBody("application/json".toMediaType())).build()
            val ok = try {
                gHttp.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) false else {
                        val d = JSONObject(r.body!!.string()).getJSONArray("candidates").getJSONObject(0).getJSONObject("content")
                            .getJSONArray("parts").getJSONObject(0).getJSONObject("inlineData")
                        wav = d.optString("mimeType").contains("wav")
                        pcm = android.util.Base64.decode(d.getString("data"), android.util.Base64.DEFAULT)
                        pcm.isNotEmpty()
                    }
                }
            } catch (_: Throwable) { false }
            if (ok) { gModel = m; break }
        }
        if (pcm.isEmpty()) throw RuntimeException("no audio")
        if (wav) { val f = File(ctx.cacheDir, "tts_${System.nanoTime()}.wav"); f.writeBytes(pcm); return f }
        val rate = 24000
        val h = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
            .putInt(rate).putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(pcm.size)
        val f = File(ctx.cacheDir, "tts_${System.nanoTime()}.wav")
        f.outputStream().use { it.write(h.array()); it.write(pcm) }
        return f
    }

    private fun edge(text: String, voice: String, rate: Int, retry: Boolean = true): File {
        val conn = UUID.randomUUID().toString().replace("-", "")
        val url = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${Drm.TOKEN}" +
                "&ConnectionId=$conn&Sec-MS-GEC=${Drm.token()}&Sec-MS-GEC-Version=2-143.0.3650.75"
        val req = Request.Builder().url(url)
            .header("Pragma", "no-cache").header("Cache-Control", "no-cache")
            .header("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Cookie", "muid=${UUID.randomUUID().toString().replace("-", "").uppercase()};")
            .build()
        val audio = ByteArrayOutputStream()
        val latch = CountDownLatch(1)
        var fail: String? = null
        var skewFix = false
        val fmt = SimpleDateFormat("EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val ws = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(w: WebSocket, r: Response) {
                val ts = fmt.format(Date())
                w.send("X-Timestamp:$ts\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n" +
                        "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}\r\n")
                val r2 = (if (rate >= 0) "+" else "") + rate + "%"
                val lang = voice.split("-").take(2).joinToString("-")
                val ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='$lang'><voice name='$voice'><prosody pitch='+0Hz' rate='$r2' volume='+0%'>${xml(text)}</prosody></voice></speak>"
                w.send("X-RequestId:$conn\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n$ssml")
            }
            override fun onMessage(w: WebSocket, t: String) { if (t.contains("Path:turn.end")) { w.close(1000, null); latch.countDown() } }
            override fun onMessage(w: WebSocket, b: ByteString) {
                val bytes = b.toByteArray(); if (bytes.size < 2) return
                val hl = ((bytes[0].toInt() and 0xFF) shl 8) or (bytes[1].toInt() and 0xFF)
                if (2 + hl > bytes.size) return
                val head = String(bytes, 2, hl)
                if (head.contains("Path:audio")) audio.write(bytes, 2 + hl, bytes.size - 2 - hl)
            }
            override fun onFailure(w: WebSocket, t: Throwable, r: Response?) {
                fail = t.message ?: "ws"
                if (r?.code == 403) r.header("Date")?.let { d ->
                    try {
                        val server = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US).parse(d)!!.time / 1000
                        Drm.skew = server - System.currentTimeMillis() / 1000; skewFix = true
                    } catch (_: Throwable) {}
                }
                latch.countDown()
            }
        })
        if (!latch.await(25, TimeUnit.SECONDS)) { ws.cancel(); throw RuntimeException("tts timeout") }
        if (fail != null) { if (skewFix && retry) return edge(text, voice, rate, false); throw RuntimeException(fail) }
        if (audio.size() == 0) throw RuntimeException("no audio")
        val f = File(ctx.cacheDir, "tts_${System.nanoTime()}.mp3")
        f.writeBytes(audio.toByteArray())
        return f
    }
}
