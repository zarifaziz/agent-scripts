#!/usr/bin/env python3
"""Print the cron lines (in this machine's local time) that cover a colleague's next working day.

usage: window.py <their IANA timezone> [start_hour=9] [end_hour=18] [minute=13]

A working day is Monday to Friday. If their working day has already started, the window
starts at the next whole hour from now. Prints one JSON object.
"""
import json
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

tz = ZoneInfo(sys.argv[1])
start_h = int(sys.argv[2]) if len(sys.argv) > 2 else 9
end_h = int(sys.argv[3]) if len(sys.argv) > 3 else 18
minute = int(sys.argv[4]) if len(sys.argv) > 4 else 13

now_there = datetime.now(tz)
day = now_there.date()
while True:
    start = datetime(day.year, day.month, day.day, start_h, tzinfo=tz)
    end = datetime(day.year, day.month, day.day, end_h, tzinfo=tz)
    if day.weekday() < 5 and end > now_there:
        break
    day += timedelta(days=1)
in_hours_now = start <= now_there < end
if in_hours_now:
    start = now_there.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)

# Each check runs at <minute> past the hour, local time. Group the hours by local date so a
# window that crosses local midnight becomes one cron line per date.
local = datetime.now().astimezone().tzinfo
by_date = {}
t = start
while t < end:
    lt = t.astimezone(local)
    by_date.setdefault((lt.month, lt.day), []).append(lt.hour)
    t += timedelta(hours=1)
crons = [f"{minute} {min(h)}-{max(h)} {d} {m} *" for (m, d), h in by_date.items()]

fmt = "%a %d %b %H:%M %Z"
print(json.dumps({
    "their_day": day.strftime("%A %d %b"),
    "their_window": f"{start.strftime(fmt)} to {end.strftime(fmt)}",
    "your_window": f"{start.astimezone(local).strftime(fmt)} to {end.astimezone(local).strftime(fmt)}",
    "in_their_hours_now": in_hours_now,
    "crons": crons,
}, indent=2))
