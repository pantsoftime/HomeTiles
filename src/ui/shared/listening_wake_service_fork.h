#pragma once

// FORK: the loop's entry to listening_dot::serviceSleepingDisplay()
// (listening_dot_fork.h), defined in ui_manager.cpp. Declared apart because
// HomeTiles.ino must not include the dot header: the sketch is compiled from
// a copy, so the speaker.h it includes itself and the one the dot header
// includes are two files to #pragma once and every definition comes twice.

// Every loop pass, awake and asleep, after the idle timer. Loop task only.
void listening_dot_service_sleeping_display();
