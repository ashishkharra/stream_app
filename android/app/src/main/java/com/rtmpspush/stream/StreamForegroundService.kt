package com.rtmpspush.stream

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.rtmpspush.MainActivity

class StreamForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "rtmps_push_stream_channel"
    const val NOTIFICATION_ID = 4101

    const val ACTION_START_STREAM = "com.rtmpspush.action.START_STREAM"
    const val ACTION_STOP_STREAM = "com.rtmpspush.action.STOP_STREAM"

    const val EXTRA_INGEST_URL = "ingestUrl"
    const val EXTRA_STREAM_KEY = "streamKey"
    const val EXTRA_RESOLUTION = "resolution"
    const val EXTRA_FPS = "fps"
    const val EXTRA_BITRATE_KBPS = "bitrateKbps"
    const val EXTRA_SOURCE_MODE = "sourceMode"
    const val EXTRA_ASPECT_RATIO = "aspectRatio"
    const val EXTRA_AUDIO_MODE = "audioMode"
    const val EXTRA_ZOOM = "zoom"
    const val EXTRA_PAN_X = "panX"
    const val EXTRA_PAN_Y = "panY"
    const val EXTRA_PROJECTION_RESULT_CODE = "projectionResultCode"
    const val EXTRA_PROJECTION_DATA = "projectionData"
  }

  private var engine: RtmpEncoderEngine? = null
  private var overlayManager: FloatingOverlayManager? = null

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    engine = RtmpEncoderEngine(applicationContext) { statusText ->
      updateNotification(statusText)
    }
    overlayManager = FloatingOverlayManager(
      context = applicationContext,
      onToggleMute = { engine?.toggleMute() ?: false },
      onStopRequested = { stopStreamingAndSelf() },
    )
    StreamStateBus.activeEngine = engine
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP_STREAM -> {
        stopStreamingAndSelf()
        return START_NOT_STICKY
      }
      ACTION_START_STREAM -> {
        val ingestUrl = intent.getStringExtra(EXTRA_INGEST_URL) ?: ""
        val streamKey = intent.getStringExtra(EXTRA_STREAM_KEY) ?: ""
        val resolution = intent.getStringExtra(EXTRA_RESOLUTION) ?: "720p30"
        val fps = intent.getIntExtra(EXTRA_FPS, 30)
        val bitrateKbps = intent.getIntExtra(EXTRA_BITRATE_KBPS, 3500)
        val sourceMode = intent.getStringExtra(EXTRA_SOURCE_MODE) ?: "camera"
        val aspectRatio = intent.getStringExtra(EXTRA_ASPECT_RATIO) ?: "16:9"
        val audioMode = intent.getStringExtra(EXTRA_AUDIO_MODE) ?: "game_and_mic"
        val zoom = intent.getFloatExtra(EXTRA_ZOOM, 1.0f)
        val panX = intent.getFloatExtra(EXTRA_PAN_X, 50.0f)
        val panY = intent.getFloatExtra(EXTRA_PAN_Y, 50.0f)

        val notification = buildNotification("Starting RTMPS stream...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val serviceType = if (sourceMode == "screen") {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION or
              ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
          } else {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or
              ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
          }
          startForeground(NOTIFICATION_ID, notification, serviceType)
        } else {
          startForeground(NOTIFICATION_ID, notification)
        }

        val mediaProjection = if (sourceMode == "screen") {
          val resultCode = intent.getIntExtra(EXTRA_PROJECTION_RESULT_CODE, Activity.RESULT_CANCELED)
          val dataIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA, Intent::class.java)
          } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_PROJECTION_DATA)
          }
          if (resultCode == Activity.RESULT_OK && dataIntent != null) {
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mgr.getMediaProjection(resultCode, dataIntent)
          } else {
            null
          }
        } else {
          null
        }

        engine?.start(
          StreamConfig(
            ingestUrl = ingestUrl,
            streamKey = streamKey,
            resolution = resolution,
            fps = fps,
            bitrateKbps = bitrateKbps,
            sourceMode = sourceMode,
            aspectRatio = aspectRatio,
            audioMode = audioMode,
            zoom = zoom,
            panX = panX,
            panY = panY,
          ),
          mediaProjection,
        )
        overlayManager?.show()
      }
    }
    return START_STICKY
  }

  private fun stopStreamingAndSelf() {
    overlayManager?.hide()
    engine?.stop()
    StreamStateBus.activeEngine = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  override fun onDestroy() {
    overlayManager?.hide()
    engine?.stop()
    StreamStateBus.activeEngine = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "RTMPS Live Stream",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Persistent notification while streaming via RTMPS"
      }
      val mgr = getSystemService(NotificationManager::class.java)
      mgr.createNotificationChannel(channel)
    }
  }

  private fun updateNotification(statusText: String) {
    val mgr = getSystemService(NotificationManager::class.java)
    mgr.notify(NOTIFICATION_ID, buildNotification(statusText))
  }

  private fun buildNotification(statusText: String): Notification {
    val openAppIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPendingIntent = PendingIntent.getActivity(
      this,
      0,
      openAppIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val stopIntent = Intent(this, StreamForegroundService::class.java).apply {
      action = ACTION_STOP_STREAM
    }
    val stopPendingIntent = PendingIntent.getService(
      this,
      1,
      stopIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("PulseCast")
      .setContentText(statusText)
      .setSmallIcon(android.R.drawable.presence_video_online)
      .setOngoing(true)
      .setContentIntent(openPendingIntent)
      .addAction(android.R.drawable.ic_media_pause, "Stop", stopPendingIntent)
      .build()
  }
}
