// Regression test: fork features that must survive upstream's compact tiles.
//
// Upstream added half-height compact sensor tiles (9f998b5). Merging them into
// the fork produced two hazards that a clean textual merge would not reveal:
//
// 1. Upstream folded each renderer's font switch into
//    tile_layout::value_font_for_choice(), which knows upstream's choices only.
//    The fork's monospace choices lived in the sensor renderer's own switch, so
//    taking upstream's side of that conflict silently reset every mono tile to
//    the default font. The mono cases belong in the shared helper. v0.7.0 then
//    gave choice 5 to its 28 px size, which the fork had used for "20 Mono", so
//    the mono choices moved to 200-203 (sensor_value_font_fork.h).
//
// 2. The fork moved value placement into sensor_apply_value_layout(), which
//    update_sensor_tile_value() re-runs on EVERY value update. Upstream's
//    compact layout positions the value once, at render time. Without a guard,
//    the first live update re-centres a compact tile's value -- invisible until
//    a value changes. The helper must leave compact tiles alone, and a compact
//    tile gets no caption label (it has no room for a second line).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const between = (text, start, end) => {
  const a = text.indexOf(start);
  assert.ok(a >= 0, `missing anchor: ${start}`);
  const b = text.indexOf(end, a + start.length);
  assert.ok(b > a, `missing end anchor after ${start}`);
  return text.slice(a, b);
};

// --- 1. Mono fonts live in the shared helper ----------------------------------
const fonts = read('src/tiles/runtime/tile_renderer_fonts.h');
const helper = between(fonts, 'inline const lv_font_t* value_font_for_choice(', '\n}\n');
const expected = {
  SENSOR_VALUE_FONT_MONO_20: 'mono_font_20()', SENSOR_VALUE_FONT_MONO_24: 'mono_font_24()',
  SENSOR_VALUE_FONT_MONO_BOLD_20: 'mono_bold_font_20()', SENSOR_VALUE_FONT_MONO_BOLD_24: 'mono_bold_font_24()',
};
for (const [choice, face] of Object.entries(expected)) {
  assert.ok(helper.includes(`case ${choice}: return ${face};`),
    `value_font_for_choice() must map ${choice} to ${face}, or mono tiles fall back to the default font`);
}
assert.match(helper, /case 5: return content_font_28\(\);/,
  'choice 5 is upstream\'s 28 px size since v0.7.0; the fork must not reclaim it');

// The mono numbers sit clear of upstream's, and old fork numbers read forward.
const monoHeader = read('src/tiles/config/sensor_value_font_fork.h');
for (const [name, value] of [['MONO_20', 200], ['MONO_24', 201], ['MONO_BOLD_20', 202], ['MONO_BOLD_24', 203]]) {
  assert.match(monoHeader, new RegExp(`SENSOR_VALUE_FONT_${name} = ${value};`),
    `stored tiles carry ${value}; renumbering it would change their font`);
}
const legacy = between(monoHeader, 'inline uint8_t sensor_value_font_from_legacy_fork(', '\n}\n');
for (const [old, now] of [[6, 'MONO_24'], [7, 'MONO_BOLD_20'], [8, 'MONO_BOLD_24']]) {
  assert.match(legacy, new RegExp(`case ${old}: return SENSOR_VALUE_FONT_${now};`),
    `fork releases before v0.7.01 stored ${now} as ${old}; it must still load as monospace`);
}
assert.doesNotMatch(legacy, /case 5:/, '5 is upstream\'s 28 px choice now, never a legacy mono number');
const tileConfigH = read('src/tiles/config/tile_config.h');
assert.match(tileConfigH, /static_assert\(SENSOR_VALUE_FONT_MAX < 6,/,
  'the legacy mapping is only safe while upstream stops at 5; the merge must fail loudly when it does not');
const clamp = between(read('src/tiles/config/tile_config.cpp'), 'static uint8_t clampSensorValueFont(', '\n}\n');
assert.ok(clamp.indexOf('sensor_value_font_from_legacy_fork(val)') >= 0 &&
  clamp.indexOf('sensor_value_font_from_legacy_fork(val)') < clamp.indexOf('SENSOR_VALUE_FONT_MAX'),
  'every unpack path must map old numbers forward before the range check discards them');
assert.match(clamp, /!sensor_value_font_is_mono\(val\)/, 'the unpack clamp must keep the mono choices');
const sensorHandler = read('src/types/sensor/web_handler.cpp');
assert.match(sensorHandler, /sensor_value_font_is_mono\(raw\)/, 'the sensor save handler must accept the mono choices');
for (const file of ['src/types/sensor/web_html.cpp', 'src/types/navigate/web_html.cpp']) {
  const html = read(file);
  for (const value of [200, 201, 202, 203]) {
    // v0.9.6 builds the Sensor sizes as Switch-like choices ({"value", "label"}).
    assert.ok(html.includes(`<option value="${value}">`) || html.includes(`{"${value}", "`),
      `${file} must offer mono choice ${value}`);
  }
  assert.doesNotMatch(html, /<option value="[5-8]">\d+ Mono/, `${file} still offers a mono font under an upstream number`);
}
// Upstream's editor hides every value-size option it does not list.
const adminJs = read('src/web/admin/tiles/layout.js');  // bundled into admin.js
const sync = between(adminJs, 'function syncCompactValueFontOptions(', '\n  }\n');
assert.match(sync, /const forkMono = \['200', '201', '202', '203'\];/);
assert.match(sync, /if \(!compact && !inside\) allowed\.push\(\.\.\.forkMono\);/,
  'full-size value tiles must keep the mono options visible in the editor');

const sensor = read('src/types/sensor/renderer.cpp');
assert.match(sensor, /return tile_layout::value_font_for_choice\(tile\.sensor_value_font, FONT_VALUE\);/,
  'the sensor renderer must use the shared helper so it gets every font choice');

// --- 2. Compact tiles keep their render-time layout ---------------------------
const layout = between(sensor, 'void sensor_apply_value_layout(', '\n}\n');
const guard = layout.indexOf('if (tile_geometry::compact(tile.type, tile.span_w, tile.span_h)) return;');
assert.ok(guard >= 0, 'sensor_apply_value_layout() must return early for compact tiles');
for (const call of ['lv_obj_align(', 'lv_obj_set_style_text_align(']) {
  const first = layout.indexOf(call);
  assert.ok(first < 0 || guard < first,
    `the compact guard must run before the first ${call} -- the helper re-runs on every update`);
}

const render = between(sensor, 'const bool compact =', 'compact_sensor_layout::apply(');
// display_mode 0 = the value alone: the gauge, the graph and the v0.9.6 looks
// have no room for a second line either.
assert.match(render, /display_mode == 0 && !compact\) \{/,
  'a compact tile must not get a caption label: it has no room for a second line');

// v0.7.0 made Folder and Settings tiles half-height capable. The fork's folder
// value and Settings battery caption need a third line, so a half-height tile
// shows neither -- and its widget slot is still cleared, because live updates
// for a folder's sensor_entity are routed to its index regardless.
const navigate = read('src/types/navigate/renderer.cpp');
const battery = between(navigate, 'bool navigate_settings_shows_battery(', '\n}\n');
assert.match(battery, /!tile_geometry::compact_icon_title\(tile\.type, tile\.span_w, tile\.span_h\)/,
  'the shared battery condition must exclude half-height tiles so the update route agrees with the renderer');
const navRender = between(navigate, 'lv_obj_t* render_navigate_tile(', '\n}\n');
assert.match(navRender, /bool has_value = !compact &&/);
const reset = navRender.indexOf('widgets[index] = SensorTileWidgets{};');
assert.ok(reset >= 0 && reset < navRender.indexOf('if (has_value) {'),
  'the widget slot must be cleared before, and independently of, the value label');

// The update path is the reason the guard matters: prove it still re-applies.
const runtime = read('src/tiles/runtime/tile_renderer.cpp');
const update = between(runtime, 'void update_sensor_tile_value(', '\n}\n');
assert.match(update, /sensor_apply_value_layout\(/,
  'if the update path stops re-applying the layout, revisit whether the compact guard is still needed');

// --- 3. Fork code that read locals upstream's geometry rework removed ---------
// Both merged without a textual conflict and broke every profile's compile.
// Climate: span_w/span_h locals are gone; the tile's own float spans remain.
const climate = read('src/types/climate/renderer.cpp');
const reserve = between(climate, 'const lv_coord_t caption_reserve =', ';');
assert.match(reserve, /tile\.span_w == 1 && tile\.span_h == 1/,
  'the climate caption reserve must read the tile spans; the span_w/span_h locals no longer exist');
// The captioned value is centred 14 below the card's centre in every cell
// height, like the Sensor tile's (user 2026-12-12: on the head bar layout's
// taller cells the value sat on the caption).
assert.match(climate,
  /if \(caption_reserve\) \{[\s\S]*?const lv_coord_t value_center =\s*\(tile_h - 2 \* climate_layout::kCardPaddingVertical\) \/ 2 \+ tile_layout::scale\(14\);\s*grid_bottom = std::min<lv_coord_t>\(grid_bottom, 2 \* value_center - grid_top\);/);
assert.match(climate, /lv_obj_align\(caption, LV_ALIGN_CENTER, 0, tile_layout::scale\(48\)\);/);

// Weather: value_row_y moved into the forecast-only branch, and the
// no-forecast value row is now centred in the real card. The humidity lift must
// be centre-relative in both the renderer and the update path, or the value row
// jumps back to a top-anchored position on the first update.
const weather = read('src/types/weather/renderer.cpp');
assert.match(weather, /widgets\.value_row_base_y = tile_layout::scale\(28\);/,
  'the renderer must store the centre offset of the no-forecast value row');
const weatherUpdate = between(runtime, 'if (widgets.humidity_label) {', 'if (widgets.icon_label) {');
assert.match(weatherUpdate, /lv_obj_align\(value_row, LV_ALIGN_CENTER, 0,\s*widgets\.value_row_base_y/,
  'the humidity lift must re-align from the centre, like the renderer');

// --- 4. Fork: a compact tile without an icon uses the icon column -----------
// Upstream reserved the icon column whether or not an icon existed; on the Tab5
// that left the title and value 81 of 168 px. With the icon set to "none" the
// text now starts where the compact Clock pads (8 px). Device and Web preview
// must agree (AGENTS.md section 4), so both halves are pinned together.
const compactLayout = read('src/tiles/runtime/compact_sensor_layout.h');
assert.match(compactLayout, /const int text_x = icon \? height \+ margin : margin \* 2;/,
  'without an icon the compact text must start at the 8 px Clock padding, not after an empty disc');
const css = read('src/web/assets/admin.css');
assert.match(css,
  /\.tile\.sensor-compact:not\(:has\(> \.tile-icon\)\) > \.tile-title,\s*\.tile\.sensor-compact:not\(:has\(> \.tile-icon\)\) > \.tile-value \{[^}]*left:calc\(2 \* var\(--compact-inset\)\);/,
  'the Web preview must shift icon-less compact text exactly like the device');

// Without an icon the text is centred in a symmetric 8 px box: left-aligned
// text across the full width read as misplaced once the icon column was gone.
assert.match(compactLayout,
  /lv_obj_set_style_text_align\(label, icon \? LV_TEXT_ALIGN_LEFT : LV_TEXT_ALIGN_CENTER, 0\);/,
  'icon-less compact text must be centred; text beside an icon stays left-aligned');
const noIconRule = between(css, '.tile.sensor-compact:not(:has(> .tile-icon)) > .tile-value {', '}');
assert.match(noIconRule, /right:calc\(2 \* var\(--compact-inset\)\);/,
  'the preview box must be symmetric (8 px each side) for centring to match the device');
assert.match(noIconRule, /text-align:center;/,
  'the Web preview must centre icon-less compact text like the device');

// --- 5. Folder/Settings value tiles keep their icon disc inside the card --------
// v0.7.0 draws a header_diameter() disc centred on every centred icon. The fork
// lifts the icon of a tile with a value line, and the old fixed -48 left that
// disc flush with the card's top edge (Tab5, 4B). The offset now comes from the
// disc itself, so its top gap is inset() -- the corner discs' gap -- everywhere.
const iconY = between(navigate, 'static lv_coord_t navigate_value_icon_y(', '\n}\n');
assert.match(iconY, /tile_icon_disc::header_diameter\(icon_size\.x\)/,
  'use the disc size add_round() will use for a centred icon');
assert.match(iconY, /\(2 \* tile_icon_disc::inset\(\) \+ disc - GRID_CELL_H\) \/ 2/,
  'the disc top must sit inset() below the card top');
assert.match(navRender, /if \(has_value\) \{\s*lv_obj_align\(icon_lbl, LV_ALIGN_CENTER, 0, navigate_value_icon_y\(iconChar\)\);/,
  'the value layout must place its icon from the disc geometry');
assert.doesNotMatch(navRender, /scale_i16\(-48\)/, 'the fixed lift that clipped the disc is gone');

// --- 6. Cover header: "Closed", not "Closed · 0 %", and one line ------------
// v0.8.0's one-cell Cover header leaves ~81 px beside the disc; the position at
// an end stop overflowed it and the label wrapped into the position bar.
const cover = read('src/types/cover/renderer.cpp');
const coverLine = between(cover, 'String cover_state_line(', '\n}\n');
assert.match(coverLine, /has_position && \(dragging \|\| \(position > 0 && position < 100\)\)/,
  'an end stop shows the state alone; the number shows in between and while dragging');
assert.match(cover, /set_state_line\(widget, cover_state_line\(state, true, value, true\)\);/,
  'the drag path keeps the number the finger is choosing');
assert.match(cover, /if \(!tall && !compact && widget\.state_label && text\.state_font\) \{\s*lv_obj_set_height\(widget\.state_label, lv_font_get_line_height\(text\.state_font\)\);/,
  'the one-cell state line is one line high, so LONG_DOT ends it instead of wrapping into the bar');
const coverPreview = between(read('src/types/cover/admin.js'), 'function coverPreviewStateLine(', '\n  }\n');
assert.match(coverPreview, /state\.position > 0 && state\.position < 100/,
  'the Web preview must drop the end-stop position like the device');

// --- 7. Garage doors and gates: classic Cover layout, no position bar --------
const endStop = between(cover, 'bool cover_end_stop_only(', '\n}\n');
assert.match(endStop, /strcasecmp\(state\.device_class, "garage"\) == 0/);
assert.match(endStop, /strcasecmp\(state\.device_class, "gate"\) == 0/);
assert.match(cover, /const bool header = compact \|\| \(positionable && !cover_end_stop_only\(reported\)\);/,
  'a full garage tile must render the classic layout, not the header with the bar');
assert.match(cover, /const bool show_bar = positionable && !cover_end_stop_only\(state\);/,
  'a tile rendered before its class was known must hide the bar once it is');
// ... and is then rebuilt in the classic layout by the loop, not inside
// apply_state() (which still uses the widgets), from the state it just cached.
const coverApply = between(cover, 'void apply_state(GridType grid_type, uint8_t index, const char* payload) {', '\n}\n');
assert.match(coverApply, /if \(!widget\.compact && widget\.bar && cover_end_stop_only\(state\)\) \{\s*tiles_request_tile_rebuild\(grid_type, index\);/,
  'a header-layout garage tile must ask for a rebuild once its class arrives');
assert.match(cover, /!tiles_get_cached_entity_payload\(tile\.sensor_entity\.c_str\(\), initial\)\) \{\s*initial = haBridgeConfig\.findSensorInitialValue/,
  'the rebuild must see the cached state, or it would build the header again and loop');
const unified = read('src/ui/tabs/tiles/tab_tiles_unified.cpp');
assert.match(between(unified, 'void tiles_process_tile_rebuilds() {', '\n}\n'), /rebuild_tile_at_index\(static_cast<GridType>\(idx\), i\);/);
assert.match(read('src/tiles/runtime/tile_update_service.h'), /process_icon_source_updates\(\);\s*tiles_process_tile_rebuilds\(\);/,
  'rebuild requests are drained on the loop task after the update queues');
const previewPositionable = between(read('src/types/cover/admin.js'), 'function coverPreviewPositionable(', '\n  }\n');
assert.match(previewPositionable, /state\.deviceClass === 'garage' \|\| state\.deviceClass === 'gate'\) return false;/,
  'the Web preview must drop the bar for the same classes');

// --- 8. Sensor folder target: last two scene_alias bytes, not upstream's ----
// v0.9 stores the gauge decimals in scene_alias[11]; fork releases up to
// v0.8.01 kept the target in bytes 11-12 (no panel used one when it moved).
const tileConfigCpp = read('src/tiles/config/tile_config.cpp');
assert.match(tileConfigCpp, /static constexpr size_t kSensorNavTargetByte = SCENE_MAX - 2;/);
assert.match(tileConfigCpp, /out\.scene_alias\[kSensorNavTargetByte\] =\s*static_cast<char>\(in\.sensor_navigate_target & 0xFF\);/);
assert.match(tileConfigCpp, /static_cast<uint8_t>\(in\.scene_alias\[kSensorNavTargetByte\]\) \|/);
assert.doesNotMatch(tileConfigCpp, /scene_alias\[1[12]\][^\n]*sensor_navigate_target|sensor_navigate_target[^\n]*scene_alias\[1[12]\]/,
  'bytes 11-12 belong to upstream (gauge decimals)');
// The export carries the target (a backup or a scripted rewrite read it from
// there; before v0.9.43 it was missing and every rewrite set 0), and a save
// without the argument -- the Web Admin has no field -- keeps it.
assert.match(read('src/web/server/handlers/web_admin_tiles.cpp'),
  /if \(tile\.type == TILE_SENSOR\) \{\s*out \+= ",\\"sensor_navigate_target\\":";\s*out \+= String\(tile\.sensor_navigate_target\);/);
const sensorSave = read('src/types/sensor/web_handler.cpp');
assert.match(sensorSave, /if \(server\.hasArg\("sensor_navigate_target"\)\) \{\s*int nav = server\.arg\("sensor_navigate_target"\)\.toInt\(\);/,
  'a request without the target must keep the stored one');
assert.doesNotMatch(sensorSave, /:\s*0;\s*if \(nav < 0\) nav = 0;/, 'no reset to 0 when the argument is absent');

// --- 9. Icon circles: the fork keeps the global option upstream v0.9 removed --
const surfaceStyle = read('src/ui/shared/ui_surface_style.cpp');
assert.match(surfaceStyle, /bool icon_discs_shown\(\) \{ return configManager\.getConfig\(\)\.icon_discs; \}/);
assert.match(surfaceStyle, /if \(mode == kIconDiscGlobalKey && !icon_discs_shown\(\)\) return LV_OPA_TRANSP;/,
  'tile circles (Global mode) disappear with the option');
const configCpp = read('src/core/config/config_manager.cpp');
assert.match(configCpp, /config\.icon_discs = prefs\.getBool\("icon_disc", true\);/,
  'the v0.7/v0.8 NVS key, so a panel keeps the choice it made then');
assert.match(read('src/web/server/web_admin.cpp'), /"\/api\/display\/icon-discs"/);
assert.match(read('src/web/server/render/web_admin_html.cpp'), /if \(!configManager\.getConfig\(\)\.icon_discs\) html \+= "\\" class=\\"icon-discs-off";/,
  'the Web preview follows the option through the root class');
assert.match(read('src/web/assets/admin.css'), /\.icon-discs-off \.tile:not\(\.empty\) > \.tile-icon::after \{ display:none !important; \}/);

// --- v0.9.6 merge: units in their own label, graph and look headers -----------
// Upstream v0.9.6 shows the unit a step smaller in its own label
// (value_unit.h). The fork's caption (second line) and tables must go through
// the same value_unit::show() so a tile never keeps a stale unit label, a
// table keeps value and unit in one text, and the unit follows the
// alignment the fork re-decides on every update.
const valueUpdate = between(read('src/tiles/runtime/tile_renderer.cpp'),
  'void update_sensor_tile_value(', '\n}\n');
assert.ok(!/lv_label_set_text\(value_label,/.test(valueUpdate), 'every value text goes through value_unit::show()');
assert.match(valueUpdate, /\} else if \(has_newline\) \{[\s\S]*?value_unit::show\(value_label, target\[grid_index\]\.unit_label, combined, String\(\)\);/,
  'a table keeps its unit in its text');
assert.match(valueUpdate, /sensor_split_subtitle\(combined, head, caption_text\);[\s\S]*?value_unit::split_unit\(head\.c_str\(\)/,
  'a caption headline shows its unit a step smaller like any value');
assert.match(valueUpdate, /sensor_apply_value_layout\([\s\S]*?\);\s*\/\/[^\n]*\n\s*value_unit::place\(value_label, target\[grid_index\]\.unit_label\);/,
  'the unit follows the re-decided alignment');
// The graph and the looks place their value in the Switch header or their
// arc; the per-update layout must not move it back to the tile centre.
const applyLayout = between(sensor, 'void sensor_apply_value_layout(', '\n}\n');
assert.ok(applyLayout.indexOf('tile.sensor_display_mode >= 2) return;') >= 0 &&
  applyLayout.indexOf('tile.sensor_display_mode >= 2) return;') < applyLayout.indexOf('lv_obj_align('),
  'graph and look tiles keep their value where they were built');
// Caption mode: every proportional face (0-5, 5 = upstream's 28 px since
// v0.7.0) gets the caption, only the monospace faces keep the table.
assert.match(read('src/types/sensor/renderer.h'),
  /return !sensor_value_font_is_mono\(tile\.sensor_value_font\);/);

// Navigation on the gesture the popup does not use. Upstream v0.9.9 scoped
// popup_event inside the new "Never" branch (#158): the fork's choice reads the
// mode itself, and with Never the tap navigates.
{
  const sensorRenderer = read('src/types/sensor/renderer.cpp');
  assert.match(sensorRenderer,
    /const lv_event_code_t nav_event =\s*\(popup_mode == TILE_POPUP_OPEN_SHORT_PRESS\) \? LV_EVENT_LONG_PRESSED\s*: LV_EVENT_SHORT_CLICKED;/);
  const navBlock = sensorRenderer.slice(sensorRenderer.indexOf('if (tile.sensor_navigate_target != 0) {'));
  assert.doesNotMatch(navBlock.slice(0, navBlock.indexOf('nav_event,') > 0 ? navBlock.indexOf('nav_event,') : 1500),
    /popup_event/, 'popup_event is out of scope there');
}

console.log('Compact-tile fork integration regressions passed.');
