package com.zor.ai

import android.content.Context
import android.os.SystemClock
import android.util.Base64
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import com.google.ai.edge.litertlm.SamplerConfig
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors

class Llm(private val ctx: Context, private val emit: (String, JSONObject) -> Unit) {
    private val ex = Executors.newSingleThreadExecutor()
    @Volatile private var engine: Engine? = null
    private var conv: Conversation? = null
    private var convKey = ""
    private var convCount = -1
    @Volatile private var file = ""
    @Volatile private var backend = ""
    @Volatile private var cfgKey = ""
    @Volatile private var vis = false
    @Volatile private var loading = false
    @Volatile private var busy = false
    @Volatile private var stopped = false

    fun state(): String = obj("file", file, "backend", backend, "loading", loading, "busy", busy, "loaded", engine != null).toString()

    fun load(path: String, gpu: Boolean, maxTokens: Int, vision: Boolean) = ex.execute {
        if (engine != null && file == path && cfgKey == "$maxTokens|$gpu" && (vis || !vision)) { emit("llm", obj("type", "loaded", "backend", backend, "file", file, "vision", vis, "ms", 0)); return@execute }
        loading = true
        emit("llm", obj("type", "loading", "file", path))
        try {
            unloadNow()
            val t0 = SystemClock.elapsedRealtime()
            var e: Engine? = null
            if (gpu) try {
                e = Engine(EngineConfig(path, Backend.GPU(), if (vision) Backend.GPU() else null, null, maxTokens, if (vision) 4 else null, ctx.cacheDir.path))
                e.initialize(); backend = "GPU"
            } catch (t: Throwable) { try { e?.close() } catch (_: Throwable) {}; e = null }
            if (e == null) {
                e = Engine(EngineConfig(path, Backend.CPU(), if (vision) Backend.CPU() else null, null, maxTokens, if (vision) 4 else null, ctx.cacheDir.path))
                e.initialize(); backend = "CPU"
            }
            engine = e; file = path; cfgKey = "$maxTokens|$gpu"; vis = vision
            emit("llm", obj("type", "loaded", "backend", backend, "file", path, "vision", vision, "ms", SystemClock.elapsedRealtime() - t0))
        } catch (t: Throwable) {
            engine = null; file = ""
            emit("llm", obj("type", "error", "error", t.message ?: t.toString()))
        } finally { loading = false }
    }

    fun unload() = ex.execute { unloadNow(); emit("llm", obj("type", "unloaded")) }

    fun unloadNow() {
        try { conv?.close() } catch (_: Throwable) {}
        try { engine?.close() } catch (_: Throwable) {}
        conv = null; engine = null; file = ""; cfgKey = ""; vis = false; convKey = ""; convCount = -1
        System.gc()
    }

    @Volatile private var curDone: CountDownLatch? = null
    fun stop() { stopped = true; try { conv?.cancelProcess() } catch (_: Throwable) {}; curDone?.countDown() }

    fun chat(id: String, key: String, history: JSONArray, system: String, text: String, images: JSONArray, temp: Double) {
        stopped = false
        ex.execute {
            val e = engine
            if (e == null) { emit("llmdone", obj("id", id, "error", "no_model")); return@execute }
            if (stopped) { emit("llmdone", obj("id", id, "error", null, "stopped", true)); return@execute }
            busy = true
            val t0 = SystemClock.elapsedRealtime()
            var chars = 0
            var firstMs = -1L
            try {
                if (conv == null || convKey != key || convCount != history.length()) {
                    try { conv?.close() } catch (_: Throwable) {}
                    val msgs = ArrayList<Message>()
                    for (i in 0 until history.length()) {
                        val m = history.getJSONObject(i); val t = m.optString("text")
                        msgs.add(if (m.optString("role") == "user") Message.user(t) else Message.model(t))
                    }
                    conv = e.createConversation(ConversationConfig(
                        systemInstruction = Contents.of(system), initialMessages = msgs,
                        samplerConfig = SamplerConfig(40, 0.95, temp, 0)))
                    convKey = key
                }
                val parts = ArrayList<Content>()
                for (i in 0 until images.length()) parts.add(Content.ImageBytes(Base64.decode(images.getString(i), Base64.DEFAULT)))
                parts.add(Content.Text(text))
                val done = CountDownLatch(1)
                curDone = done
                var err: String? = null
                conv!!.sendMessageAsync(Contents.of(parts), object : MessageCallback {
                    override fun onMessage(message: Message) {
                        if (stopped) { try { conv?.cancelProcess() } catch (_: Throwable) {}; return }
                        val s = message.toString()
                        if (s.isEmpty()) return
                        if (firstMs < 0) firstMs = SystemClock.elapsedRealtime() - t0
                        chars += s.length
                        emit("tok", obj("id", id, "t", s))
                    }
                    override fun onDone() { done.countDown() }
                    override fun onError(throwable: Throwable) { if (!stopped) err = throwable.message ?: throwable.toString(); done.countDown() }
                }, emptyMap())
                if (!done.await(240, java.util.concurrent.TimeUnit.SECONDS)) {
                    try { conv?.cancelProcess() } catch (_: Throwable) {}
                    done.await(5, java.util.concurrent.TimeUnit.SECONDS)
                    if (err == null && chars == 0) err = "timeout"
                    stopped = stopped || chars > 0
                }
                curDone = null
                if (stopped) try { conv?.cancelProcess() } catch (_: Throwable) {}
                convCount = history.length() + 2
                if (stopped || err != null) convCount = -1
                val ms = SystemClock.elapsedRealtime() - t0
                emit("llmdone", obj("id", id, "error", err, "ms", ms, "first", firstMs, "chars", chars, "stopped", stopped))
            } catch (t: Throwable) {
                convCount = -1
                emit("llmdone", obj("id", id, "error", t.message ?: t.toString()))
            } finally { busy = false }
        }
    }
}
