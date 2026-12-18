// FORK: host regression for the listening dot (src/ui/shared/listening_dot_fork.h):
// it shows while speaker::assistCapturing() (wake word handoff and Assist
// capture), lies on the system layer, starts with the UI, and its place
// (listening_dot_place_fork.h) keeps clear of the first tile's corner arc and
// of both screen edges for every grid margin and tile radius in range.
// User 2026-10-24: "when the panel is listening can you add a dot in the upper
// left corner ... between the rounded rectangle tile and the corner".
// On a sleeping display (user 2026-11-15: it slept, showed nothing, the wake
// word was said twice) the capture wakes the display behind a black cover
// with only the dot and puts it back to sleep afterwards
// (listening_wake_fork.h, listening_dot::serviceSleepingDisplay()).
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

// --- Wiring --------------------------------------------------------------
const dot = read('src/ui/shared/listening_dot_fork.h');
assert.match(dot,
  /inline void poll\(lv_timer_t\*\) \{\s*const bool capturing = speaker::assistCapturing\(\);\s*home_bar::set_listening\(capturing\);\s*show\(capturing && !headSeen\(\)\);\s*\}/);
// Head bar layouts (user 2026-12-12): the head's right side, upstream's
// microphone dot and the time, stands in an orange oval while the capture
// runs; the corner dot only where the head is not seen.
assert.match(dot, /inline bool headSeen\(\) \{\s*if \(!grid_layout::head_bar\(\)\) return false;/);
assert.match(dot, /return tab != UINT8_MAX && tab != 3 && !popup_shell_active\(\) && !image_screensaver_covers_ui\(\);/);
assert.match(read('src/ui/shared/camera_indicator.h'), /constexpr uint8_t kSettingsTab = 3;/, 'Settings is tab 3');
const homeBar = read('src/ui/tabs/tiles/home_bar.cpp');
assert.match(homeBar, /lv_obj_add_event_cb\(status, on_status, LV_EVENT_CLICKED, nullptr\);\s*remember_listen_oval\(status\);/);
assert.match(homeBar, /lv_obj_set_style_border_color\(oval, lv_color_hex\(kMicDot\), kListeningState\);/);
assert.match(homeBar, /if \(g_listening\) lv_obj_add_state\(oval, kListeningState\);/, 'a head built during a capture shows it');
assert.match(homeBar, /void set_listening\(bool listening\) \{\s*if \(listening == g_listening\) return;/);
assert.match(read('src/ui/tabs/tiles/home_bar.h'), /void set_listening\(bool listening\);/);
assert.match(dot, /obj = lv_obj_create\(lv_layer_sys\(\)\);/, 'above popups and the screensaver');
assert.match(dot, /listening_dot_place::place\(GRID_PAD_LEFT, GRID_PAD_TOP,\s*ui_surface_style::radius\(tile_layout::scale_480\(22\)\)\)/,
  'the shown margin and the tile radius camera_indicator.h uses');
const speaker = read('src/audio/speaker.cpp');
// Upstream's own since v0.9.11 (the Assist card's): Listening or Wake, which
// is every state but Idle. One definition only.
assert.match(speaker, /bool assistCapturing\(\) \{\s*if \(!kSupported\) return false;\s*const uint8_t state = g_assist_state\.load\(\);\s*return state == static_cast<uint8_t>\(assist::PublicState::Listening\) \|\|\s*state == static_cast<uint8_t>\(assist::PublicState::Wake\);/);
assert.equal(speaker.match(/^bool assistCapturing\(\) \{/gm).length, 1);
const manager = read('src/ui/ui_manager.cpp');
assert.match(manager, /listening_dot::init\(\);\s*\/\/[^\n]*\n\s*camera_indicator::init\(\);/,
  'started with the UI, before camera_indicator (pinned last by upstream)');
// Upstream v0.9.6 redraws the whole Settings page instead of a black fill plus
// one area per control; that redraw covers the system layer, so the dot needs
// no own invalidation there (nor does camera_indicator).
assert.doesNotMatch(manager, /displayFillScreen\(0x0000\);/);

// --- Sleeping display: wiring ----------------------------------------------
const sketch = read('HomeTiles.ino');
assert.match(sketch,
  /powerManager\.update\(displayManager\.getLastActivityTime\(\)\);\n\s*\/\/[^\n]*\n\s*listening_dot_service_sleeping_display\(\);[\s\S]*?\/\/ --- SLEEP ---/,
  'serviced every loop pass after the idle timer and before the sleep branch');
// The sketch is compiled from a copy: including the dot header there brings
// speaker.h in twice (two files to #pragma once). It goes through ui_manager.cpp.
assert.doesNotMatch(sketch, /listening_dot_fork\.h/);
assert.match(sketch, /#include "src\/ui\/shared\/listening_wake_service_fork\.h"/);
assert.match(manager,
  /void listening_dot_service_sleeping_display\(\) \{ listening_dot::serviceSleepingDisplay\(\); \}/);
assert.doesNotMatch(read('src/ui/shared/listening_wake_service_fork.h'), /#include/);
const service = dot.slice(dot.indexOf('inline void serviceSleepingDisplay()'), dot.indexOf('// Starts the poll timer'));
assert.ok(service.length > 0, 'serviceSleepingDisplay must exist');
assert.match(service,
  /listening_wake::step\(speaker::assistCapturing\(\), powerManager\.isInSleep\(\), taken_over, &held\)/);
assert.match(service, /held && displayManager\.getLastActivityTime\(\) != activity_mark/,
  'a touch or command since the wake hands the display over');
const wakeAt = service.indexOf('powerManager.wakeFromDisplaySleep("listening");');
assert.ok(wakeAt > service.indexOf('detail::showCover(true);') && wakeAt > service.indexOf('detail::show(true);'),
  'the cover and the dot exist before the wake draws its first frame');
const sleepAt = service.indexOf('powerManager.enterDisplaySleep();');
assert.ok(sleepAt > service.indexOf('detail::showCover(false);'),
  'the cover goes before the sleep stops LVGL');
assert.match(service, /displayManager\.armWakeTouchGuard\(\);/, 'the touch that wakes for real is not a tap');
const cover = dot.slice(dot.indexOf('inline void showCover(bool shown)'), dot.indexOf('}  // namespace detail'));
assert.match(cover, /obj = lv_obj_create\(lv_layer_sys\(\)\);/);
assert.match(cover, /lv_obj_set_style_bg_color\(obj, lv_color_black\(\), 0\);/);
assert.match(cover, /LV_OBJ_FLAG_CLICKABLE/, 'the cover takes the touches');
assert.match(cover, /lv_obj_move_to_index\(obj, 0\);/, 'under the dot');

// --- Geometry ------------------------------------------------------------
function findCompiler(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    const check = spawnSync(candidate, ['--version'], {encoding: 'utf8'});
    if (!check.error && check.status === 0) return candidate;
  }
  return null;
}
const cxx = findCompiler([process.env.CXX, 'clang++', 'g++', 'c++']);
if (!cxx) {
  console.log('SKIP: listening dot geometry needs a host C++ compiler (wiring checked)');
  process.exit(0);
}
const program = `#include <cassert>
#include <cmath>
#include <cstdio>
#include "src/ui/shared/listening_dot_place_fork.h"
#include "src/ui/shared/listening_wake_fork.h"
using namespace listening_dot_place;
static bool same(const listening_wake::Step& s, bool wake, bool keep, bool sleep, bool release) {
  return s.wake == wake && s.keep_awake == keep && s.sleep == sleep && s.release == release;
}
static void sleeping_display() {
  using listening_wake::step;
  bool held = false;
  // Awake or idle: nothing to do, whatever the capture does.
  assert(same(step(false, false, false, &held), false, false, false, false) && !held);
  assert(same(step(true, false, false, &held), false, false, false, false) && !held);
  assert(same(step(false, true, false, &held), false, false, false, false) && !held);
  // A capture on a sleeping display wakes it once and keeps it awake.
  assert(same(step(true, true, false, &held), true, false, false, false) && held);
  assert(same(step(true, false, false, &held), false, true, false, false) && held);
  assert(same(step(true, false, false, &held), false, true, false, false) && held);
  // The capture ends: asleep again, the cover goes.
  assert(same(step(false, false, false, &held), false, false, true, true) && !held);
  assert(same(step(false, true, false, &held), false, false, false, false) && !held);
  // A touch or a command during the capture is a real wake: no sleep.
  assert(same(step(true, true, false, &held), true, false, false, false) && held);
  assert(same(step(true, false, true, &held), false, false, false, true) && !held);
  assert(same(step(false, false, false, &held), false, false, false, false) && !held);
  // Taken over in the very pass the capture ends: still no sleep.
  assert(same(step(true, true, false, &held), true, false, false, false) && held);
  assert(same(step(false, false, true, &held), false, false, false, true) && !held);
  // Put to sleep by someone else during the capture: the cover goes, and the
  // capture that still runs wakes the display for the dot again.
  assert(same(step(true, true, false, &held), true, false, false, false) && held);
  assert(same(step(true, true, false, &held), false, false, false, true) && !held);
  assert(same(step(true, true, false, &held), true, false, false, false) && held);
  assert(same(step(false, false, false, &held), false, false, true, true) && !held);
}
int main() {
  sleeping_display();
  // Tab5: margin 18/16 px, outer radius ~36 px -> a dot of about 14 px.
  const Place tab5 = place(18, 16, 36);
  assert(tab5.radius >= 6 && tab5.radius <= 8);
  // Every grid margin from 4 px and tile radius from tile_radius::kMinimum
  // (15 px on 480x480 panels) up.
  for (int pad_left = 4; pad_left <= 24; ++pad_left) {
    for (int pad_top = 4; pad_top <= 24; ++pad_top) {
      for (int r = 15; r <= 60; ++r) {
        const Place p = place(pad_left, pad_top, r);
        // Inside the screen, at least a pixel from both edges.
        assert(p.center_x - p.radius >= 1 && p.center_y - p.radius >= 1);
        // Clear of the tile's corner arc (centre pad + r, radius r), and of its
        // straight edges: the dot stays inside the corner square.
        const double dx = pad_left + r - p.center_x;
        const double dy = pad_top + r - p.center_y;
        assert(std::sqrt(dx * dx + dy * dy) >= r + p.radius + 1.0);
        assert(p.center_x + p.radius <= pad_left + r && p.center_y + p.radius <= pad_top + r);
      }
    }
  }
  std::puts("ok");
  return 0;
}
`;
const out = path.join(root, 'build/tests/listening-dot-fork');
fs.mkdirSync(out, {recursive: true});
const cpp = path.join(out, 'listening-dot.cpp');
const exe = path.join(out, process.platform === 'win32' ? 'listening-dot.exe' : 'listening-dot');
fs.writeFileSync(cpp, program);
const build = spawnSync(cxx, ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', root, cpp, '-o', exe],
  {encoding: 'utf8'});
assert.equal(build.status, 0, `listening dot test did not compile:\n${build.stdout}${build.stderr}`);
const run = spawnSync(exe, [], {encoding: 'utf8'});
assert.equal(run.status, 0, `listening dot test failed:\n${run.stdout}${run.stderr}`);
assert.equal(run.stdout.trim(), 'ok');
console.log('Listening dot fork regressions passed.');
