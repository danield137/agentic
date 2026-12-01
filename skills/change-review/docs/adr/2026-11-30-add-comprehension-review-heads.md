---
status: accepted
date: 2026-11-30
decision-makers: Skill maintainer
---

# Add two comprehension reviewers without replacing existing heads

## Context and Problem Statement

The seven-head review gives each reviewer a summary and enough surrounding code to verify findings.
That helps them judge the change, but it does not show where the diff loses a cold reader or which
assumptions a newcomer needs explained to understand it.

## Decision Drivers

* Preserve the seven existing areas of review and their separate ownership.
* Turn each comprehension problem into a specific, actionable finding, not just a score.
* Keep each reviewer blind to information that would defeat its purpose.
* Report one ranked review without duplicate comments.

## Considered Options

* Merge existing heads to make room for the new checks.
* Add two score-only checks alongside the existing review.
* Add two finding-producing heads to the existing seven.

## Decision Outcome

Chosen option: "Add two finding-producing heads to the existing seven", because reading a diff cold
and explaining it to a newcomer are different ways to uncover problems. Retain the original seven
heads and rank verified findings from all nine together. Keep the scores separate from severity.

### Before and After

Use sequence diagrams because the change concerns what each reviewer sees and how their findings
reach the coordinator.

#### Before

```mermaid
sequenceDiagram
    actor User
    participant C as Coordinator
    participant S as Seven specialists
    User->>C: Request a change review
    C->>S: Scope and purpose summary
    S-->>C: Findings
    C->>User: Verified, ranked findings
```

#### After

```mermaid
sequenceDiagram
    actor User
    participant C as Coordinator
    participant S as Seven specialists
    participant W as WTF reviewer
    participant E as Junior explainer
    participant J as Junior learner
    User->>C: Request a change review
    par Existing reviews
        C->>S: Scope and purpose summary
        S-->>C: Findings
    and Cold read
        C->>W: Changed lines only
        W-->>C: Stops and candidate findings
    and Teach-back
        C->>E: Scope and purpose summary
        E-->>C: Short explanation
        C->>J: Explanation only
        loop Bounded follow-ups as needed
            J-->>C: Teach-back and blocking questions
            C->>E: Blocking questions
            E-->>C: Clarifications
            C->>J: Clarifications
        end
        J-->>C: Final teach-back
        C->>E: Final teach-back and question chain
        E-->>C: Candidate findings
    end
    C->>User: Verified, ranked findings and separate scores
```

### Consequences

* Good, because a finding can show exactly where a reader got lost and what would help.
* Good, because the coordinator can exclude context-only misunderstandings and merge duplicates.
* Bad, because nine heads require ten agents and the teach-back can take multiple turns.

### Confirmation

Verify that all nine heads are reported, WTF receives only changed lines, and the Junior learner
gets no repository context beyond the explanation. Independent follow-ups do not increase Junior
depth; dependent follow-ups do. Only verified, actionable problems enter the ranked findings.

## Pros and Cons of the Options

### Merge existing heads to make room for the new checks

* Good, because it keeps the head count at seven.
* Bad, because existing concerns lose their dedicated reviewer.

### Add two score-only checks alongside the existing review

* Good, because it leaves the findings workflow unchanged.
* Bad, because scores alone do not tell the author what to fix.

### Add two finding-producing heads to the existing seven

* Good, because it keeps the original coverage and makes the new observations actionable.
* Bad, because it costs more time and requires deduplication across nine heads.

## More Information

[Change Review skill](../../SKILL.md)
