# Proving a fix

The proof is a comparison: one check, run the same way on unfixed `main` and on the branch. Examples are from a bug
where a deleted block came back if you opened another patient before the delete had saved.

## Start the stack

- Start every service the screen needs, not only the app. A missing piece can look like a product bug: peer-fe without
  its chat server shows an error overlay that swallows every click.
- Confirm each port belongs to the checkout under test (the listening process's working directory). Use free ports and
  leave other sessions' servers alone.
- Confirm the flags the running app really sees. The peer-fe bundle reads `.env` and ignores shell values.
- Put starting and stopping in one script when the repo lacks one. It checks what it needs up front, waits for each
  service to answer, says which log to read, and stops only what it started. Prove the script too: `up`, test, `down`,
  then check nothing is still listening.

In peer-fe, use `e2e/local/` if the checkout has it. Read its README first; it has a stack script, made-up data and a
"Prove a fix" section. Local browser traps are in the work wiki's `local-e2e-gotchas` page.

## Make the data

- Seed made-up data in its own org, put it back before each test, and remove it afterwards. Check the rows are gone.
- Make it complete enough to be realistic. A document with no data sources crashed a screen, and one with a nameless
  data source made every save return 400. Both looked like bugs in the fix.

## Write the check

1. **Act as the user does**: real clicks through the real dialogs, against the real API and database.
2. **Show the test reached the bug.** Assert the state that makes it possible, just before the trigger. Example: the block
   is gone from the page *and* still in the database, so the save really was waiting.
3. **Assert at the moment it matters.** Polling hides a flicker. Example: read the page once, straight after the switch.
4. **Check separate places**: the page, the stored data, and the requests sent. Example: exactly one remove was sent.
5. **Outlast the timer, then reload.** Example: wait past the 5 second undo window, reload, look at both patients.
6. **Add a control** for nearby behaviour the fix could break, passing on both builds. Example: undo still works.
7. **Cover each variant that takes a different code path.** Example: a heading, and a block another block uses.
8. **Fail on any uncaught page error.**

## Run it

- Put unfixed `main` in its own worktree with `git worktree add --detach .worktrees/<issue>-main origin/main`
  (`/create-worktree` would push a branch). Copy in `.env` and the new test files, install, and use a free port. Run the two builds one after the other if they share
  data.
- Read why `main` fails. It has to be the reported symptom, not a missing selector or a bad login.
- Run the branch 3 times in a row. For a timing bug, never slow the machine down to force it.
- Watch the video or look at the frames. Passing tests once hid a crash overlay that only the recording showed.
- When something else breaks, run it on `main` before blaming the branch. If `main` does it too, report it separately.
- After changing the test, the data, the script or the fix, the old results no longer count. Run both builds again.

## Report it

Use a small table: each check, its result on `main`, its result on the branch. Give counts you actually saw. Say how each
claim was established: in a browser, by a unit test, or only by reading the code. List what was not checked.
