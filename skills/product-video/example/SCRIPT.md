# Scheduled reports launch film: script

A made-up example: the app, the workspace and the requests are invented, to show the shape.

## Brief

- **Feature:** scheduled reports: the assistant emails any dashboard on a schedule
- **Audience:** internal (team chat)
- **Flows:** turn scheduled reports on or off for the workspace; ask the assistant to email a report every Monday
- **Site:** https://app.example.com
- **Organisation:** Demo workspace (made-up data)
- **Admin:** yes
- **Voice:** none (music and on-screen lines)
- **Confirmed:** 3 Nov 2026
- **Voice key:** not needed

**Headline:** Any dashboard can now arrive in your inbox on a schedule, and admins choose who may use it.

**Track:** Rising Forest (Mixkit), 124 BPM: one beat 0.484 s, one bar 1.935 s. 39 bars, 75.5 s, the drop on bar 32 (beat 128, 61.9 s).

Story shape: control first (turn it on for the workspace), then use (ask for the report, approve the send, see it scheduled).

```
0    8          30            60               104          128    140       156  beats
|HOOK| SETTINGS |  DASHBOARD  |       ASK       |   APPROVE   |PAYOFF|   END   |
                                                              ▲ drop (bar 32)
```

## Shots

| Beats | Seconds | Shot | On-screen line (*accent*) | Footage (take, seconds into it) | Camera frames |
|---|---|---|---|---|---|
| 0-8 | 0-3.9 | hook | "Reports pile up *everywhere.*" then "Now they *come* to you." | none | text only, centred |
| 8-30 | 3.9-14.5 | footage | "Turn it *on* for everyone." | settings 3.9-8.3, then 10.2: Workspace settings, the Scheduled reports switch OFF, cut, back ON | the whole app, then the "Scheduled reports" label, then along the row to its switch |
| 30-60 | 14.5-29.0 | footage | "Open any *dashboard.*" | ask 2.0 (Weekly sales), 6.5 (the chat panel) | the dashboard, then the chat panel |
| 60-104 | 29.0-50.3 | footage | "Ask for it *weekly.*" | ask 9.6 (typing), 14.9 (send), 21.0 (Generating), 33.8 (the plan) | the input, the question and Generating, the plan |
| 104-128 | 50.3-61.9 | footage | "Ask before it *sends.*" | ask 38.2 (approval card, Allow once), 42.0 ("Allowed once") | the approval card |
| **128-140** | **61.9-67.7** | **footage, payoff** | "Every Monday, *automatically.*" | ask 51.4: "Scheduled: Weekly sales, every Monday at 9:00" with its link | a hard cut on the drop, then a spring push-in |
| 140-156 | 67.7-75.5 | end | the app's Reports and Mail icons, then "In beta now. Open to every team *soon.*" | none | the card falls away |

## Requests, exactly as typed

1. `Email this report to me every Monday`

## Holds over 2 bars

- Beats 18-30: the switch flips off and back on. The camera stays on the switch through both clicks.
- Beats 130.6-140.1: the payoff. The schedule stays on screen long enough to read.

## Out of frame, and why

- **The model's waits:** jump cuts on beats from Send to one short Generating moment, then to the finished answer. Mid-stream the chat shows raw markdown, so each answer starts after its final render.
- **The sidebar's workspace list:** every chat shot frames the chat panel only.

## Takes and the settings they change

The scene files are in `scenes/`. Each take changes real settings for every user of the workspace while it runs:

- The `settings` take switches Scheduled reports off and on for the whole workspace.
- Each `ask` take creates one more schedule and sends one test email to the demo inbox. Delete the copies after a re-take.

Approved: 4 Nov 2026
