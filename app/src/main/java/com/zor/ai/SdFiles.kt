package com.zor.ai

import android.os.Environment
import java.io.File

object SdFiles {
    private val root: File get() = Environment.getExternalStorageDirectory().canonicalFile

    private fun f(p: String): File {
        val rel = p.trim().removePrefix("/sdcard").removePrefix("/storage/emulated/0").trimStart('/')
        val r = root
        val x = File(r, rel).canonicalFile
        require(x.path.startsWith(r.path)) { "path outside phone storage" }
        return x
    }

    private val groups = linkedMapOf(
        "Images" to setOf("jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "svg"),
        "Videos" to setOf("mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v"),
        "Audio" to setOf("mp3", "m4a", "aac", "wav", "ogg", "opus", "flac", "amr"),
        "Documents" to setOf("pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "odt", "rtf", "md", "epub", "json", "html"),
        "Archives" to setOf("zip", "rar", "7z", "tar", "gz", "xz"),
        "Apps" to setOf("apk", "apks", "xapk")
    )

    private fun size(n: Long) = when { n > 1 shl 30 -> "%.1f GB".format(n / 1073741824.0); n > 1 shl 20 -> "%.1f MB".format(n / 1048576.0); else -> "${n / 1024} KB" }

    private fun move(a: File, b: File) {
        b.parentFile?.mkdirs()
        var t = b; var i = 1
        while (t.exists()) t = File(b.parentFile, "${b.nameWithoutExtension} ($i)${if (b.extension.isNotEmpty()) "." + b.extension else ""}").also { i++ }
        if (!a.renameTo(t)) { a.copyRecursively(t); a.deleteRecursively() }
    }

    fun run(action: String, path: String, to: String, query: String): String {
        val d = f(path)
        return when (action) {
            "list" -> {
                val l = d.listFiles()?.sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() })) ?: return "not found: $path"
                "${l.size} items in /${d.relativeTo(root).path}\n" + l.take(300).joinToString("\n") { if (it.isDirectory) "📁 ${it.name}/" else "${it.name}  ${size(it.length())}" }
            }
            "find" -> {
                val q = query.ifBlank { to }.lowercase()
                d.walkTopDown().maxDepth(6).filter { !it.path.contains("/Android/") && it.name.lowercase().contains(q) }.take(100)
                    .joinToString("\n") { it.relativeTo(root).path + if (it.isDirectory) "/" else "  " + size(it.length()) }.ifEmpty { "no matches" }
            }
            "organize" -> {
                val files = d.listFiles()?.filter { it.isFile && !it.name.startsWith(".") } ?: return "not found: $path"
                val n = HashMap<String, Int>()
                for (x in files) {
                    val g = groups.entries.firstOrNull { x.extension.lowercase() in it.value }?.key ?: "Other"
                    move(x, File(File(d, g), x.name)); n[g] = (n[g] ?: 0) + 1
                }
                if (n.isEmpty()) "nothing to organize" else "organized ${files.size} files: " + n.entries.joinToString(", ") { "${it.key} ${it.value}" }
            }
            "move", "rename" -> { require(to.isNotBlank()) { "missing to" }; val t = if (action == "rename" && !to.contains('/')) File(d.parentFile, to) else f(to).let { if (it.isDirectory) File(it, d.name) else it }; move(d, t); "ok: ${t.relativeTo(root).path}" }
            "copy" -> { val t = f(to).let { if (it.isDirectory) File(it, d.name) else it }; d.copyRecursively(t, false); "ok: ${t.relativeTo(root).path}" }
            "mkdir" -> { d.mkdirs(); "ok" }
            "delete" -> { require(d != root && d.relativeTo(root).path.count { it == '/' } >= 0 && d.path != root.path) { "refusing" }; if (d.deleteRecursively()) "deleted" else "error: could not delete" }
            else -> "unknown action"
        }
    }
}
