#pragma once

// FORK: the listening dot on a sleeping display (listening_dot_fork.h). Pure,
// host-tested.
// Display sleep turns the backlight off and stops LVGL, so the dot could not
// show there (user 2026-11-15: the panel slept, gave no sign that it heard
// the wake word, and the word was said again and became the request). A
// capture that starts while the display sleeps wakes it behind a black cover
// with only the dot; when the capture ends the display sleeps again. A touch
// or a command during that time is a real wake: the cover goes and the idle
// timer runs as after any wake.

namespace listening_wake {

struct Step {
  bool wake = false;        // Wake the sleeping display behind the black cover.
  bool keep_awake = false;  // Restart the idle timer: the capture still runs.
  bool sleep = false;       // Put the display back to sleep.
  bool release = false;     // Take the black cover away.
};

// *held carries "the display is awake only for the dot" between calls (loop
// task state). taken_over: something else counted as activity since the last
// call (a touch, a view or wake command).
inline Step step(bool capturing, bool asleep, bool taken_over, bool* held) {
  Step action;
  if (!*held) {
    if (capturing && asleep) {
      action.wake = true;
      *held = true;
    }
    return action;
  }
  if (asleep || taken_over) {
    // Slept by someone else, or woken for real: only the cover goes.
    action.release = true;
    *held = false;
    return action;
  }
  if (capturing) {
    action.keep_awake = true;
    return action;
  }
  action.sleep = true;
  action.release = true;
  *held = false;
  return action;
}

}  // namespace listening_wake
