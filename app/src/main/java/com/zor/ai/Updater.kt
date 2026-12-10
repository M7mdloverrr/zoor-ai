package com.zor.ai

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

class Updater(private val act: Activity, private val emit: (String, JSONObject) -> Unit) {
    private val action = "com.zor.ai.INSTALL_STATUS"
    private var registered = false

    fun install(url: String) = thread {
        try {
            if (!act.packageManager.canRequestPackageInstalls()) {
                act.runOnUiThread { act.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${act.packageName}"))) }
                emit("upd", obj("type", "permission")); return@thread
            }
            val f = File(act.cacheDir, "update.apk")
            val c = OkHttpClient()
            c.newCall(Request.Builder().url(url).build()).execute().use { r ->
                if (!r.isSuccessful) throw RuntimeException("HTTP ${r.code}")
                val total = r.body!!.contentLength()
                f.outputStream().use { o ->
                    val ins = r.body!!.byteStream(); val b = ByteArray(65536); var got = 0L; var last = 0L
                    while (true) { val n = ins.read(b); if (n < 0) break; o.write(b, 0, n); got += n
                        val now = System.currentTimeMillis(); if (now - last > 300) { last = now; emit("upd", obj("type", "progress", "got", got, "total", total)) } }
                }
            }
            emit("upd", obj("type", "installing"))
            if (!registered) {
                registered = true
                val rc = object : BroadcastReceiver() {
                    override fun onReceive(ctx: Context, i: Intent) {
                        when (val st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -99)) {
                            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                                @Suppress("DEPRECATION") val confirm = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                                confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); try { act.startActivity(confirm) } catch (_: Throwable) {}
                            }
                            PackageInstaller.STATUS_SUCCESS -> emit("upd", obj("type", "done"))
                            else -> emit("upd", obj("type", "error", "error", i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "status $st"))
                        }
                    }
                }
                if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(rc, IntentFilter(action), Context.RECEIVER_EXPORTED) else act.registerReceiver(rc, IntentFilter(action))
            }
            val pi = act.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(act.packageName)
            val sid = pi.createSession(params)
            pi.openSession(sid).use { s ->
                s.openWrite("zor.apk", 0, f.length()).use { o -> f.inputStream().use { it.copyTo(o) }; s.fsync(o) }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                val pIntent = PendingIntent.getBroadcast(act, sid, Intent(action).setPackage(act.packageName), flags)
                s.commit(pIntent.intentSender)
            }
        } catch (t: Throwable) {
            emit("upd", obj("type", "error", "error", t.message ?: t.toString()))
        }
    }
}
