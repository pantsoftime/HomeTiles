#pragma once

// FORK: listening dot. While the microphone feeds Assist (from the wake word
// to the end of the capture, speaker::assistCapturing()) a small orange dot
// sits in the screen's top left corner, in the gap between the screen corner
// and the rounded corner of the first tile (user 2026-10-24: the panel gave
// no sign that it listened, so the wake word was said again and became the
// request). Orange like a phone's microphone-in-use dot.
// The dot lies on the system layer, above every screen, popup and the
// screensaver. Its place follows the shown grid margin and the tile radius,
// read each time it appears: centred halfway between the screen corner and
// the nearest point of the tile's corner arc, its radius a bit over half the
// free distance, so it never touches the tile or the screen edge.
// In the head bar layouts the head shows it instead: its right side, the
// dots and the time, stands in an orange oval (home_bar::set_listening(),
// user 2026-12-12); the corner dot comes only where the head is not seen (a
// popup, the screensaver, Settings, the sleeping display's black cover).
// Polls like camera_indicator.h. Header-only; ui_manager.cpp starts it.
// On a sleeping display (backlight off, LVGL stopped) the capture wakes the
// display behind a black cover with only the dot and puts it back to sleep
// afterwards: serviceSleepingDisplay(), listening_wake_fork.h.

#include <lvgl.h>

#include "src/audio/speaker.h"
#include "src/core/display/display_manager.h"
#include "src/core/power/power_manager.h"
#include "src/tiles/config/grid_layout.h"
#include "src/tiles/config/tile_config.h"
#include "src/tiles/runtime/tile_renderer_fonts.h"
#include "src/ui/shared/ui_surface_style.h"
#include "src/ui/shared/listening_dot_place_fork.h"
#include "src/ui/shared/listening_wake_fork.h"
#include "src/ui/popups/popup_shell.h"
#include "src/ui/screensaver/image_screensaver.h"
#include "src/ui/tabs/tiles/home_bar.h"
#include "src/ui/ui_manager.h"

namespace listening_dot {
namespace detail {

constexpr uint32_t kPollMs = 100;
constexpr uint32_t kOrange = 0xFF9F0A;

inline lv_obj_t*& dot() {
  static lv_obj_t* instance = nullptr;
  return instance;
}

inline void show(bool shown) {
  lv_obj_t*& obj = dot();
  if (!shown) {
    if (obj && !lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN)) lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
    return;
  }
  if (!obj) {
    obj = lv_obj_create(lv_layer_sys());
    lv_obj_remove_style_all(obj);
    lv_obj_set_style_bg_color(obj, lv_color_hex(kOrange), 0);
    lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(obj, LV_RADIUS_CIRCLE, 0);
    lv_obj_remove_flag(obj, static_cast<lv_obj_flag_t>(LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE));
    lv_obj_add_flag(obj, static_cast<lv_obj_flag_t>(LV_OBJ_FLAG_IGNORE_LAYOUT | LV_OBJ_FLAG_HIDDEN));
  }
  if (!lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN)) return;
  // The same outer tile radius the tiles and camera_indicator.h use.
  const listening_dot_place::Place spot = listening_dot_place::place(GRID_PAD_LEFT, GRID_PAD_TOP,
                           ui_surface_style::radius(tile_layout::scale_480(22)));
  lv_obj_set_size(obj, 2 * spot.radius, 2 * spot.radius);
  lv_obj_set_pos(obj, spot.center_x - spot.radius, spot.center_y - spot.radius);
  lv_obj_remove_flag(obj, LV_OBJ_FLAG_HIDDEN);
}

inline lv_obj_t*& cover() {
  static lv_obj_t* instance = nullptr;
  return instance;
}

// The head with its oval is on the screen: a head bar layout's tile grid
// without a popup, the screensaver or the sleeping display's cover over it
// (camera_indicator.h's rule for its pill; Settings is tab 3 there).
inline bool headSeen() {
  if (!grid_layout::head_bar()) return false;
  const lv_obj_t* covered = cover();
  if (covered && !lv_obj_has_flag(covered, LV_OBJ_FLAG_HIDDEN)) return false;
  const uint8_t tab = uiManager.activeTab();
  return tab != UINT8_MAX && tab != 3 && !popup_shell_active() && !image_screensaver_covers_ui();
}

inline void poll(lv_timer_t*) {
  const bool capturing = speaker::assistCapturing();
  home_bar::set_listening(capturing);
  show(capturing && !headSeen());
}

// Black over everything while the display is awake only for the dot. It lies
// lowest on the system layer, under the dot, and takes the touches, so the
// touch that wakes the panel for real never reaches a tile.
inline void showCover(bool shown) {
  lv_obj_t*& obj = cover();
  if (!shown) {
    if (obj && !lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN)) lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
    return;
  }
  if (!obj) {
    obj = lv_obj_create(lv_layer_sys());
    lv_obj_remove_style_all(obj);
    lv_obj_set_size(obj, lv_pct(100), lv_pct(100));
    lv_obj_set_style_bg_color(obj, lv_color_black(), 0);
    lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_flag(obj, static_cast<lv_obj_flag_t>(LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_IGNORE_LAYOUT |
                                                     LV_OBJ_FLAG_HIDDEN));
  }
  lv_obj_move_to_index(obj, 0);
  lv_obj_remove_flag(obj, LV_OBJ_FLAG_HIDDEN);
}

}  // namespace detail

// The Settings switch clears the framebuffer and redraws only what it
// invalidates (camera_indicator::invalidateVisible()). LVGL task only.
inline void invalidateVisible() {
  lv_obj_t* obj = detail::dot();
  if (obj && !lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN)) lv_obj_invalidate(obj);
}

// Every loop pass, awake and asleep (HomeTiles.ino through
// listening_wake_service_fork.h, after the idle timer, on the loop task that
// also runs LVGL): the dot on a sleeping display.
inline void serviceSleepingDisplay() {
  if (!speaker::supported()) return;
  static bool held = false;
  static uint32_t activity_mark = 0;
  const bool taken_over = held && displayManager.getLastActivityTime() != activity_mark;
  const listening_wake::Step action =
      listening_wake::step(speaker::assistCapturing(), powerManager.isInSleep(), taken_over, &held);
  if (action.wake) {
    // Both exist before the wake draws its first frame: the UI never shows.
    detail::showCover(true);
    detail::show(true);
    powerManager.wakeFromDisplaySleep("listening");
    Serial.println("[Listening] Display woken for the dot");
  }
  if (action.keep_awake) displayManager.resetActivityTimer();
  if (action.wake || action.keep_awake) activity_mark = displayManager.getLastActivityTime();
  if (action.release) {
    // Before the sleep stops LVGL: nothing is drawn between the two.
    detail::showCover(false);
    if (action.sleep) {
      detail::show(false);
      powerManager.enterDisplaySleep();
    } else {
      // A real wake: the touch that caused it is not a tap on the UI.
      displayManager.armWakeTouchGuard();
    }
    Serial.println(action.sleep ? "[Listening] Display asleep again after the capture"
                                : "[Listening] Display left to its own wake or sleep");
  }
}

// Starts the poll timer on panels with a microphone. LVGL task only.
inline void init() {
  static bool started = false;
  if (started || !speaker::supported()) return;
  started = true;
  lv_timer_create(detail::poll, detail::kPollMs, nullptr);
}

}  // namespace listening_dot
