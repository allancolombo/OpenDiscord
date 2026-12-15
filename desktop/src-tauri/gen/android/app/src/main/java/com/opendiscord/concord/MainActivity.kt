package com.opendiscord.concord

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.content.Context
import android.net.Uri
import android.media.projection.MediaProjectionManager
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
  private var mediaBridge: MobileMediaBridge? = null
  private var webView: WebView? = null
  private val updater by lazy { AppUpdater(this) }
  private val screenConsent = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    mediaBridge?.screenPermissionResult(result.resultCode, result.data)
  }
  fun requestScreenPermission() {
    val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    screenConsent.launch(manager.createScreenCaptureIntent())
  }
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // Sons de entrar/sair e de mensagem nova tocam sem precisar de um toque antes (como no desktop).
    webView.settings.mediaPlaybackRequiresUserGesture = false
    mediaBridge = MobileMediaBridge(this, webView)
    this.webView = webView
    // A página avisa quando entra e sai de uma chamada (window.ConcordAndroid.setInCall).
    webView.addJavascriptInterface(Bridge(), "ConcordAndroid")
  }

  override fun onResume() {
    super.onResume()
    // Procura versão nova do APK no servidor que a janela está mostrando (só os endereços conhecidos).
    val origin = webView?.url?.let { Uri.parse(it) }?.let { "${it.scheme}://${it.host}" }
    updater.onResume(origin?.takeIf { it in AppUpdater.ALLOWED_ORIGINS })
  }

  override fun onDestroy() {
    updater.close()
    webView = null
    mediaBridge?.close()
    mediaBridge = null
    CallService.stop(this)
    super.onDestroy()
  }

  /** Chamado pela página do servidor (a janela só navega nele). */
  inner class Bridge {
    @JavascriptInterface
    fun setInCall(inCall: Boolean, title: String?) {
      runOnUiThread {
        mediaBridge?.setCallActive(inCall)
        // Não interrompe uma chamada para instalar: a pergunta espera a pessoa sair.
        updater.setInCall(inCall)
        if (inCall) {
          askNotificationPermission()
          CallService.start(this@MainActivity, title)
        } else {
          CallService.stop(this@MainActivity)
        }
      }
    }
  }

  /** Android 13+: sem esta permissão o aviso "Em chamada" não aparece (a chamada segue mesmo assim). */
  private fun askNotificationPermission() {
    if (Build.VERSION.SDK_INT < 33) return
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
    ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
  }
}
