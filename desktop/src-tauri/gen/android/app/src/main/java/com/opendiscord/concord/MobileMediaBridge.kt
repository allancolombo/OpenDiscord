package com.opendiscord.concord

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/** Só a página principal, via WebMessage com origem verificada, recebe acesso à mídia nativa. */
class MobileMediaBridge(private val activity: MainActivity, private val webView: WebView) {
  private val audio = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val main = Handler(Looper.getMainLooper())
  private var audioReply: JavaScriptReplyProxy? = null
  private var callActive = false
  private var previousMode = AudioManager.MODE_NORMAL
  private var selectedRoute: String? = null
  private var capture: CaptureRequest? = null
  private var closed = false
  private var consentOutstanding = false
  private var removeRouteListener: (() -> Unit)? = null
  private val allowedOrigins = setOf("https://appconcord.com.br", "https://servidor-opendiscord.ul1ge4.easypanel.host")
  private data class CaptureRequest(val id: String, val session: String, val reply: JavaScriptReplyProxy, var answered: Boolean = false)
  private val devicesChanged = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(devices: Array<out AudioDeviceInfo>) { notifyAudio() }
    override fun onAudioDevicesRemoved(devices: Array<out AudioDeviceInfo>) { notifyAudio() }
  }

  init {
    if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      WebViewCompat.addWebMessageListener(webView, "ConcordMobile", allowedOrigins) { _, message, origin, mainFrame, reply ->
        if (!mainFrame || origin.toString().trimEnd('/') !in allowedOrigins || closed) return@addWebMessageListener
        val body = try { JSONObject(message.data ?: "") } catch (_: Exception) { return@addWebMessageListener }
        val id = body.optString("id")
        if (!id.matches(Regex("[A-Za-z0-9-]{1,80}"))) return@addWebMessageListener
        try {
          when (body.optString("type")) {
            "audio:routes" -> { audioReply = reply; respond(reply, id, routes()) }
            "audio:select" -> {
              if (!callActive) throw IllegalStateException("Entre em uma chamada para alterar a saída de áudio.")
              audioReply = reply
              selectRoute(body.optString("route"))
              respond(reply, id, routes())
            }
            "screen:start" -> {
              if (!callActive) throw IllegalStateException("Entre em uma chamada antes de transmitir a tela.")
              if (capture != null || consentOutstanding) throw IllegalStateException("Conclua a autorização de tela que já está aberta.")
              val session = body.optString("session")
              if (!session.matches(Regex("[A-Za-z0-9-]{1,80}"))) throw IllegalArgumentException("Sessão de tela inválida.")
              capture = CaptureRequest(id, session, reply)
              consentOutstanding = true
              try { activity.requestScreenPermission() }
              catch (error: Exception) { consentOutstanding = false; capture = null; throw error }
            }
            "screen:stop" -> {
              if (capture?.session == body.optString("session")) stopCapture()
              respond(reply, id, JSONObject())
            }
            else -> fail(reply, id, "Operação de mídia desconhecida.")
          }
        } catch (error: Exception) { fail(reply, id, error.message ?: "O Android recusou a operação de mídia.") }
      }
      audio.registerAudioDeviceCallback(devicesChanged, main)
      if (Build.VERSION.SDK_INT >= 31) {
        val changed = AudioManager.OnCommunicationDeviceChangedListener { notifyAudio() }
        audio.addOnCommunicationDeviceChangedListener(activity.mainExecutor, changed)
        removeRouteListener = { audio.removeOnCommunicationDeviceChangedListener(changed) }
      }
    }
  }

  @Suppress("DEPRECATION")
  fun setCallActive(active: Boolean) {
    if (callActive == active) return
    callActive = active
    if (!active) stopCapture()
    try {
      if (active) {
        previousMode = audio.mode
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        selectedRoute?.let { selectRoute(it) }
      } else {
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
        else audio.isSpeakerphoneOn = false
        if (audio.mode == AudioManager.MODE_IN_COMMUNICATION) audio.mode = previousMode
      }
    } catch (_: Exception) { /* o fabricante pode recusar a mudança de modo */ }
    if (!active) selectedRoute = null
    notifyAudio()
  }

  private fun communicationDevices(): List<AudioDeviceInfo> = if (Build.VERSION.SDK_INT >= 31) audio.availableCommunicationDevices
    else audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()

  private fun routeId(device: AudioDeviceInfo): String = when (device.type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "phone"
    else -> "device:${device.id}"
  }
  private fun routeLabel(device: AudioDeviceInfo): String = when (device.type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Viva-voz"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Telefone"
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> "Fone com fio"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET -> "Bluetooth: ${device.productName}"
    else -> device.productName.toString()
  }
  private fun routes(): JSONArray {
    val available = communicationDevices().filter { it.isSink && (Build.VERSION.SDK_INT >= 31 || it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER || it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) }
    val actual = if (Build.VERSION.SDK_INT >= 31) audio.communicationDevice?.let { routeId(it) }
      else { @Suppress("DEPRECATION") if (audio.isSpeakerphoneOn) "speaker" else selectedRoute ?: "system" }
    val result = JSONArray()
    if (Build.VERSION.SDK_INT < 31) result.put(JSONObject().put("id", "system").put("label", "Padrão do Android / fone").put("selected", actual == "system"))
    available.distinctBy { routeId(it) }.sortedBy { when (routeId(it)) { "phone" -> 0; "speaker" -> 1; else -> 2 } }.forEach {
      result.put(JSONObject().put("id", routeId(it)).put("label", routeLabel(it)).put("selected", actual == routeId(it)))
    }
    return result
  }
  private fun selectRoute(id: String) {
    if (Build.VERSION.SDK_INT >= 31) {
      val device = communicationDevices().find { routeId(it) == id } ?: throw IllegalArgumentException("Essa saída de áudio não está disponível.")
      if (!audio.setCommunicationDevice(device)) throw IllegalStateException("O Android recusou essa saída de áudio.")
    } else {
      if (id !in setOf("system", "phone", "speaker")) throw IllegalArgumentException("Saída de áudio indisponível.")
      @Suppress("DEPRECATION")
      audio.isSpeakerphoneOn = id == "speaker"
    }
    selectedRoute = id
    notifyAudio()
  }
  private fun notifyAudio() {
    val reply = audioReply ?: return
    try { event(reply, "audio-routes", routes()) } catch (_: Exception) { /* saída desconectada */ }
  }

  fun screenPermissionResult(resultCode: Int, data: Intent?) {
    consentOutstanding = false
    val request = capture ?: return
    if (resultCode != Activity.RESULT_OK || data == null || !callActive) { stopCapture(); return }
    ScreenCaptureService.listener = { session, type, payload ->
      main.post {
        val current = capture
        if (closed || current?.session != session) return@post
        if (type == "started") {
          current.answered = true
          respond(current.reply, current.id, JSONObject())
        } else {
          event(current.reply, type, payload.put("session", session))
          if (type == "screen-ended") {
            if (!current.answered) fail(current.reply, current.id, "O Android não conseguiu iniciar a transmissão.")
            capture = null
          }
        }
      }
    }
    try { ScreenCaptureService.start(activity, request.session, resultCode, data) }
    catch (_: Exception) { stopCapture() }
  }
  private fun stopCapture() {
    val current = capture ?: return
    capture = null
    ScreenCaptureService.stop(activity, current.session)
    if (!current.answered) fail(current.reply, current.id, "Transmissão cancelada.")
    event(current.reply, "screen-ended", JSONObject().put("session", current.session))
  }
  private fun post(reply: JavaScriptReplyProxy, message: JSONObject) {
    if (closed) return
    val url = try { android.net.Uri.parse(webView.url) } catch (_: Exception) { return }
    if ("${url.scheme}://${url.authority}" !in allowedOrigins) return
    try { reply.postMessage(message.toString()) } catch (_: Exception) { /* a página foi fechada */ }
  }
  private fun respond(reply: JavaScriptReplyProxy, id: String, payload: Any) = post(reply, JSONObject().put("id", id).put("ok", true).put("payload", payload))
  private fun fail(reply: JavaScriptReplyProxy, id: String, error: String) = post(reply, JSONObject().put("id", id).put("ok", false).put("error", error))
  private fun event(reply: JavaScriptReplyProxy, name: String, payload: Any) = post(reply, JSONObject().put("event", name).put("payload", payload))

  fun close() {
    setCallActive(false)
    stopCapture()
    closed = true
    audioReply = null
    audio.unregisterAudioDeviceCallback(devicesChanged)
    removeRouteListener?.invoke()
    removeRouteListener = null
    ScreenCaptureService.listener = null
  }
}
