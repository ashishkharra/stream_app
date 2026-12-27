package com.rtmpspush.stream

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class FloatingOverlayManager(
  private val context: Context,
  private val onToggleMute: () -> Boolean,
  private val onStopRequested: () -> Unit,
) {
  private var windowManager: WindowManager? = null
  private var overlayView: View? = null

  @SuppressLint("ClickableViewAccessibility")
  fun show() {
    if (overlayView != null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
      return
    }

    val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    windowManager = wm

    val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      layoutType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = 24
      y = 140
    }

    val pill = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(24, 12, 24, 12)
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#D90B0F19"))
        cornerRadius = 48f
        setStroke(2, Color.parseColor("#3B82F6"))
      }
    }

    val statusText = TextView(context).apply {
      text = "● LIVE"
      setTextColor(Color.parseColor("#EF4444"))
      textSize = 12f
      setPadding(0, 0, 18, 0)
    }

    val muteBtn = Button(context).apply {
      text = "Mic"
      textSize = 11f
      setTextColor(Color.WHITE)
      setBackgroundColor(Color.parseColor("#1E293B"))
      setPadding(16, 4, 16, 4)
      minWidth = 0
      minimumWidth = 0
      minHeight = 0
      minimumHeight = 0
      setOnClickListener {
        val muted = onToggleMute()
        text = if (muted) "Muted" else "Mic"
        setBackgroundColor(
          if (muted) Color.parseColor("#991B1B") else Color.parseColor("#1E293B"),
        )
      }
    }

    val stopBtn = Button(context).apply {
      text = "Stop"
      textSize = 11f
      setTextColor(Color.WHITE)
      setBackgroundColor(Color.parseColor("#DC2626"))
      setPadding(18, 4, 18, 4)
      minWidth = 0
      minimumWidth = 0
      minHeight = 0
      minimumHeight = 0
      setOnClickListener { onStopRequested() }
    }

    val spacer = View(context).apply {
      layoutParams = LinearLayout.LayoutParams(12, 1)
    }

    pill.addView(statusText)
    pill.addView(muteBtn)
    pill.addView(spacer)
    pill.addView(stopBtn)

    var initialX = 0
    var initialY = 0
    var initialTouchX = 0f
    var initialTouchY = 0f

    pill.setOnTouchListener { _, event ->
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          initialX = params.x
          initialY = params.y
          initialTouchX = event.rawX
          initialTouchY = event.rawY
          true
        }
        MotionEvent.ACTION_MOVE -> {
          params.x = initialX + (event.rawX - initialTouchX).toInt()
          params.y = initialY + (event.rawY - initialTouchY).toInt()
          wm.updateViewLayout(pill, params)
          true
        }
        else -> false
      }
    }

    overlayView = pill
    wm.addView(pill, params)
  }

  fun hide() {
    val view = overlayView ?: return
    try {
      windowManager?.removeView(view)
    } catch (_: Exception) {
      // Ignore if already detached
    }
    overlayView = null
    windowManager = null
  }
}
