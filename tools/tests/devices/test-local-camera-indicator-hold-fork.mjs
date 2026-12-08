// FORK: host regression for the camera indicator's hold
// (local_camera::indicatorActive()). Upstream's signed millis() difference
// showed the "Camera active" pill on panels whose camera is off once the
// uptime passed 2^31 ms (24.9 days), and a tap could not end it.
// User 2026-11-25: "an overlay that says camera active tap to end but the
// overlay is stuck and tapping does nothing. I don't even think it has a
// camera" (play room panel, 25 days after its last restart). Upstream v0.9.9
// gave its other windows time_window.h and left this one; it uses it here.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

// --- Wiring --------------------------------------------------------------
const service = read('src/video/local_camera/local_camera.cpp');
assert.match(service, /#include "src\/ui\/shared\/time_window\.h"/);
assert.match(service,
  /bool indicatorActive\(\) \{\s*if \(g_sensor_capturing\.load\(\)\) return true;\s*(?:\/\/[^\n]*\n\s*)*return time_window::active\(g_indicator_hold_until_ms\.load\(\), millis\(\), kIndicatorHoldMs\);\s*\}/);
assert.doesNotMatch(service, /static_cast<int32_t>\(g_indicator_hold_until_ms\.load\(\) - millis\(\)\) > 0/,
  'the signed difference is positive for 24.9 days out of every 49.7');
assert.match(service, /constexpr uint32_t kIndicatorHoldMs = 2000;/);

// --- Behaviour of the window with the indicator's numbers ------------------
function findCompiler(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    const check = spawnSync(candidate, ['--version'], {encoding: 'utf8'});
    if (!check.error && check.status === 0) return candidate;
  }
  return null;
}
const cxx = findCompiler([process.env.CXX, 'clang++', 'g++', 'c++']);
if (!cxx) {
  console.log('SKIP: indicator hold needs a host C++ compiler (wiring checked)');
  process.exit(0);
}
const program = `#include <cassert>
#include <cstdint>
#include <cstdio>
#include <initializer_list>
#include "src/ui/shared/time_window.h"
using time_window::active;
int main() {
  const uint32_t hold = 2000;
  // No capture since boot: never, at any uptime. 0x80000001 is the first
  // millisecond at which the signed difference turned positive.
  for (uint32_t now : {0u, 1u, 5000u, 0x7fffffffu, 0x80000000u, 0x80000001u, 0xc0000000u,
                       0xfffff000u, 0xffffffffu}) {
    assert(!active(0, now, hold));
  }
  // A capture ended at 10 s: the hold runs for its 2 s and no longer.
  const uint32_t until = 10000 + hold;
  assert(active(until, 10000, hold));
  assert(active(until, 11999, hold));
  assert(!active(until, 12000, hold));
  assert(!active(until, 12001, hold));
  // ... and does not come back 24.9 days later.
  assert(!active(until, until + 0x80000001u, hold));
  assert(!active(until, until + 0xfffff000u, hold));
  // A tap ends the stream without a hold (end == now).
  assert(!active(50000, 50000, hold));
  // Across the millis() wrap.
  const uint32_t late = 0xffffff00u;
  const uint32_t wrapped = late + hold;
  assert(wrapped < late);
  assert(active(wrapped, late, hold));
  assert(active(wrapped, 0u, hold));
  assert(!active(wrapped, wrapped, hold));
  assert(!active(wrapped, wrapped + 1, hold));
  std::puts("ok");
  return 0;
}
`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indicator-hold-'));
try {
  const source = path.join(dir, 'main.cpp');
  const binary = path.join(dir, 'main');
  fs.writeFileSync(source, program);
  const build = spawnSync(cxx, ['-std=c++17', '-Wall', '-Werror', '-I', root, source, '-o', binary],
    {encoding: 'utf8'});
  assert.equal(build.status, 0, build.stderr);
  const run = spawnSync(binary, [], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ok/);
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
console.log('local camera indicator hold (fork): ok');
