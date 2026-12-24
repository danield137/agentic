---
status: accepted
date: 2026-12-23
decision-makers: Daniel Dror
---

# Show work in progress from every local copy of a repository

## Context and Problem Statement

Agents often work side by side, each in its own local copy of the repository
(a Git worktree). The canvas shows the backlog in one copy, so work in the
others stays invisible until it's merged and done. Live could show it, but only
for agents that call `report_backlog_task`, in the same copy, and with sharing
turned on. How can the canvas show which tasks someone is working on, whatever
tools their agent uses?

## Decision Drivers

* Saying "I'm working on this" takes one edit in a text editor.
* Nobody edits a copy other than their own, or commits anything to be seen.
* Agents can see which tasks are taken before they pick one.
* Reports keep their scope: private unless shared, and tied to one local copy.

## Considered Options

* A 🚧 mark in the Markdown file, read from every local copy.
* Share Live reports between the copies of a repository.

## Decision Outcome

Chosen option: "A 🚧 mark in the Markdown file, read from every local copy",
because it works for every agent that can edit a file.

The bundled adapter finds the marks. The provider turns that on with
`readOtherCopies: true`, so the adapter also reads the same file in the
repository's other local copies, but only for tasks marked 🚧. Board shows those
tasks first, Live lists them above the reports, and `backlog_read` returns them.
The `backlog` skill tells agents to set and remove the mark.

This doesn't change the
[boundaries of Live reports](2026-11-28-live-reporting-boundaries.md). A mark is
part of the project's own file, not a report. It says only that someone works on
a task, and gives nobody control over their agent.

### Consequences

* Good, because parallel work shows up within seconds, without setup.
* Bad, because a forgotten mark stays until someone removes it. Live shows when
  the copy's file was last saved.
* Bad, because cloud sessions and other computers aren't covered.
* Bad, because earlier versions of the canvas don't know the mark. They hide a
  marked task, report its line as a mistake to fix, and can give its ID to a new
  task. The file then has that ID twice, and doesn't open until someone fixes it.
  Update the plugin before agents start to mark tasks.

### Confirmation

A test makes a real second copy with `git worktree`, marks a task there, and
checks Live, `backlog_read`, and that the shown file stays unchanged. Another
checks that a marked task keeps its Live reports.

## Pros and Cons of the Options

### A 🚧 mark in the Markdown file, read from every local copy

* Good, because it needs no tool, and the mark is next to the task.
* Good, because it shows work on tasks that only another copy has.
* Bad, because it says only that someone works on the task, not how far they are.

### Share Live reports between the copies of a repository

* Good, because a report can say more, such as the current step.
* Bad, because it misses every agent that doesn't report, and would show private
  reports outside the copy they were made in.
