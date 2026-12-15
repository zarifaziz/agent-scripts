---
name: fix-linear-issue
description: Take a Linear issue from link to a proven, reviewed, green PR.
disable-model-invocation: true
argument-hint: <issue-link>
---

# Fix a Linear issue

`/fix-linear-issue <issue link or PEE-id> [extra instructions]`

Take the issue to a PR that is **proven**: the same check is red on `main` and green on the branch, driven the way
the user hits it. Each step names the skill that does the work. Load that skill and follow it; where this file says
something different, this file wins.

Running this command approves the branch, commits, pushes, the PR, the issue's status and replies to review bots.
Work through to the end without asking, and stop only at a **Stop** below. Merging is not included.

## 1. Find the real problem

Read the issue, **every comment** (`list_comments`, inline ones too), its images (`extract_images`), and linked issues
and PRs. A later comment can overturn the description. Check the claims against the code on a freshly fetched `main`.

Look for work already under way: an open PR, a remote branch or a `.worktrees/` folder carrying the issue id.

Then tell Zarif, in a few lines:
- what the user does and what they see, in time order, in product words. Define any term a newcomer would not know
- what the issue got wrong, if anything, and who corrected it
- **done when**: the outcomes a user can observe

**Stop** if someone else is already on it, it is already fixed on `main`, or the right behaviour is a product decision
nobody has made. Give the context, the options and a recommendation in one message.

Done when every comment is accounted for and the problem is stated. Set the issue to In Progress. Rewrite its title or
description only if a comment there asks for that; otherwise the correction goes in the PR.

## 2. Set up

Use the existing worktree for this branch if it is yours, otherwise `/create-worktree` with the issue's
`gitBranchName`. Read the repo's `CLAUDE.md` and the wiki pages that match the area. An issue spanning repos gets one
worktree and one PR per repo, with the merge order stated in each.

## 3. Go red

- **Bug:** `/diagnosing-bugs`, through to a failing regression test. For a timing bug use fake timers or a delayed mock.
  Never add CPU or memory load, whatever that skill suggests: it freezes this Mac.
- **Feature or change:** `/tdd`, starting with a failing test for the first "done when" outcome.

Done when the test fails for the reason in step 1. If no unit or integration test can reach the bug, the step 5 check,
red on `main`, is the failing test: write it now, before the fix.

**Stop** if a bug will not reproduce after real attempts: say what you tried and what you need. Never ship a guess.

## 4. Go green

Make the smallest fix for the root cause. Then revert each fix site on its own and confirm a test fails; a site with no
failing test needs one. Look for the same bug in sibling code paths, and list any you leave alone.

Run the repo's own full checks (lint, types, tests) and commit.

## 5. Prove it end to end

Read [PROVING.md](PROVING.md) first, every time. It holds what makes the evidence trustworthy.

Take the first that fits:
1. **Nothing visible in a browser changed:** drive the real API, queue or worker from a script.
2. **The repo has a scripted local stack, or the bug depends on timing:** write a browser spec that can be rerun.
3. **Anything else:** `/e2e-test`, with the "done when" list from step 1 as its definition of done. Run it on both
   builds. A fail on `main` is the expected "before" result, so carry on. Skip its confirmation prompts and its PR step.

Start missing services yourself. If tooling is missing, build the least that makes the proof repeatable and document it
briefly beside the code.

Done when every "done when" outcome has before and after evidence, or is written down as not checked.

## 6. Review with fresh eyes

In parallel, both with `model: "opus"`:
- `/code-review` against `origin/main`, with the issue plus the step 1 correction as the spec
- one **blind** reviewer: give it the problem, the decided behaviour and the diff, and nothing about earlier findings.
  Ask for YES or NO, with blockers

Tell both not to edit, commit or push, and check `git log` and `git status` afterwards. Check each finding against the
code before acting on it. A fix gets a test that fails without it, a rerun of step 5 if behaviour changed, and a fresh
review of the new diff.

Done when the latest diff has a YES from the blind reviewer and no open blockers.

## 7. Open the PR

1. `/make-pr-descriptions`. Open it **ready**, not draft. In peer-api-svc the title ends `(PEE-123)`, not `[PEE-123]`.
   The opening must make sense to someone who has never seen this part of the product: what changed for the user, the
   product terms it relies on, then the bug. Include the before and after results, anything not checked, and known gaps.
2. If the change is visible in the frontend, `/narrated-pr-demo`. Put the video **in the PR body** near the top: upload it
   as a comment, copy the `user-attachments` URL into the body, then delete the comment. Watch the frames first.
   Set `DEMO_BASE_URL` to this branch's local app and skip the skill's dev-environment sign-in. Load
   `OPENAI_API_KEY` from `backend/peer-api-svc/.env` for that one command, without printing it. Delete the demo files afterwards without asking.

Keep private wikis, the metarepo and local paths out of the PR, code and issue.

## 8. Get it green

Watch CI to the end. Fix failures this branch caused, and report the ones it did not.

Follow `/address-pr-comments` for review bots. When a person comments, show Zarif the comment with a proposed fix and
reply, and wait.

Done when CI is green on the latest commit and every bot comment has a reply.

## 9. Clean up and report

Stop the processes you started, by PID. Remove test data and the `main` comparison worktree. Keep the branch's worktree
for review changes. Save anything worth keeping to the right wiki.

Report, shortest first:
- fixed or not, and the PR link
- the bug as a short user story, and the fix in a sentence
- before and after results
- anything not checked, and known gaps, offering to file issues for them
- what changed outside the PR, such as the Linear issue
- what happens next: Zarif watches the video and a teammate approves
