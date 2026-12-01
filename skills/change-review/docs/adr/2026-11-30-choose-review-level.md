---
status: accepted
date: 2026-11-30
decision-makers: Skill maintainer
---

# Ask users to choose the review level

## Context and Problem Statement

The change-review workflow runs all nine heads for every review. A user who only wants a first
pass on correctness and avoidable complexity pays for the same coverage as a full review.

## Decision Drivers

* Let the user decide how much review coverage they need before the work starts.
* Keep existing review requests and the ranked finding format.
* Keep all nine heads available without changing their reasoning settings.

## Considered Options

* Run all nine heads unless the user requests less coverage.
* Ask the user to choose Quick, Medium, or Full for each review.

## Decision Outcome

Chosen option: "Ask the user to choose Quick, Medium, or Full for each review", because the user
should decide which checks run. Quick covers Correctness, Complexity, and Hacks. Medium adds
Consistency and Readability. Full runs all nine heads, including WTF and Junior. The level changes
which heads run, not their reasoning effort or how findings are ranked.

### Before and After

Use sequence diagrams because the decision adds a user choice before reviewers are started.

#### Before

```mermaid
sequenceDiagram
    actor User
    participant C as Coordinator
    participant R as Review heads
    User->>C: Request a change review
    C->>R: Run all nine heads
    R-->>C: Findings
    C-->>User: Ranked review
```

#### After

```mermaid
sequenceDiagram
    actor User
    participant C as Coordinator
    participant R as Review heads
    User->>C: Request a change review
    C->>User: Ask for Quick, Medium, or Full
    alt User chooses a level
        User-->>C: Selected level
        C->>R: Run only the heads for that level
        R-->>C: Findings
        C-->>User: Ranked review with selected coverage
    else No level is selected
        Note over C,R: No reviewers start
    end
```

### Consequences

* Good, because Quick and Medium use fewer agents, and Full preserves the original coverage.
* Good, because the report distinguishes intentionally skipped checks from unavailable reviewers.
* Bad, because each review requires a choice before it can start.

### Confirmation

Every review asks for a level before reading the diff or starting reviewers. Quick starts three
heads, Medium five, and Full nine. Only Full reports the WTF count and Junior depth. All levels
use the existing invocation and ranked finding format.

## Pros and Cons of the Options

### Run all nine heads unless the user requests less coverage

* Good, because review can start immediately.
* Bad, because users who omit a level get the most expensive review.

### Ask the user to choose Quick, Medium, or Full for each review

* Good, because coverage and cost are an explicit choice.
* Bad, because reviews with no selection cannot start.

## More Information

See the [Change Review skill](../../SKILL.md) and the
[decision to add the two comprehension heads](2026-11-30-add-comprehension-review-heads.md).
