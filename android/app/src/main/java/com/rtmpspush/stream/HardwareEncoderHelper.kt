package com.rtmpspush.stream

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.util.Log

data class EncoderCandidate(
  val encoderName: String,
  val isHardware: Boolean,
  val width: Int,
  val height: Int,
  val fps: Int,
  val targetBitrateBps: Int,
  val bitrateMode: Int,
  val profile: Int,
  val level: Int,
)

object HardwareEncoderHelper {
  private const val TAG = "PulseCastEncoder"
  private const val MIME_AVC = MediaFormat.MIMETYPE_VIDEO_AVC

  private data class ResolutionTier(
    val width: Int,
    val height: Int,
    val fps: Int,
    val bitrateBps: Int,
  )

  fun selectValidatedCandidate(
    requestedWidth: Int,
    requestedHeight: Int,
    requestedFps: Int,
    requestedBitrateBps: Int,
    isShorts: Boolean,
  ): EncoderCandidate? {
    val encoders = discoverAvcEncoders()
    val tiers = buildResolutionTiers(
      requestedWidth,
      requestedHeight,
      requestedFps,
      requestedBitrateBps,
      isShorts,
    )

    for (tier in tiers) {
      for (info in encoders) {
        val isHw = isHardwareEncoder(info)
        val caps = try {
          info.getCapabilitiesForType(MIME_AVC)
        } catch (_: Exception) {
          continue
        }
        val videoCaps = caps.videoCapabilities ?: continue
        if (!videoCaps.isSizeSupported(tier.width, tier.height)) continue

        val upperBitrate = videoCaps.bitrateRange?.upper ?: tier.bitrateBps
        val finalBitrate = minOf(tier.bitrateBps, upperBitrate).coerceAtLeast(1_000_000)

        val encCaps = caps.encoderCapabilities
        val bitrateMode = if (
          encCaps != null &&
          encCaps.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
        ) {
          MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
        } else {
          MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
        }

        val supportsHigh = caps.profileLevels?.any {
          it.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh
        } == true

        val highLevel = if (tier.width * tier.height >= 1920 * 1080 && tier.fps >= 60) {
          MediaCodecInfo.CodecProfileLevel.AVCLevel42
        } else if (tier.width * tier.height >= 1920 * 1080) {
          MediaCodecInfo.CodecProfileLevel.AVCLevel41
        } else {
          MediaCodecInfo.CodecProfileLevel.AVCLevel31
        }

        val primary = EncoderCandidate(
          encoderName = info.name,
          isHardware = isHw,
          width = tier.width,
          height = tier.height,
          fps = tier.fps,
          targetBitrateBps = finalBitrate,
          bitrateMode = bitrateMode,
          profile = if (supportsHigh) MediaCodecInfo.CodecProfileLevel.AVCProfileHigh else -1,
          level = if (supportsHigh) highLevel else -1,
        )

        if (validateMediaFormat(primary)) {
          logSelected(primary)
          return primary
        }

        // Safe fallback if AVCProfileHigh configure() fails on this device
        if (supportsHigh) {
          val baselineFallback = primary.copy(profile = -1, level = -1)
          if (validateMediaFormat(baselineFallback)) {
            logSelected(baselineFallback)
            return baselineFallback
          }
        }
      }
    }
    return null
  }

  private fun discoverAvcEncoders(): List<MediaCodecInfo> {
    val all = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
      .filter { it.isEncoder && it.supportedTypes.any { t -> t.equals(MIME_AVC, ignoreCase = true) } }
    // Prefer hardware encoders first
    return all.sortedByDescending { isHardwareEncoder(it) }
  }

  private fun isHardwareEncoder(info: MediaCodecInfo): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      return info.isHardwareAccelerated
    }
    val name = info.name.lowercase()
    return !name.startsWith("omx.google.") && !name.startsWith("c2.android.")
  }

  private fun buildResolutionTiers(
    reqW: Int,
    reqH: Int,
    reqFps: Int,
    reqBitrateBps: Int,
    isShorts: Boolean,
  ): List<ResolutionTier> {
    fun dims(w: Int, h: Int): Pair<Int, Int> = if (isShorts) minOf(w, h) to maxOf(w, h) else maxOf(w, h) to minOf(w, h)

    val raw = mutableListOf(
      ResolutionTier(reqW, reqH, reqFps, reqBitrateBps),
    )

    val (w1080, h1080) = dims(1920, 1080)
    val (w720, h720) = dims(1280, 720)

    if (!(reqW == w1080 && reqH == h1080 && reqFps == 30)) {
      raw.add(ResolutionTier(w1080, h1080, 30, 6_000_000))
    }
    if (!(reqW == w720 && reqH == h720 && reqFps == 60)) {
      raw.add(ResolutionTier(w720, h720, 60, 6_000_000))
    }
    if (!(reqW == w720 && reqH == h720 && reqFps == 30)) {
      raw.add(ResolutionTier(w720, h720, 30, 4_000_000))
    }
    return raw
  }

  private fun validateMediaFormat(candidate: EncoderCandidate): Boolean {
    var codec: MediaCodec? = null
    return try {
      val format = MediaFormat.createVideoFormat(MIME_AVC, candidate.width, candidate.height).apply {
        setInteger(
          MediaFormat.KEY_COLOR_FORMAT,
          MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
        )
        setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 0)
        setInteger(MediaFormat.KEY_BIT_RATE, candidate.targetBitrateBps)
        setInteger(MediaFormat.KEY_FRAME_RATE, candidate.fps)
        setInteger(MediaFormat.KEY_BITRATE_MODE, candidate.bitrateMode)
        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 225_000L)
        if (candidate.fps >= 60) {
          setInteger(MediaFormat.KEY_PRIORITY, 0)
          setInteger(MediaFormat.KEY_OPERATING_RATE, candidate.fps)
        }
        if (candidate.profile > 0) {
          setInteger(MediaFormat.KEY_PROFILE, candidate.profile)
          if (candidate.level > 0) {
            setInteger(MediaFormat.KEY_LEVEL, candidate.level)
          }
        }
      }
      codec = MediaCodec.createByCodecName(candidate.encoderName)
      codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      val surface = codec.createInputSurface()
      surface.release()
      true
    } catch (_: Exception) {
      false
    } finally {
      try {
        codec?.release()
      } catch (_: Exception) {
        // Ignore release error
      }
    }
  }

  private fun logSelected(c: EncoderCandidate) {
    val modeStr = if (c.bitrateMode == MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) "CBR" else "VBR"
    val profileStr = if (c.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh) "High" else "Default"
    Log.i(
      TAG,
      "Selected encoder=${c.encoderName} isHardware=${c.isHardware} " +
        "res=${c.width}x${c.height}@${c.fps}fps bitrate=${c.targetBitrateBps}bps " +
        "mode=$modeStr profile=$profileStr",
    )
  }
}
