package com.rtmpspush.stream

import android.content.Context
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.Looper
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.sources.audio.MicrophoneSource
import com.pedro.encoder.input.sources.video.NoVideoSource
import com.pedro.encoder.input.sources.video.ScreenSource
import com.pedro.extrasources.CameraXSource
import com.pedro.library.generic.GenericStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class StreamConfig(
  val ingestUrl: String,
  val streamKey: String,
  val resolution: String,
  val fps: Int,
  val bitrateKbps: Int,
  val sourceMode: String,
  val aspectRatio: String = "16:9",
)

class RtmpEncoderEngine(
  private val context: Context,
  private val onStatusTextChanged: (String) -> Unit,
) : ConnectChecker {

  private val mainHandler = Handler(Looper.getMainLooper())
  private val backoffDelaysMs = longArrayOf(1000L, 2000L, 4000L, 10000L)
  private val reconnectIndex = AtomicInteger(0)
  private val isUserStopping = AtomicBoolean(false)
  private val droppedFramesCount = AtomicInteger(0)

  private var genericStream: GenericStream? = null
  private var currentConfig: StreamConfig? = null
  private var currentTargetUrl: String? = null
  private var currentBitrateKbps: Int = 0
  private var telemetryRunnable: Runnable? = null
  private var reconnectRunnable: Runnable? = null

  fun validateRtmpsTarget(ingestUrl: String, streamKey: String): String {
    val cleanUrl = ingestUrl.trim().trimEnd('/')
    val cleanKey = streamKey.trim()
    require(cleanUrl.startsWith("rtmps://")) {
      "Ingest URL must start with rtmps://"
    }
    val withoutScheme = cleanUrl.removePrefix("rtmps://")
    require(withoutScheme.contains("/") && !withoutScheme.endsWith("/")) {
      "Ingest URL must include host and application path (e.g. rtmps://a.rtmps.youtube.com/live2)"
    }
    require(cleanKey.isNotEmpty() && !cleanKey.any { it.isWhitespace() }) {
      "Stream key is invalid"
    }
    return "$cleanUrl/$cleanKey"
  }

  fun start(config: StreamConfig, mediaProjection: MediaProjection? = null) {
    // Ensure any previous session on the same or another slot is cleanly torn down first
    stopInternal(emitIdle = false)
    isUserStopping.set(false)
    reconnectIndex.set(0)
    droppedFramesCount.set(0)
    currentConfig = config

    val fullUrl = try {
      validateRtmpsTarget(config.ingestUrl, config.streamKey)
    } catch (e: IllegalArgumentException) {
      StreamStateBus.updateState("error", 0, e.message ?: "Invalid RTMPS URL or key")
      return
    }
    currentTargetUrl = fullUrl

    StreamStateBus.updateState("connecting", 0, null)
    onStatusTextChanged("Connecting to YouTube RTMPS...")

    try {
      val videoSource = if (config.sourceMode == "screen") {
        NoVideoSource()
      } else {
        CameraXSource(context)
      }

      val stream = GenericStream(context, this, videoSource, MicrophoneSource())
      genericStream = stream

      val (baseW, baseH) = when (config.resolution) {
        "1080p30", "1080p60" -> 1920 to 1080
        else -> 1280 to 720
      }
      val (width, height) = if (config.aspectRatio == "9:16") {
        baseH to baseW
      } else {
        baseW to baseH
      }
      val clampedFps = config.fps.coerceIn(15, 60)
      val clampedBitrateKbps = config.bitrateKbps.coerceIn(1000, 10000)

      if (config.sourceMode == "screen") {
        val projection = mediaProjection
          ?: throw IllegalStateException("MediaProjection permission is required for screen capture")
        stream.getGlInterface().setForceRender(true, clampedFps)
        stream.getGlInterface().setCameraOrientation(0)
        stream.changeVideoSource(ScreenSource(context, projection))
      }

      val videoPrepared = stream.prepareVideo(
        width,
        height,
        clampedBitrateKbps * 1000,
        clampedFps,
        2,
        0,
      )
      val audioPrepared = stream.prepareAudio(44100, true, 128 * 1000)

      if (!videoPrepared || !audioPrepared) {
        StreamStateBus.updateState("error", 0, "Failed to initialize hardware H.264/AAC encoder")
        stopInternal(emitIdle = false)
        return
      }

      stream.startStream(fullUrl)
      startTelemetryLoop(clampedFps)
    } catch (e: Exception) {
      StreamStateBus.updateState("error", 0, e.message ?: "Unable to start RTMPS encoder")
      stopInternal(emitIdle = false)
    }
  }

  fun switchCamera(): Boolean {
    val source = genericStream?.videoSource
    if (source is CameraXSource) {
      source.switchCamera()
      return true
    }
    return false
  }

  fun stop() {
    isUserStopping.set(true)
    stopInternal(emitIdle = true)
  }

  private fun stopInternal(emitIdle: Boolean) {
    reconnectRunnable?.let { mainHandler.removeCallbacks(it) }
    reconnectRunnable = null
    telemetryRunnable?.let { mainHandler.removeCallbacks(it) }
    telemetryRunnable = null

    try {
      genericStream?.let { stream ->
        if (stream.isStreaming) {
          stream.stopStream()
        }
        stream.release()
      }
    } catch (_: Exception) {
      // Ignore release exceptions on teardown
    }
    genericStream = null
    currentTargetUrl = null
    currentBitrateKbps = 0

    if (emitIdle) {
      StreamStateBus.updateState("idle", 0, null)
    }
  }

  private fun startTelemetryLoop(targetFps: Int) {
    telemetryRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable = object : Runnable {
      override fun run() {
        val stream = genericStream ?: return
        if (stream.isStreaming) {
          StreamStateBus.updateTelemetry(
            bitrate = currentBitrateKbps,
            dropped = droppedFramesCount.get(),
            currentFps = targetFps,
          )
        }
        mainHandler.postDelayed(this, 1000L)
      }
    }
    telemetryRunnable = runnable
    mainHandler.postDelayed(runnable, 1000L)
  }

  private fun scheduleReconnect(reason: String) {
    if (isUserStopping.get()) return
    val attemptIdx = reconnectIndex.getAndIncrement()
    if (attemptIdx >= backoffDelaysMs.size) {
      StreamStateBus.updateState("error", attemptIdx, "RTMPS connection lost: $reason")
      onStatusTextChanged("Stream error: $reason")
      stopInternal(emitIdle = false)
      return
    }

    val delayMs = backoffDelaysMs[attemptIdx]
    val attemptNumber = attemptIdx + 1
    StreamStateBus.updateState("reconnecting", attemptNumber, reason)
    onStatusTextChanged("Reconnecting (attempt $attemptNumber/${backoffDelaysMs.size})...")

    val runnable = Runnable {
      val url = currentTargetUrl ?: return@Runnable
      val stream = genericStream ?: return@Runnable
      if (!isUserStopping.get()) {
        try {
          if (stream.isStreaming) {
            stream.stopStream()
          }
          stream.startStream(url)
        } catch (e: Exception) {
          scheduleReconnect(e.message ?: "Reconnect failed")
        }
      }
    }
    reconnectRunnable = runnable
    mainHandler.postDelayed(runnable, delayMs)
  }

  override fun onConnectionStarted(url: String) {
    if (!isUserStopping.get()) {
      StreamStateBus.updateState("connecting", reconnectIndex.get(), null)
    }
  }

  override fun onConnectionSuccess() {
    reconnectIndex.set(0)
    StreamStateBus.updateState("live", 0, null)
    onStatusTextChanged("Live on YouTube RTMPS")
  }

  override fun onConnectionFailed(reason: String) {
    droppedFramesCount.incrementAndGet()
    if (!isUserStopping.get()) {
      scheduleReconnect(reason)
    }
  }

  override fun onNewBitrate(bitrate: Long) {
    currentBitrateKbps = (bitrate / 1000L).toInt().coerceAtLeast(0)
  }

  override fun onDisconnect() {
    if (!isUserStopping.get() && StreamStateBus.state == "live") {
      scheduleReconnect("Disconnected by remote ingest")
    }
  }

  override fun onAuthError() {
    isUserStopping.set(true)
    StreamStateBus.updateState("error", 0, "RTMPS stream key rejected by ingest server")
    onStatusTextChanged("Auth error: check stream key")
    stopInternal(emitIdle = false)
  }

  override fun onAuthSuccess() {
    // Handled via onConnectionSuccess
  }
}
