package com.opendiscord.concord

import android.app.AlertDialog
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Atualização automática do APK.
 *
 * 1. Ao abrir/voltar ao app (no máximo a cada 3 h), consulta GET /api/android/latest no servidor.
 * 2. Se o versionCode publicado for maior que o instalado, baixa o APK em segundo plano.
 * 3. Confere o SHA-256 do latest.json, o pacote, a versão e se a assinatura é a mesma do app
 *    instalado (o Android recusaria de qualquer forma; assim nem pergunta).
 * 4. Fora de chamada, pergunta "Instalar agora?" e instala por cima com o PackageInstaller. Na
 *    primeira vez o Android pede para liberar "instalar apps desta fonte" e confirma a instalação;
 *    depois que o próprio Concord passa a ser quem instalou, o Android 12+ pode dispensar a confirmação.
 */
class AppUpdater(private val activity: MainActivity) {
  private val io = Executors.newSingleThreadExecutor()
  private val prefs = activity.getSharedPreferences("concord-update", Context.MODE_PRIVATE)
  private val dir = File(activity.cacheDir, "updates")
  @Volatile private var checking = false
  /** APK baixado e conferido, esperando a pessoa aceitar. */
  @Volatile private var ready: Ready? = null
  /** Versão que a pessoa adiou ("Depois") nesta abertura do app. */
  private var postponedCode = -1L
  private var dialog: AlertDialog? = null
  /** A pessoa aceitou, mas falta liberar "instalar apps desconhecidos" nas configurações. */
  private var installAfterPermission = false
  private var inCall = false

  private data class Ready(val file: File, val version: String, val versionCode: Long)

  /** onResume da MainActivity. */
  fun onResume(serverOrigin: String?) {
    if (installAfterPermission) {
      installAfterPermission = false
      if (canInstall()) ready?.let { install(it) }
    }
    maybePrompt()
    val now = System.currentTimeMillis()
    if (checking || now - prefs.getLong("lastCheck", 0) < CHECK_EVERY_MS) return
    checking = true
    val origin = serverOrigin ?: DEFAULT_ORIGIN
    io.execute {
      try {
        check(origin)
        prefs.edit().putLong("lastCheck", System.currentTimeMillis()).apply()
      } catch (error: Exception) {
        Log.w(TAG, "Falha ao procurar atualização", error)
      } finally {
        checking = false
      }
    }
  }

  fun setInCall(active: Boolean) {
    inCall = active
    if (!active) maybePrompt()
  }

  fun close() {
    dialog?.dismiss()
    dialog = null
    io.shutdownNow()
  }

  private fun installedCode(): Long {
    val info = packageInfo(activity.packageName, 0)
    return if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
  }

  private fun check(origin: String) {
    val latest = fetchLatest(origin) ?: return cleanup(null)
    val code = latest.getLong("versionCode")
    if (code <= installedCode()) return cleanup(null)
    val sha = latest.getString("sha256").lowercase()
    val url = URL(latest.getString("url"))
    // Só baixa do mesmo servidor (https) de onde veio a resposta.
    if (url.protocol != "https" || url.host != URL(origin).host) throw SecurityException("Endereço do APK fora do servidor: $url")
    val file = File(dir, "Concord-$code.apk")
    cleanup(file)
    if (!(file.exists() && sha256(file) == sha)) download(url, file, sha)
    verifyApk(file, code)
    ready = Ready(file, latest.optString("version", code.toString()), code)
    activity.runOnUiThread { maybePrompt() }
  }

  private fun fetchLatest(origin: String): JSONObject? {
    val conn = URL("$origin/api/android/latest").openConnection() as HttpURLConnection
    conn.connectTimeout = 15_000
    conn.readTimeout = 15_000
    try {
      if (conn.responseCode == 204) return null
      if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode}")
      return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
    } finally {
      conn.disconnect()
    }
  }

  private fun download(url: URL, file: File, sha: String) {
    dir.mkdirs()
    val part = File(dir, file.name + ".part")
    val conn = url.openConnection() as HttpURLConnection
    conn.connectTimeout = 15_000
    conn.readTimeout = 60_000
    try {
      if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode} ao baixar o APK")
      val digest = MessageDigest.getInstance("SHA-256")
      conn.inputStream.use { input ->
        part.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            digest.update(buffer, 0, n)
            output.write(buffer, 0, n)
          }
        }
      }
      if (hex(digest.digest()) != sha) {
        part.delete()
        throw SecurityException("SHA-256 do APK não confere")
      }
      file.delete()
      if (!part.renameTo(file)) throw IllegalStateException("Não consegui salvar o APK")
    } finally {
      conn.disconnect()
      part.delete()
    }
  }

  /** Pacote, versão e assinatura iguais às do app instalado. */
  private fun verifyApk(file: File, code: Long) {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES
    val apk = activity.packageManager.getPackageArchiveInfo(file.path, flags)
    val ok = apk != null && apk.packageName == activity.packageName &&
      (if (Build.VERSION.SDK_INT >= 28) apk.longVersionCode else @Suppress("DEPRECATION") apk.versionCode.toLong()) == code &&
      signatures(apk).isNotEmpty() && signatures(apk) == signatures(packageInfo(activity.packageName, flags))
    if (!ok) {
      file.delete()
      throw SecurityException("APK publicado não é do Concord ou foi assinado com outra chave")
    }
  }

  private fun signatures(info: PackageInfo): Set<String> {
    val list = if (Build.VERSION.SDK_INT >= 28) {
      val signing = info.signingInfo ?: return emptySet()
      if (signing.hasMultipleSigners()) signing.apkContentsSigners else signing.signingCertificateHistory
    } else {
      @Suppress("DEPRECATION") info.signatures
    }
    return list?.map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }?.toSet() ?: emptySet()
  }

  private fun packageInfo(name: String, flags: Int): PackageInfo =
    if (Build.VERSION.SDK_INT >= 33) activity.packageManager.getPackageInfo(name, PackageManager.PackageInfoFlags.of(flags.toLong()))
    else @Suppress("DEPRECATION") activity.packageManager.getPackageInfo(name, flags)

  /** Apaga APKs antigos (e todos, se keep for null). */
  private fun cleanup(keep: File?) {
    dir.listFiles()?.forEach { if (it != keep) it.delete() }
    if (keep == null) ready = null
  }

  private fun maybePrompt() {
    val update = ready ?: return
    if (inCall || dialog?.isShowing == true || update.versionCode == postponedCode) return
    if (activity.isFinishing || activity.isDestroyed) return
    dialog = AlertDialog.Builder(activity)
      .setTitle("Atualização do Concord")
      .setMessage("A versão ${update.version} já foi baixada. Instalar agora? O app fecha por alguns segundos durante a instalação.")
      .setPositiveButton("Instalar") { _, _ -> install(update) }
      .setNegativeButton("Depois") { _, _ -> postponedCode = update.versionCode }
      .setOnCancelListener { postponedCode = update.versionCode }
      .show()
  }

  private fun canInstall() = Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()

  private fun install(update: Ready) {
    if (!canInstall()) {
      AlertDialog.Builder(activity)
        .setTitle("Permitir atualizações")
        .setMessage("Para instalar a versão nova, o Android precisa que você permita que o Concord instale apps. Ative \"Permitir desta fonte\" na próxima tela e volte ao Concord.")
        .setPositiveButton("Abrir configurações") { _, _ ->
          installAfterPermission = true
          activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
        }
        .setNegativeButton("Agora não") { _, _ -> postponedCode = update.versionCode }
        .show()
      return
    }
    if (!update.file.exists()) {
      ready = null
      return
    }
    io.execute {
      try {
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(activity.packageName)
        params.setSize(update.file.length())
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
          update.file.inputStream().use { input ->
            session.openWrite("concord.apk", 0, update.file.length()).use { output ->
              input.copyTo(output)
              session.fsync(output)
            }
          }
          val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
          val intent = Intent(activity, UpdateInstallReceiver::class.java).setPackage(activity.packageName)
          session.commit(PendingIntent.getBroadcast(activity, id, intent, flags).intentSender)
        }
      } catch (error: Exception) {
        Log.w(TAG, "Falha ao instalar atualização", error)
        activity.runOnUiThread { Toast.makeText(activity, "Não foi possível instalar a atualização.", Toast.LENGTH_LONG).show() }
      }
    }
  }

  companion object {
    private const val TAG = "ConcordUpdate"
    private const val CHECK_EVERY_MS = 3 * 60 * 60 * 1000L
    /** O mesmo endereço que o app abre (frontendDist do tauri.conf.json). */
    const val DEFAULT_ORIGIN = "https://servidor-opendiscord.ul1ge4.easypanel.host"
    val ALLOWED_ORIGINS = setOf("https://appconcord.com.br", DEFAULT_ORIGIN)

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
    private fun sha256(file: File): String {
      val digest = MessageDigest.getInstance("SHA-256")
      file.inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val n = input.read(buffer)
          if (n < 0) break
          digest.update(buffer, 0, n)
        }
      }
      return hex(digest.digest())
    }
  }
}

/** Resposta do PackageInstaller: abre a confirmação do Android ou avisa se falhou. */
class UpdateInstallReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
          else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
        confirm?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      }
      PackageInstaller.STATUS_SUCCESS -> Unit
      PackageInstaller.STATUS_FAILURE_ABORTED -> Unit
      else -> {
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        Log.w("ConcordUpdate", "Instalação falhou: $message")
        Toast.makeText(context, "Não foi possível instalar a atualização.", Toast.LENGTH_LONG).show()
      }
    }
  }
}
