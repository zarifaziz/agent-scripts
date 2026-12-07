---
name: wait-for-reply
description: Watch for a colleague's Slack reply during their own working hours, checking hourly while they are online, then report what they said with a draft response. Use when the user says "check if <person> replied", "wait for <person>'s reply", "keep checking for their response during their work hours", or invokes /wait-for-reply. Built for a user in Sydney waiting on colleagues in other time zones.
---

# Wait for reply

The user works in Sydney (the machine's local time zone). Colleagues often work in Pacific or other time zones, so a
reply usually lands overnight. This skill schedules hourly checks across the colleague's next working day only, so the
user gets the answer when it arrives without anything polling while the colleague is asleep.

Usage: `/wait-for-reply <person> [about <topic or message link>] [then <action if they say yes>]`

Example: `/wait-for-reply Adarsh about the Micron publishing DM then mark peer-micron #11 ready`

## 1. Find the person and the message

- Find the person with `slack_search_users`. Read their profile (`slack_read_user_profile` with `response_format: "detailed"`; the concise format has no
  time zone) for their time zone (an IANA
  name such as `America/Los_Angeles`). If the profile has none, ask the user for their city.
- Find the message being waited on: a Slack link if given; otherwise the user's latest message to that person (search
  `from:<@me> to:<@them>` in DMs, newest first), or the message matching the topic. Record the channel id and the message
  `ts`, and whether the reply would come in the channel or in a thread.
- Confirm the message in one line ("Watching your 10:12 DM to Adarsh about Micron") only if more than one candidate fits.

## 2. Work out their working day

Run the helper. It returns their next Monday-to-Friday 9:00 to 18:00 window, the same window in local time, and the cron
lines that cover it, one per local date:

```bash
python3 ~/.claude/skills/wait-for-reply/window.py <their IANA tz> [start_hour] [end_hour]
```

Use different hours only if the user says the person keeps different hours. Never do time-zone arithmetic by hand.

If `in_their_hours_now` is true, check once right away (step 4) before scheduling.

## 3. Schedule the checks

Create one `CronCreate` job per cron line from the helper, with `recurring: true` and `durable: true`. Each job's prompt
carries everything a fresh turn needs:

- the person's name and Slack id, the channel id, the message `ts`, and whether to read a thread;
- the outcome rules in step 4, word for word, including the user's `then` action if one was given;
- the ids of all the jobs created for this watch, so whichever check finds the reply can delete every one of them.

Create the jobs first, then send each prompt's final version with the ids filled in (or name the jobs' purpose in the
prompt and use `CronList` to find them when deleting).

## 4. What each check does

Read the channel (`slack_read_channel`, or `slack_read_thread` for a thread) and look only at messages from the person
after the recorded `ts`.

- **No reply:** one line, "No reply from <name> yet (checked <local time>)". Nothing else.
- **They agree:** do the user's `then` action if one was given, and nothing beyond it. Quote what they said, say what was
  done, and say what happens next. Delete all jobs for this watch.
- **Anything else** (questions, objections, a partial yes): take no action. Quote what they said, give a short
  recommendation, and a draft reply in the user's voice as plain paragraphs at column 0 (no blockquote, no indent). Delete
  all jobs for this watch.

## 5. Tell the user

Report, in a few lines:

- the message being watched;
- the check window in both time zones, e.g. "9am to 6pm PST Monday = 4am to 1pm Sydney Tuesday", and the next run time
  `CronCreate` reported;
- the `then` action, if any;
- that Claude Code must stay open: local scheduled tasks only fire while it runs (durable jobs resume after a restart,
  but nothing fires while it is closed).

## Rules

- Never message the colleague. This skill only reads and reports.
- A reply that is ambiguous counts as "anything else": report it, don't act on it.
- If the window has fully passed with no reply, the jobs expire on their own (each cron line is pinned to one date). Offer
  to run the skill again for the next working day.
