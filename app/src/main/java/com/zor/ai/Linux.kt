package com.zor.ai

import android.content.Context
import android.os.Build
import android.system.Os
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.concurrent.thread

/** "zor-ai" Linux: Alpine rootfs run through proot, no root needed. */
class Linux(private val ctx: Context, private val emit: (String, JSONObject) -> Unit) {
    private val base = File(ctx.filesDir, "linux")
    private val root = File(base, "rootfs")
    private val bin = File(base, "bin")
    private val ws = File(ctx.filesDir, "workspace")
    private val arch = if ((Build.SUPPORTED_ABIS.firstOrNull() ?: "").startsWith("x86")) "x86_64" else "arm64"
    @Volatile private var installing = false
    private var term: Process? = null
    private var termIn: OutputStream? = null

    fun installed() = File(root, "bin/busybox").exists() && File(bin, "proot").exists() && File(base, ".ok").exists()

    fun state(): String {
        val rel = try { File(root, "etc/alpine-release").readText().trim() } catch (_: Throwable) { "" }
        return obj("installed", installed(), "installing", installing, "arch", arch, "release", rel, "term", term != null,
            "size", if (installed()) dirSize(root) else 0L, "workspace", ws.path).toString()
    }

    private fun dirSize(f: File): Long = try { f.walkTopDown().filter { it.isFile }.sumOf { it.length() } } catch (_: Throwable) { 0L }

    fun reset() = thread { try { root.deleteRecursively(); bin.deleteRecursively(); File(base, ".ok").delete() } catch (_: Throwable) {}; emit("linux", obj("type", "reset")) }

    fun install() = thread {
        if (installing) return@thread
        installing = true
        try {
            emit("linux", obj("type", "progress", "step", "bin", "pct", 5))
            bin.mkdirs()
            for (n in listOf("proot", "loader", "libtalloc.so.2", "libandroid-shmem.so")) {
                val out = File(bin, n)
                ctx.assets.open("linux/$arch/$n").use { i -> out.outputStream().use { o -> i.copyTo(o) } }
                Os.chmod(out.path, 493)
            }
            root.deleteRecursively(); root.mkdirs()
            emit("linux", obj("type", "progress", "step", "rootfs", "pct", 20))
            ctx.assets.open("linux/$arch/rootfs.tgz").use { untar(GZIPInputStream(it.buffered()), root) }
            File(root, "etc/resolv.conf").writeText("nameserver 1.1.1.1\nnameserver 8.8.8.8\n")
            File(root, "etc/hosts").writeText("127.0.0.1 localhost zor-ai\n::1 localhost\n")
            File(root, "etc/hostname").writeText("zor-ai\n")
            File(root, "etc/motd").writeText("Welcome to Al-Deiri (zor-ai) Linux (Alpine). Install tools: apk add nodejs npm git python3\n")
            File(root, "etc/profile.d").mkdirs()
            File(root, "etc/profile.d/zor.sh").writeText("export PS1='zor-ai:\\w\\$ '\nexport HOME=/root\nexport LANG=C.UTF-8\ncd /root/workspace 2>/dev/null\n")
            File(root, "root/workspace").mkdirs(); ws.mkdirs()
            File(base, ".ok").writeText("1")
            emit("linux", obj("type", "progress", "step", "test", "pct", 90))
            val r = run("cat /etc/alpine-release && uname -m", 30)
            emit("linux", obj("type", "done", "out", r.first, "code", r.second))
        } catch (t: Throwable) {
            emit("linux", obj("type", "error", "error", t.message ?: t.toString()))
        } finally { installing = false }
    }

    private fun untar(ins: InputStream, dest: File) {
        val hdr = ByteArray(512)
        var longName: String? = null
        var longLink: String? = null
        val links = ArrayList<Pair<File, File>>()
        fun readFully(b: ByteArray, n: Int): Boolean { var o = 0; while (o < n) { val r = ins.read(b, o, n - o); if (r < 0) return false; o += r }; return true }
        fun str(off: Int, len: Int): String { var e = off; while (e < off + len && hdr[e] != 0.toByte()) e++; return String(hdr, off, e - off) }
        fun oct(off: Int, len: Int): Long = str(off, len).trim().ifEmpty { "0" }.toLong(8)
        fun skip(n: Long) { var left = n; val b = ByteArray(8192); while (left > 0) { val r = ins.read(b, 0, minOf(b.size.toLong(), left).toInt()); if (r < 0) break; left -= r } }
        fun readBody(size: Long): ByteArray { val b = ByteArray(size.toInt()); readFully(b, b.size); skip((512 - size % 512) % 512); return b }
        while (true) {
            if (!readFully(hdr, 512)) break
            if (hdr.all { it == 0.toByte() }) break
            val type = hdr[156].toInt().toChar()
            val size = oct(124, 12)
            val mode = oct(100, 8).toInt()
            var name = str(0, 100)
            val prefix = str(345, 155); if (prefix.isNotEmpty()) name = "$prefix/$name"
            var link = str(157, 100)
            when (type) {
                'L' -> { longName = String(readBody(size)).trimEnd('\u0000'); continue }
                'K' -> { longLink = String(readBody(size)).trimEnd('\u0000'); continue }
                'x' -> {
                    String(readBody(size)).split('\n').forEach { l -> val sp = l.indexOf(' '); if (sp > 0) { val kv = l.substring(sp + 1); val eq = kv.indexOf('='); if (eq > 0) { val k = kv.substring(0, eq); val v = kv.substring(eq + 1); if (k == "path") longName = v; if (k == "linkpath") longLink = v } } }
                    continue
                }
                'g' -> { readBody(size); continue }
            }
            longName?.let { name = it; longName = null }
            longLink?.let { link = it; longLink = null }
            name = name.removePrefix("./").trimEnd('/')
            if (name.isEmpty() || name.contains("..")) { skip(size + (512 - size % 512) % 512); continue }
            val f = File(dest, name)
            when (type) {
                '5' -> { f.mkdirs(); try { Os.chmod(f.path, mode and 4095 or 448) } catch (_: Throwable) {} }
                '2' -> { f.parentFile?.mkdirs(); f.delete(); try { Os.symlink(link, f.path) } catch (_: Throwable) {} }
                '1' -> links.add(f to File(dest, link.removePrefix("./")))
                else -> {
                    f.parentFile?.mkdirs(); f.delete()
                    f.outputStream().use { o -> var left = size; val b = ByteArray(65536); while (left > 0) { val r = ins.read(b, 0, minOf(b.size.toLong(), left).toInt()); if (r < 0) break; o.write(b, 0, r); left -= r } }
                    skip((512 - size % 512) % 512)
                    try { Os.chmod(f.path, mode and 4095 or 384) } catch (_: Throwable) {}
                }
            }
        }
        for ((f, target) in links) try { f.parentFile?.mkdirs(); f.delete(); target.copyTo(f, true); Os.chmod(f.path, 493) } catch (_: Throwable) {}
    }

    private fun builder(args: List<String>): ProcessBuilder {
        val tmp = File(ctx.cacheDir, "proot").apply { mkdirs() }
        ws.mkdirs()
        val cmd = mutableListOf(File(bin, "proot").path, "--kill-on-exit", "--link2symlink", "-0", "-r", root.path,
            "-b", "/dev", "-b", "/proc", "-b", "/sys", "-b", "${ws.path}:/root/workspace", "-w", "/root/workspace",
            "/usr/bin/env", "-i", "HOME=/root", "USER=root", "TERM=xterm-256color", "LANG=C.UTF-8", "TMPDIR=/tmp",
            "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin")
        cmd.addAll(args)
        val pb = ProcessBuilder(cmd).redirectErrorStream(true).directory(ws)
        val env = pb.environment()
        env["PROOT_TMP_DIR"] = tmp.path
        env["PROOT_LOADER"] = File(bin, "loader").path
        env["LD_LIBRARY_PATH"] = bin.path
        env.remove("LD_PRELOAD")
        return pb
    }

    fun run(command: String, timeout: Int): Pair<String, Int> {
        if (!installed() && !installing) return "Linux not installed" to -1
        val p = builder(listOf("/bin/sh", "-lc", command)).start()
        val out = StringBuilder()
        val reader = thread { try { p.inputStream.bufferedReader().use { r -> val b = CharArray(4096); while (true) { val n = r.read(b); if (n < 0) break; synchronized(out) { if (out.length < 60000) out.append(b, 0, n) } } } } catch (_: Throwable) {} }
        val ok = p.waitFor(timeout.toLong(), TimeUnit.SECONDS)
        if (!ok) { p.destroyForcibly(); synchronized(out) { out.append("\n[timeout after ${timeout}s]") } }
        reader.join(2000)
        return synchronized(out) { out.toString() } to (if (ok) p.exitValue() else 124)
    }

    fun exec(id: String, command: String, timeout: Int) = thread {
        try { val (o, c) = run(command, timeout); emit("sh", obj("id", id, "out", o, "code", c)) }
        catch (t: Throwable) { emit("sh", obj("id", id, "out", t.message ?: t.toString(), "code", -1)) }
    }

    fun termStart() {
        if (term != null) return
        if (!installed()) { emit("term", obj("data", "Linux not installed\n")); return }
        thread {
            try {
                val p = builder(listOf("/bin/sh", "-il")).start(); term = p; termIn = p.outputStream
                emit("term", obj("data", File(root, "etc/motd").readText()))
                val b = ByteArray(4096)
                val ins = p.inputStream
                while (true) { val n = ins.read(b); if (n < 0) break; emit("term", obj("data", String(b, 0, n))) }
            } catch (t: Throwable) { emit("term", obj("data", "\n[${t.message}]\n")) }
            term = null; termIn = null
            emit("term", obj("exit", true))
        }
    }

    fun termWrite(s: String) = thread { try { termIn?.write(s.toByteArray()); termIn?.flush() } catch (_: Throwable) {} }
    fun termKill() { try { term?.destroyForcibly() } catch (_: Throwable) {}; term = null }
}
