package com.ruselmi.astervideo

import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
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
