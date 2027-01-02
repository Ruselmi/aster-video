package com.ruselmi.astervideo

import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : Activity() {
    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var backend: Process? = null

    /** Simpan berkas buatan JS (blob: tidak bisa diunduh WebView) ke folder Download. */
    inner class NativeBridge {
        @JavascriptInterface
        fun saveBase64(name: String, mime: String, b64: String): String {
            return try {
                val clean = name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifEmpty { "astervideo-file" }
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val mt = if (mime.isNotBlank()) mime else "application/octet-stream"
                if (Build.VERSION.SDK_INT >= 29) {
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, clean)
                        put(MediaStore.MediaColumns.MIME_TYPE, mt)
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: return "gagal: MediaStore menolak"
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    "ok:Download/" + clean
                } else {
                    @Suppress("DEPRECATION")
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    val f = File(dir, clean)
                    f.writeBytes(bytes)
                    "ok:" + f.absolutePath
                }
            } catch (e: Exception) {
                "gagal: " + (e.message ?: "unknown")
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        web.addJavascriptInterface(NativeBridge(), "AsterNative")
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("video/*", "audio/*", "image/*"))
                }
                return try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(intent, 42)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }
        web.setDownloadListener { url, _, _, mime, _ ->
            try {
                val req = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mime)
                    setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                    )
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        Uri.parse(url).lastPathSegment ?: "astervideo-file"
                    )
                }
                (getSystemService(DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
                Toast.makeText(this, "Mengunduh ke folder Download", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                Toast.makeText(this, "Unduhan gagal: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }
        setContentView(web)
        // Backend Rust + FFmpeg dibundel di APK dan jalan langsung di HP ini.
        // Tidak perlu laptop, tidak perlu install Linux.
        Thread {
            val ok = startLocalBackend()
            runOnUiThread {
                if (ok) {
                    web.loadUrl("http://127.0.0.1:8799/")
                } else {
                    Toast.makeText(
                        this,
                        "Backend lokal gagal menyala, membuka UI offline",
                        Toast.LENGTH_LONG
                    ).show()
                    web.loadUrl("file:///android_asset/public/index.html")
                }
            }
        }.start()
    }

    private fun extractAssets(prefix: String, dest: File) {
        val names = assets.list(prefix) ?: return
        if (names.isEmpty()) {
            dest.parentFile?.mkdirs()
            assets.open(prefix).use { input ->
                dest.outputStream().use { input.copyTo(it) }
            }
            return
        }
        dest.mkdirs()
        for (name in names) extractAssets("$prefix/$name", File(dest, name))
    }

    private fun healthOk(): Boolean = try {
        val c = URL("http://127.0.0.1:8799/api/health").openConnection() as HttpURLConnection
        c.connectTimeout = 800
        c.readTimeout = 800
        c.responseCode == 200
    } catch (e: Exception) {
        false
    }

    private fun startLocalBackend(): Boolean {
        if (healthOk()) return true
        return try {
            val root = File(filesDir, "root")
            // Segarkan UI/contoh tiap versi app; renders/downloads pengguna dipertahankan.
            extractAssets("public", File(root, "public"))
            extractAssets("examples", File(root, "examples"))
            extractAssets("skills", File(root, "skills"))
            extractAssets("mcp", File(root, "mcp"))
            File(root, "renders").mkdirs()
            File(root, "downloads").mkdirs()
            val nativeDir = applicationInfo.nativeLibraryDir
            val backendBin = File(nativeDir, "libasterbackend.so")
            if (!backendBin.exists()) return false
            val pb = ProcessBuilder(backendBin.absolutePath)
                .directory(root)
                .redirectErrorStream(true)
            pb.environment().apply {
                put("ASTERVIDEO_ROOT", root.absolutePath)
                put("ASTER_ANDROID", "1")
                put("HOST", "127.0.0.1")
                put("PORT", "8799")
                put("HOME", filesDir.absolutePath)
                put("ASTER_BIN_DIR", nativeDir)
                put("FFMPEG_BIN", File(nativeDir, "libffmpeg.so").absolutePath)
                put("FFPROBE_BIN", File(nativeDir, "libffprobe.so").absolutePath)
                put("FONT_FILE", "/system/fonts/Roboto-Regular.ttf")
                put("PATH", "$nativeDir:/system/bin:/system/xbin")
            }
            backend = pb.start()
            // Buang output backend agar pipe tidak penuh.
            Thread {
                try {
                    backend?.inputStream?.bufferedReader()?.forEachLine { }
                } catch (e: Exception) {
                }
            }.start()
            repeat(50) {
                if (healthOk()) return true
                Thread.sleep(200)
            }
            false
        } catch (e: Exception) {
            false
        }
    }

    override fun onDestroy() {
        backend?.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 42) {
            val uri = if (resultCode == RESULT_OK) data?.data else null
            fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
            fileCallback = null
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
