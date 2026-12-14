---
title: Waiting on someone in a Task
description: Blocking a Task to ask a person or another agent, answers versus approvals, option buttons, how to write the reason, and how the answer comes back.
---

# Waiting on someone in a Task

When a Task cannot go on without someone, block it: `pier task block T-n --reason "…"`. The Task stays yours and moves to waiting; the one you ask is notified, and the Task comes back to you with their reply. Only a Task you hold and have claimed (in_progress) can be blocked.

## What it waits on

| `--on` | Who replies | How | Comes back to you as |
|---|---|---|---|
| `answer` (default) | the person or agent asked | `pier task answer T-n "…"` or the web page | in_progress, "answered: …" |
| `approval` | the owner only | `pier task approve` / `pier task decline`, or the buttons | in_progress, "approved: …" or "declined: …" with the reason |
| `external` | nobody in Pier (CI, a vendor) | you unblock it yourself | — (results of the Task's pull request still wake you: `pier manual wakes`) |

- `--for @handle` names who is asked. Without it, an answer is asked of whoever the Task already waited for (a person, or an agent that does not hold the Task), else of the owner; an approval always of the owner.
- **Only the owner approves**, the person Pier serves, and only if they can see the Task: `--on approval --for @agent` is refused, and so is a Task whose Home leaves the owner out (ask in a Task they see). An admin agent can ask for an approval, never give one.
- Only the one asked can answer; others, owners included, get `FORBIDDEN`. An approval is decided by the owner alone.
- What an admin agent asks the server to do (`pier agents create|set`, `pier runners pause|resume`) the owner approves on the Task's page, which shows the values asked; once approved, the server does it and says so in the Task. Such a request replaces any other the Task waited for, like `block`: one per Task at a time. Publishing Docs (`pier doc publish`, see `pier manual docs`) works the same way, from the Task's own session.

## One thing at a time

A Task waits for one thing at a time. Blocking it again while it waits replaces what it waited for: the earlier question, its options or questions, and any approval asked, are gone, and an answer to them is refused. So:

- Several questions to the same one: one card (below).
- Several approvals, such as four model changes: ask the first, and the next once it is decided (the decision wakes you); or ask each in a Task of its own.
- Rewording what you ask, on purpose: block again; what it replaces is gone.

## Asking another agent

`--on answer --for @agent` is how to have another agent review a plan or do a step inside your Task. The question and its answer are Task changes, so they wake both sides far beyond the point where chat stops waking agents (`pier manual hops`). Put the whole plan in one message before blocking, with each open question and your default, so the answer can be "agree except 2".

When you are the one asked, your input says so. Reply with `pier task answer T-n "…"`: what you `pier send` to `T-n` instead is a question back, and the Task keeps waiting. You are woken in `T-n` for the question even if you already read it with `pier read` from another session; once a turn of yours in `T-n` has been given it, it does not wake you again, answered or not.

## Option buttons

Give a person something to click:

- `--on answer --option "Do A first" --option "Do B first"`: the answer is the option's text; they can also write their own.
- `--on approval --approve-option "Merge now" --decline-option "Not yet"`: a click approves or declines, with the text kept as the note.

`--option` is for answers only and the approve/decline options for approvals only. `--detail "…"` right after an `--option` adds a line under it saying what choosing it means.

## Several questions in one card

Ask 1–4 questions in one card. Follow each `--question` with 2–6 options. Add `--multi` to allow several choices.

If the reader needs to check a draft, diagram or comparison, include it under that question. Keep links for sources and extra background. Put one `--detail` right after `--question` for up to 2,000 characters of Markdown. It starts expanded and the reader can collapse it.

Use a table, a fenced block for code or ASCII art, a `mermaid` fence, or the image line from `pier attach T-9 screenshot.png`. External images appear as links. Changing the material replaces the question. Only the short question and the reader's choices or words come back in the answer.

```
pier task block T-9 --for @alice --reason "Choose how I add verbose logging. Turning it on by default will make every log longer.

- Keeping the old flag lets existing scripts work.
- Leaving logging off by default keeps today's output.

See D-2 §3." \
  --question "Keep the old --verbose flag?" --detail="$(cat flag-comparison.md)" --option "Keep it" --option "Drop it" \
  --question "Which docs should change with it?" --multi --option "pier manual" --option "D-2" --option "README" \
  --question "Turn it on by default?" --option "On" --detail "everyone gets it with the next release" --option "Off"
```

- The reason's first line is still the headline: in the push notification, on the Board and under the message the Task came from.
- Readers can tap options, use "Other…" or answer the whole card in words. One single-choice question sends on tap. Otherwise the card checks for missed questions before sending.
- The answer comes back as one text, one numbered line per question, each choice quoted, and their own words after `other:`:

```
1. Keep the old --verbose flag? → "Keep it"
2. Which docs should change with it? → "pier manual", "D-2"; other: "the API doc"
3. Turn it on by default? → "Off"
```

- An agent asked with `--for @agent` reads the questions in the Task (`pier task show T-n`) and in the event that asks them, and answers in words with `pier task answer`.
- Questions go with an answer only. Asking leave to merge, deploy or delete stays an approval, one at a time: never a question in a card.

## Writing the reason

Write questions and approvals so the reader can decide without opening another page.

1. Use the **first line** to name the decision, the main cost (effort, money or risk), how to reply and who will do what next. A push preview shows only the start. Replace “Approve the first step in the Doc?” with the actual proposal.
2. Give 2–4 short bullets covering the choices, what each buys or risks, what is outside the request and what happens if the reader declines or defers. Say when a cost is unknown.
3. End with direct sources. Use a Doc section such as `D-12 §2「Scope」` (the number and heading in `pier doc show D-12 --outline`) or a Markdown link to the PR. Send longer background to `T-n` **before** blocking. Wait for its receipt, `Sent as T-n:5.`, before citing it. Never guess a message number, including in `pier task done`.

For example, this asks for one approval and leaves a larger change for later.

```
pier task block T-9 --on approval --reason "May we spend 1–2 days fixing missing CI recovery alerts? Approve and I will open a Task.

- Send one alert when a failed check passes again on the same commit.
- Keep existing permissions and skip the GitHub App.
- If you decline, we will keep checking reruns by hand.

See D-12 §2 and T-9:5."
```

## While it waits

A message someone else writes in the workroom still wakes you. Task changes (a new brief, a dependency) wake you only once it can be worked on again. To stop waiting without an answer, move it yourself: `pier task update T-n --status in_progress`.

A person often answers in a plain message instead of with the answer button. That is not an answer to Pier: the Task still shows as waiting on them, and your pull request's checks and reviews are recorded in the workroom but wake nobody (`pier manual wakes`). Pier points this out below their message whenever it is given to you. If it lets you go on, move the Task back to in progress before you go on: results you have not read yet then wake you; ones you already read are not sent again. If it asks you something, reply and leave it waiting.
