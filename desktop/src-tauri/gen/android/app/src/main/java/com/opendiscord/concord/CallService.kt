package com.opendiscord.concord

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Mantém a chamada de voz viva com o app em segundo plano ou a tela apagada. Sem um serviço em
 * primeiro plano o Android corta o microfone e pode congelar a página. Aparece como o aviso
 * "Em chamada" (toque volta ao app) e só existe enquanto a pessoa está numa chamada.
 */
class CallService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Chamada de voz"
    createChannel()
    val open = PendingIntent.getActivity(
      this, 0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setContentTitle("Em chamada")
      .setContentText(title)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentIntent(open)
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .build()

    // Tipo "microfone" só vale com a permissão do microfone já dada; sem ela, só mantém a página viva.
    val micGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    val type = when {
      Build.VERSION.SDK_INT < 29 -> 0
      micGranted -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      else -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
    }
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
    } catch (e: Exception) {
      // Ex.: o Android recusou iniciar em segundo plano. A chamada segue enquanto o app estiver aberto.
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL) != null) return
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Chamada em andamento", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Mantém a voz ligada com o app em segundo plano"
        setShowBadge(false)
      },
    )
  }

  companion object {
    private const val CHANNEL = "chamada"
    private const val NOTIFICATION_ID = 1
    private const val EXTRA_TITLE = "title"

    fun start(context: Context, title: String?) {
      val intent = Intent(context, CallService::class.java).putExtra(EXTRA_TITLE, title)
      ContextCompat.startForegroundService(context, intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CallService::class.java))
    }
  }
}
