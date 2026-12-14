package com.zor.ai

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

class ZorVIS : VoiceInteractionService() {
    companion object {
        @Volatile var inst: ZorVIS? = null
        fun active(c: Context) = try { isActiveService(c, ComponentName(c, ZorVIS::class.java)) } catch (_: Throwable) { false }
        fun capture(c: Context): Boolean {
            val s = inst ?: return false
            if (!active(c)) return false
            return try { s.showSession(Bundle(), VoiceInteractionSession.SHOW_WITH_ASSIST or VoiceInteractionSession.SHOW_WITH_SCREENSHOT); true } catch (_: Throwable) { false }
        }
    }
    override fun onReady() { super.onReady(); inst = this }
    override fun onShutdown() { if (inst === this) inst = null; super.onShutdown() }
}

class ZorSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = ZorSession(this)
}

class ZorSession(c: Context) : VoiceInteractionSession(c) {
    private val main = Handler(Looper.getMainLooper())
    private var done = false
    private fun deliver(b: Bitmap?) {
        if (done) return
        done = true
        main.removeCallbacksAndMessages(null)
        val copy = try { b?.copy(Bitmap.Config.ARGB_8888, false) } catch (_: Throwable) { null }
        try { hide() } catch (_: Throwable) {}
        main.postDelayed({ Assist.showScreen(context, copy) }, 120)
    }
    override fun onCreate() { super.onCreate(); if (Build.VERSION.SDK_INT >= 29) try { setUiEnabled(false) } catch (_: Throwable) {} }
    override fun onShow(args: Bundle?, flags: Int) {
        super.onShow(args, flags); done = false
        if (flags and SHOW_WITH_SCREENSHOT == 0) deliver(null) else main.postDelayed({ deliver(null) }, 2500)
    }
    override fun onHandleScreenshot(b: Bitmap?) { deliver(b) }
}

class ZorRecognition : RecognitionService() {
    override fun onStartListening(i: Intent?, cb: Callback?) { try { cb?.error(SpeechRecognizer.ERROR_CLIENT) } catch (_: Throwable) {} }
    override fun onCancel(cb: Callback?) {}
    override fun onStopListening(cb: Callback?) {}
}
