package com.opendiscord.concord

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min
import kotlin.math.roundToInt

/** Uma autorização por sessão; mantém um único VirtualDisplay e redimensiona ao girar a tela. */
class ScreenCaptureService : Service() {
  private var projection: MediaProjection? = null
  private var display: VirtualDisplay? = null
  private var reader: ImageReader? = null
  private var worker: HandlerThread? = null
  private var workerHandler: Handler? = null
  private var session: String? = null
  private var width = 0
  private var height = 0
  private val stopping = AtomicBoolean(false)
  private val frameQueued = AtomicBoolean(false)
  private val main = Handler(android.os.Looper.getMainLooper())
  private var lastFrame = 0L
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP) { stopSelf(); return START_NOT_STICKY }
    if (projection != null || intent == null) return START_NOT_STICKY
    session = intent.getStringExtra("session")
    if (session == null || session != activeSession) { stopSelf(); return START_NOT_STICKY }
    try {
      val notifications = getSystemService(NotificationManager::class.java)
      notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Transmissão de tela", NotificationManager.IMPORTANCE_LOW))
      val open = PendingIntent.getActivity(this, 20, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val stop = PendingIntent.getService(this, 21, Intent(this, ScreenCaptureService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle("Transmitindo sua tela").setContentText("O Concord está compartilhando a tela na chamada.")
        .setOngoing(true).setContentIntent(open).addAction(0, "Parar transmissão", stop).build()
      ServiceCompat.startForeground(this, 2, notification, if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
      val data = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra("grant", Intent::class.java)
        else { @Suppress("DEPRECATION") intent.getParcelableExtra<Intent>("grant") }
      if (data == null) throw IllegalStateException("Permissão de tela ausente")
      val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val media = manager.getMediaProjection(intent.getIntExtra("result", Activity.RESULT_CANCELED), data)
        ?: throw IllegalStateException("Permissão de tela recusada")
      projection = media
      worker = HandlerThread("ConcordScreen").also { it.start() }
      workerHandler = Handler(worker!!.looper)
      media.registerCallback(object : MediaProjection.Callback() {
        override fun onStop() { stopSelf() }
        override fun onCapturedContentResize(w: Int, h: Int) { resize(w, h) }
      }, Handler(mainLooper))
      val metrics = displayMetrics()
      resize(metrics.widthPixels, metrics.heightPixels)
      display = media.createVirtualDisplay("Concord screen", width, height, metrics.densityDpi,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader!!.surface, null, workerHandler)
      emit("started", JSONObject())
    } catch (_: Exception) { stopSelf() }
    return START_NOT_STICKY
  }

  @Suppress("DEPRECATION")
  private fun displayMetrics() = DisplayMetrics().also { (getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(it) }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (projection != null) { val metrics = displayMetrics(); resize(metrics.widthPixels, metrics.heightPixels) }
  }
  private fun resize(sourceWidth: Int, sourceHeight: Int) {
    if (stopping.get() || sourceWidth <= 0 || sourceHeight <= 0) return
    val scale = min(1.0, min(1280.0 / maxOf(sourceWidth, sourceHeight), 720.0 / minOf(sourceWidth, sourceHeight)))
    val w = (sourceWidth * scale).roundToInt().coerceAtLeast(2)
    val h = (sourceHeight * scale).roundToInt().coerceAtLeast(2)
    if (w == width && h == height) return
    width = w; height = h
    val old = reader
    val next = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
    next.setOnImageAvailableListener({ source ->
      val image = try { source.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
      try {
        val now = SystemClock.elapsedRealtime()
        if (stopping.get() || now - lastFrame < 67) return@setOnImageAvailableListener
        lastFrame = now
        val plane = image.planes[0]
        val paddedWidth = image.width + (plane.rowStride - plane.pixelStride * image.width) / plane.pixelStride
        val padded = Bitmap.createBitmap(paddedWidth, image.height, Bitmap.Config.ARGB_8888)
        var cropped: Bitmap? = null
        try {
          padded.copyPixelsFromBuffer(plane.buffer)
          cropped = Bitmap.createBitmap(padded, 0, 0, image.width, image.height)
          val bytes = ByteArrayOutputStream()
          cropped.compress(Bitmap.CompressFormat.JPEG, 65, bytes)
          emit("screen-frame", JSONObject().put("jpeg", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)).put("width", image.width).put("height", image.height))
        } finally { if (cropped !== padded) cropped?.recycle(); padded.recycle() }
      } catch (_: Exception) { /* descarta um quadro inválido */ }
      finally { image.close() }
    }, workerHandler)
    reader = next
    display?.resize(w, h, resources.displayMetrics.densityDpi)
    display?.surface = next.surface
    old?.close()
  }
  private fun emit(type: String, payload: JSONObject) {
    val id = session ?: return
    if (stopping.get()) return
    if (type == "screen-frame") {
      if (!frameQueued.compareAndSet(false, true)) return
      main.post {
        try { if (!stopping.get()) listener?.invoke(id, type, payload) }
        finally { frameQueued.set(false) }
      }
    } else listener?.invoke(id, type, payload)
  }
  override fun onDestroy() {
    if (stopping.compareAndSet(false, true)) {
      display?.release(); display = null
      reader?.close(); reader = null
      projection?.stop(); projection = null
      worker?.quitSafely(); worker = null
      val id = session
      if (activeSession == id) activeSession = null
      if (id != null) listener?.invoke(id, "screen-ended", JSONObject())
    }
    super.onDestroy()
  }
  companion object {
    private const val CHANNEL = "screen-capture"
    private const val STOP = "concord.stop-screen"
    @Volatile var listener: ((String, String, JSONObject) -> Unit)? = null
    @Volatile private var activeSession: String? = null
    fun start(context: Context, session: String, result: Int, grant: Intent) {
      activeSession = session
      ContextCompat.startForegroundService(context, Intent(context, ScreenCaptureService::class.java).putExtra("session", session).putExtra("result", result).putExtra("grant", grant))
    }
    fun stop(context: Context, session: String) {
      if (activeSession != session) return
      activeSession = null
      context.stopService(Intent(context, ScreenCaptureService::class.java))
    }
  }
}
