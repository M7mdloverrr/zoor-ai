package com.zor.ai

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.OpenableColumns
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

class MainActivity : Activity() {
    lateinit var web: WebView
    lateinit var llm: Llm
    lateinit var net: Net
    lateinit var linux: Linux
    lateinit var voice: Voice
    lateinit var media: Media
    lateinit var updater: Updater
    private var pendingShare: JSONObject? = null
    private var pendingAssist: JSONObject? = null
    private var ready = false
    val isReady get() = ready
    companion object { @Volatile var inst: MainActivity? = null }

    fun emit(ev: String, o: JSONObject) {
        val js = "window.Z&&Z.on(${JSONObject.quote(ev)},$o)"
        web.post { web.evaluateJavascript(js, null) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        inst = this
        window.statusBarColor = Color.parseColor("#0d0d0f")
        window.navigationBarColor = Color.parseColor("#0d0d0f")
        val ev: (String, JSONObject) -> Unit = { e, o -> emit(e, o) }
        val prev = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { th, ex ->
            try { File(filesDir, "crash.txt").writeText("${th.name}: ${android.util.Log.getStackTraceString(ex)}".take(6000)) } catch (_: Throwable) {}
            prev?.uncaughtException(th, ex)
        }
        llm = Llm(this, ev); net = Net(this, ev); linux = Linux(this, ev); voice = Voice(this, ev); media = Media(this, ev); updater = Updater(this, ev)
        setContentView(makeWeb())
        handleShare(intent)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun makeWeb(): WebView {
        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#0d0d0f"))
        web.overScrollMode = View.OVER_SCROLL_NEVER
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        with(web.settings) {
            javaScriptEnabled = true; domStorageEnabled = true; databaseEnabled = true
            allowFileAccess = true; allowContentAccess = true
            @Suppress("DEPRECATION") allowFileAccessFromFileURLs = true
            @Suppress("DEPRECATION") allowUniversalAccessFromFileURLs = true
            mediaPlaybackRequiresUserGesture = false
            textZoom = 100
        }
        WebView.setWebContentsDebuggingEnabled(true)
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean { android.util.Log.d("ZorJS", "${m.message()} @${m.lineNumber()}"); return true }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url.toString()
                if (u.startsWith("file:")) return false
                openUrl(u); return true
            }
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail): Boolean {
                getSharedPreferences("zor", MODE_PRIVATE).edit().putString("rendererGone", if (d.didCrash()) "crash" else "killed (low memory)").apply()
                ready = false
                (v.parent as? android.view.ViewGroup)?.removeView(v)
                try { v.destroy() } catch (_: Throwable) {}
                setContentView(makeWeb())
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "N")
        web.loadUrl("file:///android_asset/web/index.html")
        return web
    }

    private fun exitReport(): String {
        val sp = getSharedPreferences("zor", MODE_PRIVATE)
        val out = StringBuilder()
        sp.getString("rendererGone", null)?.let { out.append("WebView renderer: $it\n"); sp.edit().remove("rendererGone").apply() }
        if (Build.VERSION.SDK_INT >= 30) try {
            val seen = sp.getLong("exitSeen", 0)
            val r = getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(packageName, 0, 5)
                .firstOrNull { it.timestamp > seen && it.processName == packageName }
            if (r != null) {
                sp.edit().putLong("exitSeen", r.timestamp).apply()
                val names = mapOf(1 to "EXIT_SELF", 2 to "SIGNALED", 3 to "LOW_MEMORY", 4 to "CRASH", 5 to "CRASH_NATIVE", 6 to "ANR", 7 to "INITIALIZATION_FAILURE", 8 to "PERMISSION_CHANGE", 9 to "EXCESSIVE_RESOURCE_USAGE", 10 to "USER_REQUESTED", 11 to "USER_STOPPED", 12 to "DEPENDENCY_DIED", 13 to "OTHER", 14 to "FREEZER", 15 to "PACKAGE_STATE_CHANGE", 16 to "PACKAGE_UPDATED")
                if (r.reason !in listOf(1, 10, 11, 15, 16)) out.append("${names[r.reason] ?: r.reason} status=${r.status} importance=${r.importance} pss=${r.pss / 1024}MB rss=${r.rss / 1024}MB\n${r.description ?: ""}\n")
            }
        } catch (_: Throwable) {}
        val f = File(filesDir, "crash.txt")
        if (f.exists()) { out.append(f.readText()); f.delete() }
        return out.toString().trim()
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); handleShare(i) }

    private fun handleShare(i: Intent?) {
        i?.getStringExtra("assist")?.let { a -> i.removeExtra("assist"); val o = JSONObject(a); if (ready) emit("assist", o) else pendingAssist = o; return }
        i?.getStringExtra("bubble")?.let { m -> i.removeExtra("bubble"); val o = JSONObject().put("bubble", m); if (ready) emit("share", o) else pendingShare = o; return }
        if (i?.action != Intent.ACTION_SEND) return
        val o = JSONObject()
        i.getStringExtra(Intent.EXTRA_TEXT)?.let { o.put("text", it) }
        @Suppress("DEPRECATION") (i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let { u -> readPicked(u)?.let { o.put("file", it) } }
        if (ready) emit("share", o) else pendingShare = o
    }

    @Deprecated("") override fun onBackPressed() {
        web.evaluateJavascript("window.Z?Z.back():false") { r -> if (r != "true") moveTaskToBack(true) }
    }

    override fun onResume() { super.onResume(); Bg.visible = true; Bubble.hidden(true) }
    override fun onPause() { Bg.visible = false; Bubble.hidden(false); super.onPause() }

    override fun onDestroy() { if (inst === this) inst = null; llm.unloadNow(); voice.release(); linux.termKill(); super.onDestroy() }

    fun openUrl(u: String) { try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Throwable) {} }

    fun online(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return false
        val c = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private val REQ_PICK = 41
    private val REQ_PERM = 42
    @Deprecated("")
    override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        super.onActivityResult(req, res, data)
        if (req != REQ_PICK) return
        val arr = JSONArray()
        if (res == RESULT_OK && data != null) {
            val uris = mutableListOf<Uri>()
            data.clipData?.let { c -> for (k in 0 until c.itemCount) uris.add(c.getItemAt(k).uri) }
            if (uris.isEmpty()) data.data?.let { uris.add(it) }
            uris.take(6).forEach { u -> readPicked(u)?.let { arr.put(it) } }
        }
        emit("pick", JSONObject().put("files", arr))
    }

    override fun onRequestPermissionsResult(req: Int, p: Array<out String>, g: IntArray) {
        emit("perm", JSONObject().put("granted", g.isNotEmpty() && g.all { it == PackageManager.PERMISSION_GRANTED }))
    }

    private fun readPicked(u: Uri): JSONObject? = try {
        var name = "file"; var size = 0L
        contentResolver.query(u, null, null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME); if (ni >= 0) name = c.getString(ni) ?: name
                val si = c.getColumnIndex(OpenableColumns.SIZE); if (si >= 0) size = c.getLong(si)
            }
        }
        val mime = contentResolver.getType(u) ?: "application/octet-stream"
        val bytes = contentResolver.openInputStream(u)!!.use { it.readBytes() }
        val up = File(filesDir, "workspace/uploads").apply { mkdirs() }
        File(up, name).writeBytes(bytes)
        val o = JSONObject().put("name", name).put("mime", mime).put("size", bytes.size).put("path", "workspace/uploads/$name")
        if (mime.startsWith("image/")) {
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            val s = 1024f / maxOf(bmp.width, bmp.height)
            val sc = if (s < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * s).toInt(), (bmp.height * s).toInt(), true) else bmp
            val bo = ByteArrayOutputStream(); sc.compress(Bitmap.CompressFormat.JPEG, 85, bo)
            o.put("kind", "image").put("b64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP))
        } else if (bytes.size < 400_000 && (mime.startsWith("text/") || mime.contains("json") || mime.contains("xml") || mime.contains("javascript") ||
                    name.substringAfterLast('.', "").lowercase() in setOf("kt", "java", "py", "js", "ts", "md", "html", "css", "csv", "txt", "sh", "c", "cpp", "go", "rs", "yaml", "yml", "toml", "sql", "jsx", "tsx", "php", "rb", "swift", "dart"))) {
            o.put("kind", "text").put("text", String(bytes))
        } else o.put("kind", "binary")
        o
    } catch (t: Throwable) { null }

    fun safe(rel: String): File {
        val base = filesDir.canonicalFile
        val f = File(base, rel.trimStart('/')).canonicalFile
        require(f.path.startsWith(base.path)) { "bad path" }
        return f
    }

    inner class Bridge {
        @JavascriptInterface fun ready() { ready = true; pendingShare?.let { emit("share", it); pendingShare = null }; pendingAssist?.let { emit("assist", it); pendingAssist = null } }
        @JavascriptInterface fun info(): String {
            val am = getSystemService(ActivityManager::class.java); val mi = ActivityManager.MemoryInfo(); am.getMemoryInfo(mi)
            val pm = getSystemService(PowerManager::class.java)
            val bm = getSystemService(BatteryManager::class.java)
            return JSONObject().put("version", BuildConfig.VERSION_NAME).put("code", BuildConfig.VERSION_CODE)
                .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "").put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                .put("ram", mi.totalMem).put("availRam", mi.availMem).put("free", filesDir.usableSpace)
                .put("thermal", if (Build.VERSION.SDK_INT >= 29) pm.currentThermalStatus else 0)
                .put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
                .put("charging", bm.isCharging).put("online", online()).put("sdk", Build.VERSION.SDK_INT)
                .put("files", filesDir.path).put("lang", resources.configuration.locales[0].language).toString()
        }
        @JavascriptInterface fun online(): Boolean = this@MainActivity.online()
        @JavascriptInterface fun haptic(kind: String) {
            val v = getSystemService(Vibrator::class.java) ?: return
            if (Build.VERSION.SDK_INT >= 29) {
                val e = when (kind) { "tick" -> VibrationEffect.EFFECT_TICK; "heavy" -> VibrationEffect.EFFECT_HEAVY_CLICK; "double" -> VibrationEffect.EFFECT_DOUBLE_CLICK; else -> VibrationEffect.EFFECT_CLICK }
                v.vibrate(VibrationEffect.createPredefined(e))
            } else v.vibrate(VibrationEffect.createOneShot(if (kind == "tick") 5 else 15, VibrationEffect.DEFAULT_AMPLITUDE))
        }
        @JavascriptInterface fun kvGet(k: String): String? = getSharedPreferences("zor", MODE_PRIVATE).getString(k, null)
        @JavascriptInterface fun kvSet(k: String, v: String?) { getSharedPreferences("zor", MODE_PRIVATE).edit().apply { if (v == null) remove(k) else putString(k, v) }.apply() }

        @JavascriptInterface fun fsRead(p: String): String? = try { safe(p).readText() } catch (_: Throwable) { null }
        @JavascriptInterface fun fsReadB64(p: String): String? = try { Base64.encodeToString(safe(p).readBytes(), Base64.NO_WRAP) } catch (_: Throwable) { null }
        @JavascriptInterface fun fsWrite(p: String, s: String): Boolean = try { safe(p).apply { parentFile?.mkdirs() }.writeText(s); true } catch (_: Throwable) { false }
        @JavascriptInterface fun fsWriteB64(p: String, s: String): Boolean = try { safe(p).apply { parentFile?.mkdirs() }.writeBytes(Base64.decode(s, Base64.DEFAULT)); true } catch (_: Throwable) { false }
        @JavascriptInterface fun fsDelete(p: String): Boolean = try { safe(p).deleteRecursively() } catch (_: Throwable) { false }
        @JavascriptInterface fun fsExists(p: String): Boolean = try { safe(p).exists() } catch (_: Throwable) { false }
        @JavascriptInterface fun fsMkdir(p: String): Boolean = try { safe(p).mkdirs() } catch (_: Throwable) { false }
        @JavascriptInterface fun fsAbs(p: String): String = safe(p).path
        @JavascriptInterface fun fsList(p: String): String {
            val a = JSONArray()
            try { safe(p).listFiles()?.sortedWith(compareBy({ !it.isDirectory }, { it.name }))?.forEach { f -> a.put(JSONObject().put("name", f.name).put("dir", f.isDirectory).put("size", f.length()).put("mtime", f.lastModified())) } } catch (_: Throwable) {}
            return a.toString()
        }
        @JavascriptInterface fun fsTree(p: String): String {
            val a = JSONArray()
            try { val root = safe(p); root.walkTopDown().filter { it.isFile && !it.path.contains("/node_modules/") && !it.path.contains("/.git/") }.take(2000).forEach { a.put(JSONObject().put("path", it.relativeTo(root).path).put("size", it.length())) } } catch (_: Throwable) {}
            return a.toString()
        }

        @JavascriptInterface fun http(id: String, method: String, url: String, headers: String, body: String?, mode: String) = net.request(id, method, url, JSONObject(headers), body, mode)
        @JavascriptInterface fun httpCancel(id: String) = net.cancel(id)
        @JavascriptInterface fun download(id: String, url: String, path: String, headers: String) = net.download(id, url, safe(path), JSONObject(headers))
        @JavascriptInterface fun downloadCancel(id: String) = net.cancel(id)

        @JavascriptInterface fun llmLoad(path: String, gpu: Boolean, maxTokens: Int, vision: Boolean) = llm.load(safe(path).path, gpu, maxTokens, vision)
        @JavascriptInterface fun llmChat(id: String, key: String, history: String, system: String, text: String, images: String, temp: Double) = llm.chat(id, key, JSONArray(history), system, text, JSONArray(images), temp)
        @JavascriptInterface fun llmStop() = llm.stop()
        @JavascriptInterface fun llmUnload() = llm.unload()
        @JavascriptInterface fun llmState(): String = llm.state()

        @JavascriptInterface fun linuxState(): String = linux.state()
        @JavascriptInterface fun linuxInstall() = linux.install()
        @JavascriptInterface fun linuxReset() = linux.reset()
        @JavascriptInterface fun sh(id: String, cmd: String, timeout: Int) = linux.exec(id, cmd, timeout)
        @JavascriptInterface fun termStart() = linux.termStart()
        @JavascriptInterface fun termWrite(s: String) = linux.termWrite(s)
        @JavascriptInterface fun termKill() = linux.termKill()

        @JavascriptInterface fun micPermission(): Boolean {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return true
            runOnUiThread { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_PERM) }; return false
        }
        @JavascriptInterface fun sttStart(lang: String, offline: Boolean) = runOnUiThread { voice.sttStart(lang, offline || !online()) }
        @JavascriptInterface fun sttStop() = runOnUiThread { voice.sttStop() }
        @JavascriptInterface fun bgWork(on: Boolean, text: String, done: String) { if (text.isNotBlank()) Bg.text = text; if (done.isNotBlank()) Bg.doneText = done; if (on) Bg.hold(this@MainActivity, "chat") else Bg.release(this@MainActivity, "chat") }
        @JavascriptInterface fun ttsConfig(key: String, gVoice: String) { voice.gKey = key; voice.gVoice = gVoice.ifBlank { "Charon" } }
        @JavascriptInterface fun ttsSpeak(id: String, text: String, voiceName: String, rate: Int, engine: String) = voice.speak(id, text, voiceName, rate, engine, online())
        @JavascriptInterface fun ttsStop() = voice.stop()
        @JavascriptInterface fun keepScreen(on: Boolean) = runOnUiThread { if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }

        @JavascriptInterface fun saveToGallery(p: String, mime: String): Boolean = media.saveToGallery(safe(p), mime)
        @JavascriptInterface fun localImage(id: String, model: String, prompt: String, neg: String, w: Int, h: Int, steps: Int, cfg: Double, seed: Long, fast: Boolean, out: String) =
            media.localImage(id, safe(model), prompt, neg, w, h, steps, cfg, seed, fast, safe(out))
        @JavascriptInterface fun localImageStop() = media.localImageStop()
        @JavascriptInterface fun makeVideo(id: String, images: String, out: String, secs: Double, w: Int, h: Int) {
            val a = JSONArray(images); val files = (0 until a.length()).map { safe(a.getString(it)) }
            media.makeVideo(id, files, safe(out), secs, w, h)
        }

        @JavascriptInterface fun updateInstall(url: String) = updater.install(url)
        @JavascriptInterface fun pick(mime: String) = runOnUiThread {
            val i = Intent(Intent.ACTION_GET_CONTENT).setType(mime.ifEmpty { "*/*" }).addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            @Suppress("DEPRECATION") startActivityForResult(Intent.createChooser(i, null), REQ_PICK)
        }
        @JavascriptInterface fun openUrl(u: String) = this@MainActivity.openUrl(u)
        @JavascriptInterface fun lastExit(): String = exitReport()
        @JavascriptInterface fun copy(s: String) { getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Zor", s)) }
        @JavascriptInterface fun share(s: String, path: String?) = runOnUiThread {
            val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, s)
            startActivity(Intent.createChooser(i, null))
        }
        @JavascriptInterface fun setBars(color: String, light: Boolean) = runOnUiThread {
            val h = color.trim().let { x -> if (Regex("#[0-9a-fA-F]{3}").matches(x)) "#" + x.drop(1).map { "$it$it" }.joinToString("") else x }
            val c = try { Color.parseColor(h) } catch (e: Exception) { Color.parseColor("#212121") }; window.statusBarColor = c; window.navigationBarColor = c; web.setBackgroundColor(c)
            var f = 0; if (light) { f = f or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR }
            @Suppress("DEPRECATION") run { window.decorView.systemUiVisibility = f }
        }
        @JavascriptInterface fun bubble(on: Boolean, ask: Boolean): String {
            val pr = getSharedPreferences("zor", MODE_PRIVATE)
            if (!on) { Bubble.stop(this@MainActivity); return "off" }
            if (ask) pr.edit().remove("bubbleX").apply() else if (pr.getBoolean("bubbleX", false)) return "x"
            if (!android.provider.Settings.canDrawOverlays(this@MainActivity)) {
                if (ask) runOnUiThread { try { startActivity(Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))) } catch (_: Throwable) {} }
                return "perm"
            }
            Bubble.start(this@MainActivity); Bubble.hidden(Bg.visible); return "ok"
        }
        @JavascriptInterface fun assistUi(state: String, text: String) = Assist.ui(state, text)
        @JavascriptInterface fun assistReply(text: String, done: Boolean) = Assist.reply(text, done)
        @JavascriptInterface fun avatars(): String = Toon.ids(this@MainActivity).joinToString(",")
        @JavascriptInterface fun assistActive(): Boolean = ZorVIS.active(this@MainActivity)
        @JavascriptInterface fun assistSettings() { runOnUiThread { Assist.pickAssistant(this@MainActivity) } }
        @JavascriptInterface fun assistLabels(j: String) { try { val o = JSONObject(j); val old = Assist.labels.optString("avatar"); Assist.labels = o; getSharedPreferences("zor", MODE_PRIVATE).edit().putString("avatar", o.optString("avatar", "bridge")).apply(); if (old != o.optString("avatar")) Bubble.refresh(); Assist.syncSize() } catch (_: Throwable) {} }
        @JavascriptInterface fun sdPerm(): Boolean {
            if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) return true
            runOnUiThread { requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE), REQ_PERM) }; return false
        }
        @JavascriptInterface fun sdFiles(action: String, path: String, to: String, query: String): String = try { SdFiles.run(action, path, to, query) } catch (t: Throwable) { "error: " + (t.message ?: t.toString()) }
        private fun alarmDays(v: Any?): List<Int> {
            if (v == null) return emptyList()
            val names = listOf("sun" to 1, "mon" to 2, "tue" to 3, "wed" to 4, "thu" to 5, "fri" to 6, "sat" to 7, "أحد" to 1, "اثن" to 2, "ثلاث" to 3, "أربع" to 4, "اربع" to 4, "خميس" to 5, "جمع" to 6, "سبت" to 7, "so" to 1, "mo" to 2, "di" to 3, "mi" to 4, "do" to 5, "fr" to 6, "sa" to 7)
            val s = v.toString().lowercase()
            if (Regex("daily|every ?day|all|يومي|يوميا|كل يوم|täglich").containsMatchIn(s)) return (1..7).toList()
            if (Regex("weekday|work|werktag|أيام العمل").containsMatchIn(s)) return (2..6).toList()
            val out = LinkedHashSet<Int>()
            Regex("[\\p{L}]+|\\d").findAll(s).forEach { t -> val w = t.value; w.toIntOrNull()?.let { if (it in 1..7) out.add(it) } ?: names.firstOrNull { w.startsWith(it.first) }?.let { out.add(it.second) } }
            return out.toList()
        }
        @JavascriptInterface fun phone(action: String, args: String): String { return try {
            val a = JSONObject(args)
            var done = "done: opened"
            val i: Intent? = when (action) {
                "alarm" -> {
                    var h = a.optInt("hour", -1); var m = a.optInt("minute", 0)
                    Regex("(\\d{1,2})[:.](\\d{2})").find(a.optString("time"))?.let { if (h < 0) { h = it.groupValues[1].toInt(); m = it.groupValues[2].toInt() } }
                    if (h !in 0..23) return "error: give hour (0-23) and minute"
                    val days = alarmDays(a.opt("days") ?: a.opt("repeat"))
                    done = "done: alarm set for %02d:%02d".format(h, m) + if (days.isNotEmpty()) " (repeats ${days.size} days/week)" else ""
                    Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, h).putExtra(AlarmClock.EXTRA_MINUTES, m).putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("label", "Al-Deiri")).putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                        .apply { if (days.isNotEmpty()) putExtra(AlarmClock.EXTRA_DAYS, ArrayList(days)) }
                }
                "timer" -> Intent(AlarmClock.ACTION_SET_TIMER).also { done = "done: timer started" }.putExtra(AlarmClock.EXTRA_LENGTH, a.optInt("seconds")).putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("label", "Zor AI")).putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                "calendar" -> Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI).putExtra(CalendarContract.Events.TITLE, a.optString("title")).putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, a.optLong("start")).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, a.optLong("end", a.optLong("start") + 3600000))
                "dial" -> Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + a.optString("number")))
                "sms" -> Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + a.optString("number"))).putExtra("sms_body", a.optString("text"))
                "email" -> Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + a.optString("to"))).putExtra(Intent.EXTRA_SUBJECT, a.optString("subject")).putExtra(Intent.EXTRA_TEXT, a.optString("text"))
                "maps" -> Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(a.optString("query"))))
                "note" -> Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, a.optString("title")).putExtra(Intent.EXTRA_TEXT, a.optString("text")).let { s ->
                    val sn = Intent(s).setPackage("com.samsung.android.app.notes")
                    if (sn.resolveActivity(packageManager) != null) sn else Intent.createChooser(s, "الديري") }
                "url" -> Intent(Intent.ACTION_VIEW, Uri.parse(a.optString("url")))
                "app" -> {
                    val q = a.optString("name").lowercase()
                    val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                    val hit = packageManager.queryIntentActivities(main, 0).firstOrNull { it.loadLabel(packageManager).toString().lowercase().contains(q) }
                    hit?.let { packageManager.getLaunchIntentForPackage(it.activityInfo.packageName) }
                }
                else -> null
            }
            if (i == null) "not found" else {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                var err: String? = null; val l = java.util.concurrent.CountDownLatch(1)
                runOnUiThread { try { startActivity(i) } catch (t: Throwable) { err = t.message ?: t.toString() }; l.countDown() }
                l.await(3, java.util.concurrent.TimeUnit.SECONDS)
                err?.let { "error: $it" } ?: done
            }
        } catch (t: Throwable) { "error: ${t.message}" } }
        @JavascriptInterface fun exit() = runOnUiThread { finishAndRemoveTask() }
    }
}

fun obj(vararg kv: Any?): JSONObject { val o = JSONObject(); var i = 0; while (i < kv.size - 1) { o.put(kv[i] as String, kv[i + 1] ?: JSONObject.NULL); i += 2 }; return o }
