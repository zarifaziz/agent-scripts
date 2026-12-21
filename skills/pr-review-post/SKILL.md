---
name: pr-review-post
description: Draft Zarif's "PRs needing review :thankyou:" post for the PeerAI #eng-pr-reviews-external Slack channel from his open peertechbio PRs, grouped by topic with raw links, and flag any PR that a reviewer can't act on yet. Use when asked for "my PRs that need review", "PRs needing review", "the eng channel post", "PRs to post on #eng-pr-reviews-external", "bump my PRs", or "draft my review post".
---

# PR review post

Builds the post Zarif puts in #eng-pr-reviews-external (`C06PKGSB341`) to ask for reviews. The output
is a draft for him to paste. Never post it: he sends it himself.

## 1. Collect the PRs

```bash
gh search prs --author @me --owner peertechbio --state open --limit 100 \
  --json repository,number,title,isDraft,url
```

Leave out **peer-agent-scripts** PRs: Zarif merges those himself after an agent
review. Leave out **drafts** too, and list them in the report.

For each remaining PR, get its state:

```bash
gh pr view N -R peertechbio/REPO --json \
  reviewDecision,mergeable,reviews,commits,body,baseRefName,headRefName
gh pr checks N -R peertechbio/REPO --json name,state,bucket
gh api graphql -f query='query{viewer{login}
  repository(owner:"peertechbio",name:"REPO"){pullRequest(number:N){
  reviewThreads(first:100){nodes{isResolved
    first:comments(first:1){nodes{author{login} body}}
    last:comments(last:1){nodes{author{login}}}}}}}}'
```

- **Human** means not `claude`, not a login ending in `[bot]`, and not you
  (`viewer.login`).
- **`mergeable: UNKNOWN`** means GitHub hasn't finished computing it. Ask again
  before you report it.
- **Stacked:** a `baseRefName` other than `main` is another PR's branch. Find it
  with `gh pr list -R peertechbio/REPO --head <baseRefName>`.

## 2. Sort each PR

Put each PR in the first group it matches:

| PR | Group |
|---|---|
| Approved: `reviewDecision` is `APPROVED`, or every human reviewer's latest review is `APPROVED` | Left out of the post and offered for merge, unless another PR for the same feature is in the post: then it stays in that topic group with `(approved)` |
| First line of the description matches `^\[PR made by the .* agent from the #ai-collective\]` | "AI collective PRs", last |
| Anything else | A topic group |

There is no "Re-review" group. A PR whose reviewers' requests are done stays in
its topic group with a re-review note, so every PR for one feature sits together.

Sort a stacked PR on its own first. If its parent is in the same group, list it
right after the parent.

**Requests are done** when, for each human reviewer's latest `CHANGES_REQUESTED`
or `COMMENTED` review (skip empty-body `COMMENTED` reviews: those are thread
replies, and rule 3 covers threads):
1. A commit after its `submittedAt` changes the code. Commits whose headline
   starts with `Merge` don't count.
2. Every request in the review body has been dealt with. Read the body and the
   new commits, and check each request yourself.
3. Every unresolved thread a human started ends with a comment from you.

With no such review, the PR is not a re-review. For a re-review PR, write what
was addressed after the URL, e.g. `(re-review: Box check done)`, and list it
first in its group. An AI collective PR that meets these 3 gets the same note.

**Flags** apply in any group, including approved PRs. List them under the post:
- conflicts (`mergeable: CONFLICTING`)
- any check with `bucket` `fail` (name it)
- `evals_gate` still `PENDING`: evals haven't run, so it can't merge

**Topics:** group by Linear project, not by ticket. Look up each PR's `PEE-`
ticket (`get_issue`) and put PRs from the same project together, even when
their tickets differ. A connector alarm and the chat approval cards both go
under "Connectors". Only a PR with no project goes under "General fixes", and
that heading is left out when nothing is under it.

Every heading starts with the Linear project name, so a reviewer knows which
project the PRs belong to. A theme with no project reads as random. Write
headings as `Project: theme`, in plain words, never by repo:
- `Chat per user: multiple users can see the agent's edits live`
- `Software factory: removing AWS CodeArtifact from our repos (PEE-3812)`
- `Chat agent foundations: chat autocompaction (PEE-1347)`
- The project name alone when the PRs are a mix with no shared theme:
  `Connectors`.
- The theme says what the change does and for whom, or where it lands ("from
  our repos"), not just the feature's name.
- Add a `(PEE-N)` only when every PR in the group is one ticket. A group that
  mixes tickets gets no ticket id.

## 3. Check the last post

Search Slack for Zarif's last post in #eng-pr-reviews-external: `from:<@U0BJ007A03V> in:<#C06PKGSB341>`,
with keywords `PRs needing review` or `ready for review`. Read its thread.

- **Bump or new post.** If the post is under a week old and any of its PRs is
  still open, suggest a **reply in that thread** with the full list of PRs that go
  in the post, old and new. Remind the user to tick "Also send to #eng-pr-reviews-external". Otherwise, suggest a
  new post.
- **Holds.** If someone in the thread asked to hold PRs (a release freeze, say),
  respect it and say so.
## 4. Write the post

Format, exactly:

```
PRs needing review :thankyou:

<Topic in plain words>
https://github.com/peertechbio/peer-api-svc/pull/889  (re-review: Box check done)
https://github.com/peertechbio/peer-db-svc/pull/374  (approved)
https://github.com/peertechbio/peer-fe/pull/1064
https://github.com/peertechbio/peer-fe/pull/1072  (stacked on #1064)

AI collective PRs
https://github.com/peertechbio/peer-api-svc/pull/909
```

- Raw URLs, each on its own line. The heading and its URLs sit on consecutive lines
  with no blank line between them; one blank line separates each group. Blank lines
  between URLs show as big gaps in Slack. No tables, no markdown links, no titles
  after the URL.
- Mark a stacked PR with `(stacked on #N)`.
- No version labels like "v0", and never the words "seam" or "nits".
- End with the reviewers' @mentions on their own line, after a blank line:
  `@Nader Nasr @Leyla @Jackson Deng`. Zarif added this line himself when he
  posted the draft on 2026-12-21.

## 5. Report

Give the post as plain lines at column 0, with no code block, quote or indent. Below it, give one line each for:
- Approved PRs left out, ready to merge
- Flagged PRs, with the flag
- Drafts

Then offer the next step: merge the approved PRs, fix the flagged ones, or save the
post as a Slack draft (`slack_send_message_draft`, channel `C06PKGSB341`).
