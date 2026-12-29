package com.rtmpspush.stream

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Rect
import android.media.MediaCodecInfo
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.util.Base64
import android.util.Log
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.gl.render.filters.CropFilterRender
import com.pedro.encoder.input.gl.render.filters.NoFilterRender
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.encoder.input.sources.audio.InternalAudioSource
import com.pedro.encoder.input.sources.audio.MicrophoneSource
import com.pedro.encoder.input.sources.audio.MixAudioSource
import com.pedro.encoder.input.sources.video.NoVideoSource
import com.pedro.encoder.input.sources.video.ScreenSource
import com.pedro.encoder.utils.CodecUtil
import com.pedro.encoder.utils.gl.AspectRatioMode
import com.pedro.extrasources.CameraXSource
import com.pedro.library.generic.GenericStream
import com.rtmpspush.R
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
  val audioMode: String = "game_and_mic",
  val zoom: Float = 1.0f,
  val panX: Float = 50.0f,
  val panY: Float = 50.0f,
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
  private var cropFilter: CropFilterRender? = null
  private var audioHandlerThread: HandlerThread? = null
  private var targetBitrateBps: Int = 6_000_000
  private var dynamicBitrateBps: Int = 6_000_000
  private var consecutiveCongestionSecs: Int = 0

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

      val audioSource = if (config.sourceMode == "screen" && mediaProjection != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        when (config.audioMode) {
          "game_only" -> InternalAudioSource(mediaProjection)
          "mic_only" -> MicrophoneSource()
          else -> MixAudioSource(mediaProjection)
        }
      } else {
        MicrophoneSource()
      }

      val stream = GenericStream(context, this, videoSource, audioSource)
      genericStream = stream

      val (baseW, baseH) = when (config.resolution) {
        "1080p30", "1080p60", "1080p60_10m", "1080p60_12m" -> 1920 to 1080
        else -> 1280 to 720
      }
      val isShorts = config.aspectRatio == "9:16"
      val (reqW, reqH) = if (isShorts) baseH to baseW else baseW to baseH
      val reqFps = config.fps.coerceIn(15, 60)
      val reqBitrateBps = config.bitrateKbps.coerceIn(1000, 12000) * 1000

      // Force hardware MediaCodec for video, compatible codec for AAC audio (AAC is software c2.android.aac.encoder on Android)
      stream.forceCodecType(CodecUtil.CodecType.HARDWARE, CodecUtil.CodecType.FIRST_COMPATIBLE_FOUND)

      val candidate = HardwareEncoderHelper.selectValidatedCandidate(
        requestedWidth = reqW,
        requestedHeight = reqH,
        requestedFps = reqFps,
        requestedBitrateBps = reqBitrateBps,
        isShorts = isShorts,
      )
      val width = candidate?.width ?: reqW
      val height = candidate?.height ?: reqH
      val clampedFps = candidate?.fps ?: reqFps
      val finalBitrateBps = candidate?.targetBitrateBps ?: reqBitrateBps
      targetBitrateBps = finalBitrateBps
      dynamicBitrateBps = finalBitrateBps
      consecutiveCongestionSecs = 0

      if (config.sourceMode == "screen") {
        val projection = mediaProjection
          ?: throw IllegalStateException("MediaProjection permission is required for screen capture")
        stream.getGlInterface().setForceRender(true, clampedFps)
        stream.getGlInterface().setCameraOrientation(0)
        stream.changeVideoSource(ScreenSource(context, projection))
      }

      // Prepare video with iFrameInterval = 1s and validated High Profile (safe fallback to default)
      val videoPrepared = try {
        if (candidate != null && candidate.profile > 0) {
          stream.prepareVideo(
            width,
            height,
            finalBitrateBps,
            clampedFps,
            1,
            0,
            candidate.profile,
            candidate.level,
          )
        } else {
          stream.prepareVideo(width, height, finalBitrateBps, clampedFps, 1, 0)
        }
      } catch (e: Exception) {
        Log.w("PulseCastEncoder", "High profile prepareVideo failed, falling back to default: ${e.message}")
        stream.prepareVideo(width, height, finalBitrateBps, clampedFps, 1, 0)
      }

      // Prepare AAC-LC 44.1kHz 128kbps stereo on dedicated high-priority audio thread
      audioHandlerThread?.quitSafely()
      val audioThread = HandlerThread("PulseCastAudio", Process.THREAD_PRIORITY_AUDIO).apply { start() }
      audioHandlerThread = audioThread
      var audioPrepared = false
      val latch = java.util.concurrent.CountDownLatch(1)
      Handler(audioThread.looper).post {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        audioPrepared = stream.prepareAudio(44100, true, 128 * 1000)
        latch.countDown()
      }
      latch.await()

      if (!videoPrepared || !audioPrepared) {
        StreamStateBus.updateState("error", 0, "Failed to initialize hardware H.264/AAC encoder")
        stopInternal(emitIdle = false)
        return
      }

      if (config.aspectRatio == "9:16") {
        applyCropZoom(config.zoom, config.panX, config.panY)
        applyShortsBanners(stream)
      } else if (config.zoom > 1.01f) {
        applyCropZoom(config.zoom, config.panX, config.panY)
      }
      stream.startStream(fullUrl)
      startTelemetryLoop(clampedFps)
    } catch (e: Exception) {
      StreamStateBus.updateState("error", 0, e.message ?: "Unable to start RTMPS encoder")
      stopInternal(emitIdle = false)
    }
  }

  fun applyCropZoom(zoom: Float, panX: Float, panY: Float) {
    val stream = genericStream ?: return
    val gl = stream.getGlInterface()
    val safeZoom = zoom.coerceIn(0.5f, 2.5f)
    val isShorts = currentConfig?.aspectRatio == "9:16"

    if (!isShorts && safeZoom <= 1.01f) {
      cropFilter = null
      if (gl.filtersCount() > 0) {
        gl.setFilter(0, NoFilterRender())
      } else {
        gl.addFilter(NoFilterRender())
      }
      return
    }

    // In 9:16 Shorts mode, 46% base gives a wide BGMI FOV with zero stretching (widthPct == heightPct)
    val widthPct = if (isShorts) {
      (46f / safeZoom).coerceIn(18f, 100f)
    } else {
      (100f / safeZoom).coerceIn(20f, 100f)
    }
    val heightPct = if (isShorts) {
      (46f / safeZoom).coerceIn(18f, 100f)
    } else {
      (100f / safeZoom).coerceIn(20f, 100f)
    }
    val leftPct = ((100f - widthPct) * (panX.coerceIn(0f, 100f) / 100f)).coerceIn(0f, 100f - widthPct)
    val topPct = ((100f - heightPct) * (panY.coerceIn(0f, 100f) / 100f)).coerceIn(0f, 100f - heightPct)

    val filter = cropFilter ?: CropFilterRender().also {
      cropFilter = it
      if (gl.filtersCount() > 0) {
        gl.setFilter(0, it)
      } else {
        gl.addFilter(it)
      }
    }
    filter.setCropArea(leftPct, topPct, widthPct, heightPct)
  }

  fun toggleMute(): Boolean {
    val source = genericStream?.audioSource
    if (source is MicrophoneSource) {
      if (source.isMuted()) {
        source.unMute()
        return false
      } else {
        source.mute()
        return true
      }
    }
    return false
  }

  private fun decodeBannerBitmap(customBase64: String?, fallbackResId: Int): Bitmap? {
    if (!customBase64.isNullOrBlank()) {
      try {
        val clean = customBase64.replace(Regex("^data:image/\\w+;base64,"), "")
        val bytes = Base64.decode(clean, Base64.DEFAULT)
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        if (bmp != null) return bmp
      } catch (_: Exception) {
        // Fallback to bundled drawable
      }
    }
    return BitmapFactory.decodeResource(context.resources, fallbackResId)
  }

  private fun applyShortsBanners(stream: GenericStream) {
    val gl = stream.getGlInterface()
    val topBmp = decodeBannerBitmap(StreamStateBus.customTopBannerBase64, R.drawable.shorts_top_banner)
    val bottomBmp = decodeBannerBitmap(StreamStateBus.customBottomBannerBase64, R.drawable.shorts_bottom_banner)

    // Combine top & bottom banners into ONE single 720x1280 ARGB_8888 overlay with transparent middle
    // This cuts GPU FBO render passes in half while BGMI is running!
    val combined = Bitmap.createBitmap(720, 1280, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(combined)
    topBmp?.let {
      canvas.drawBitmap(it, null, Rect(0, 0, 720, 282), null)
      it.recycle()
    }
    bottomBmp?.let {
      canvas.drawBitmap(it, null, Rect(0, 998, 720, 1280), null)
      it.recycle()
    }

    val overlayFilter = ImageObjectFilterRender().apply {
      setImage(combined)
      setScale(100f, 100f)
      setPosition(0f, 0f)
    }
    gl.addFilter(overlayFilter)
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
    cropFilter = null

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
    audioHandlerThread?.quitSafely()
    audioHandlerThread = null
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
          val hasCongestion = try {
            stream.getStreamClient().hasCongestion()
          } catch (_: Exception) {
            false
          }
          if (hasCongestion) {
            consecutiveCongestionSecs += 1
            if (consecutiveCongestionSecs > 2) {
              val minFloor = (targetBitrateBps * 60) / 100
              val nextBitrate = maxOf(minFloor, (dynamicBitrateBps * 85) / 100)
              if (nextBitrate < dynamicBitrateBps) {
                dynamicBitrateBps = nextBitrate
                stream.setVideoBitrateOnFly(nextBitrate)
              }
            }
          } else {
            consecutiveCongestionSecs = 0
            if (dynamicBitrateBps < targetBitrateBps) {
              val nextBitrate = minOf(targetBitrateBps, (dynamicBitrateBps * 110) / 100)
              dynamicBitrateBps = nextBitrate
              stream.setVideoBitrateOnFly(nextBitrate)
            }
          }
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
