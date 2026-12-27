package com.rtmpspush.stream

import java.util.concurrent.CopyOnWriteArraySet

object StreamStateBus {

  interface Listener {
    fun onStateChanged(state: String, reconnectAttempt: Int, errorMessage: String?)
    fun onTelemetry(bitrateKbps: Int, droppedFrames: Int, fps: Int)
  }

  @Volatile var state: String = "idle"
    private set

  @Volatile var reconnectAttempt: Int = 0
    private set

  @Volatile var errorMessage: String? = null
    private set

  @Volatile var bitrateKbps: Int = 0
    private set

  @Volatile var droppedFrames: Int = 0
    private set

  @Volatile var fps: Int = 0
    private set

  @Volatile var activeEngine: RtmpEncoderEngine? = null

  @Volatile var customTopBannerBase64: String? = null
  @Volatile var customBottomBannerBase64: String? = null

  private val listeners = CopyOnWriteArraySet<Listener>()

  fun addListener(listener: Listener) {
    listeners.add(listener)
  }

  fun removeListener(listener: Listener) {
    listeners.remove(listener)
  }

  fun updateState(newState: String, attempt: Int = 0, error: String? = null) {
    state = newState
    reconnectAttempt = attempt
    errorMessage = error
    if (newState == "idle") {
      bitrateKbps = 0
      droppedFrames = 0
      fps = 0
    }
    listeners.forEach { it.onStateChanged(newState, attempt, error) }
  }

  fun updateTelemetry(bitrate: Int, dropped: Int, currentFps: Int) {
    bitrateKbps = bitrate
    droppedFrames = dropped
    fps = currentFps
    listeners.forEach { it.onTelemetry(bitrate, dropped, currentFps) }
  }
}
