package com.rtmpspush.stream

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream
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
    private const val IMAGE_PICK_REQUEST_CODE = 9403
  }

  private var pendingScreenProfile: ReadableMap? = null
  private var pendingScreenPromise: Promise? = null
  private var pendingImagePromise: Promise? = null
  private var listenerCount = 0

  private val activityEventListener: ActivityEventListener =
    object : BaseActivityEventListener() {
      override fun onActivityResult(
        activity: Activity,
        requestCode: Int,
        resultCode: Int,
        data: Intent?,
      ) {
        if (requestCode == IMAGE_PICK_REQUEST_CODE) {
          val promise = pendingImagePromise
          pendingImagePromise = null
          if (resultCode != Activity.RESULT_OK || data?.data == null) {
            promise?.resolve(null)
            return
          }
          try {
            val uri = data.data!!
            val stream = reactContext.contentResolver.openInputStream(uri)
            val original = BitmapFactory.decodeStream(stream)
            stream?.close()
            if (original == null) {
              promise?.reject("IMAGE_DECODE_FAILED", "Could not decode selected image.")
              return
            }
            val maxDim = 1280
            val scale = minOf(
              1.0f,
              maxDim.toFloat() / maxOf(original.width, original.height).toFloat(),
            )
            val scaled = if (scale < 1.0f) {
              Bitmap.createScaledBitmap(
                original,
                (original.width * scale).toInt(),
                (original.height * scale).toInt(),
                true,
              )
            } else {
              original
            }
            val baos = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 85, baos)
            val encoded = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
            val result = Arguments.createMap().apply {
              putString("base64", encoded)
              putString("mimeType", "image/jpeg")
            }
            promise?.resolve(result)
          } catch (e: Exception) {
            promise?.reject("IMAGE_PICK_ERROR", e.message ?: "Failed to read image.")
          }
          return
        }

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
  fun updateCropZoom(zoom: Double, panX: Double, panY: Double, promise: Promise) {
    StreamStateBus.activeEngine?.applyCropZoom(zoom.toFloat(), panX.toFloat(), panY.toFloat())
    promise.resolve(true)
  }

  @ReactMethod
  fun hasOverlayPermission(promise: Promise) {
    val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      Settings.canDrawOverlays(reactContext)
    } else {
      true
    }
    promise.resolve(allowed)
  }

  @ReactMethod
  fun requestOverlayPermission(promise: Promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(reactContext)) {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:${reactContext.packageName}"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
    }
    promise.resolve(true)
  }

  @ReactMethod
  fun pickImageBase64(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Foreground activity is required to pick an image.")
      return
    }
    pendingImagePromise = promise
    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
      type = "image/*"
      addCategory(Intent.CATEGORY_OPENABLE)
    }
    activity.startActivityForResult(
      Intent.createChooser(intent, "Select Stream Thumbnail"),
      IMAGE_PICK_REQUEST_CODE,
    )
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
    StreamStateBus.customTopBannerBase64 =
      if (profile.hasKey("topBannerBase64")) profile.getString("topBannerBase64") else null
    StreamStateBus.customBottomBannerBase64 =
      if (profile.hasKey("bottomBannerBase64")) profile.getString("bottomBannerBase64") else null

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
      putExtra(
        StreamForegroundService.EXTRA_ASPECT_RATIO,
        if (profile.hasKey("aspectRatio")) profile.getString("aspectRatio") ?: "16:9" else "16:9",
      )
      putExtra(
        StreamForegroundService.EXTRA_AUDIO_MODE,
        if (profile.hasKey("audioMode")) profile.getString("audioMode") ?: "game_and_mic" else "game_and_mic",
      )
      putExtra(
        StreamForegroundService.EXTRA_ZOOM,
        if (profile.hasKey("zoom")) profile.getDouble("zoom").toFloat() else 1.0f,
      )
      putExtra(
        StreamForegroundService.EXTRA_PAN_X,
        if (profile.hasKey("panX")) profile.getDouble("panX").toFloat() else 50.0f,
      )
      putExtra(
        StreamForegroundService.EXTRA_PAN_Y,
        if (profile.hasKey("panY")) profile.getDouble("panY").toFloat() else 50.0f,
      )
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
