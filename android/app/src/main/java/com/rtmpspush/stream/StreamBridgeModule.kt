package com.rtmpspush.stream

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

class StreamBridgeModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext), StreamStateBus.Listener {

  companion object {
    const val NAME = "StreamBridge"
    private const val MEDIA_PROJECTION_REQUEST_CODE = 9402
  }

  private var pendingScreenProfile: ReadableMap? = null
  private var pendingScreenPromise: Promise? = null
  private var listenerCount = 0

  private val activityEventListener: ActivityEventListener =
    object : BaseActivityEventListener() {
      override fun onActivityResult(
        activity: Activity,
        requestCode: Int,
        resultCode: Int,
        data: Intent?,
      ) {
        if (requestCode != MEDIA_PROJECTION_REQUEST_CODE) return

        val profile = pendingScreenProfile
        val promise = pendingScreenPromise
        pendingScreenProfile = null
        pendingScreenPromise = null

        if (resultCode == Activity.RESULT_OK && data != null && profile != null) {
          launchForegroundService(profile, resultCode, data)
          promise?.resolve(true)
        } else {
          StreamStateBus.updateState("idle", 0, "Screen capture permission denied")
          promise?.reject("PERMISSION_DENIED", "Screen capture permission was denied.")
        }
      }
    }

  init {
    reactContext.addActivityEventListener(activityEventListener)
    StreamStateBus.addListener(this)
  }

  override fun getName(): String = NAME

  override fun invalidate() {
    StreamStateBus.removeListener(this)
    reactContext.removeActivityEventListener(activityEventListener)
    super.invalidate()
  }

  @ReactMethod
  fun startStream(profile: ReadableMap, promise: Promise) {
    val sourceMode = profile.getString("sourceMode") ?: "camera"
    if (sourceMode == "screen") {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.reject("NO_ACTIVITY", "Foreground activity is required to request screen capture.")
        return
      }
      pendingScreenProfile = profile
      pendingScreenPromise = promise
      val projectionManager =
        reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      activity.startActivityForResult(
        projectionManager.createScreenCaptureIntent(),
        MEDIA_PROJECTION_REQUEST_CODE,
      )
      return
    }

    launchForegroundService(profile, null, null)
    promise.resolve(true)
  }

  @ReactMethod
  fun stopStream(promise: Promise) {
    val intent = Intent(reactContext, StreamForegroundService::class.java).apply {
      action = StreamForegroundService.ACTION_STOP_STREAM
    }
    reactContext.startService(intent)
    promise.resolve(true)
  }

  @ReactMethod
  fun getStats(promise: Promise) {
    val map = Arguments.createMap().apply {
      putString("state", StreamStateBus.state)
      putInt("bitrateKbps", StreamStateBus.bitrateKbps)
      putInt("droppedFrames", StreamStateBus.droppedFrames)
      putInt("fps", StreamStateBus.fps)
      putInt("reconnectAttempt", StreamStateBus.reconnectAttempt)
      StreamStateBus.errorMessage?.let { putString("errorMessage", it) }
    }
    promise.resolve(map)
  }

  @ReactMethod
  fun switchCamera(promise: Promise) {
    val switched = StreamStateBus.activeEngine?.switchCamera() ?: false
    promise.resolve(switched)
  }

  @ReactMethod
  fun addListener(eventName: String) {
    listenerCount += 1
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    listenerCount = (listenerCount - count).coerceAtLeast(0)
  }

  private fun launchForegroundService(
    profile: ReadableMap,
    projectionResultCode: Int?,
    projectionData: Intent?,
  ) {
    val intent = Intent(reactContext, StreamForegroundService::class.java).apply {
      action = StreamForegroundService.ACTION_START_STREAM
      putExtra(StreamForegroundService.EXTRA_INGEST_URL, profile.getString("ingestUrl") ?: "")
      putExtra(StreamForegroundService.EXTRA_STREAM_KEY, profile.getString("streamKey") ?: "")
      putExtra(StreamForegroundService.EXTRA_RESOLUTION, profile.getString("resolution") ?: "720p30")
      putExtra(
        StreamForegroundService.EXTRA_FPS,
        if (profile.hasKey("fps")) profile.getInt("fps") else 30,
      )
      putExtra(
        StreamForegroundService.EXTRA_BITRATE_KBPS,
        if (profile.hasKey("bitrateKbps")) profile.getInt("bitrateKbps") else 3500,
      )
      putExtra(StreamForegroundService.EXTRA_SOURCE_MODE, profile.getString("sourceMode") ?: "camera")
      if (projectionResultCode != null && projectionData != null) {
        putExtra(StreamForegroundService.EXTRA_PROJECTION_RESULT_CODE, projectionResultCode)
        putExtra(StreamForegroundService.EXTRA_PROJECTION_DATA, projectionData)
      }
    }
    ContextCompat.startForegroundService(reactContext, intent)
  }

  override fun onStateChanged(state: String, reconnectAttempt: Int, errorMessage: String?) {
    if (!reactContext.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putString("state", state)
      putInt("reconnectAttempt", reconnectAttempt)
      if (errorMessage != null) {
        putString("errorMessage", errorMessage)
      }
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("onStateChange", payload)
  }

  override fun onTelemetry(bitrateKbps: Int, droppedFrames: Int, fps: Int) {
    if (!reactContext.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putInt("bitrateKbps", bitrateKbps)
      putInt("droppedFrames", droppedFrames)
      putInt("fps", fps)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("onTelemetry", payload)
  }
}
