---
name: orca-upstream-pr
description: Prepare and maintain issue-linked Orca contributions to stablyai/orca. Use for duplicate checks, upstream issue and PR publication, visual proof, review feedback, and lifecycle reconciliation.
---

# Orca upstream contributions

Load the current upstream `.github/CONTRIBUTING.md` and `.github/pull_request_template.md` from a freshly fetched `stablyai/orca:main`. Apply the fork update and release procedure in [MAINTENANCE.md](../../MAINTENANCE.md) for packaging work.

## Resolve the issue and PR before publishing

1. Search both open and closed issues and PRs in `stablyai/orca`. Search by user-visible symptom, action label, affected surface, and known numbers. Read the issue timeline, linked PRs, closure comments and current upstream code when their states differ.
2. Proactively submit important fixes and features upstream to `stablyai/orca` (and include them in the fork via `selection.json`) rather than leaving them fork-only. Reuse an existing issue that covers the change, and leave one concise English comment on relevant issues opened by others (see below) so we track progress. Reuse or update an active, clean PR for the same change when its status and permissions allow. When another contributor's open PR is stale, conflicting with `main`, or has unresolved review findings, take it over onto fresh `stablyai/orca:main`, fix the review issues, credit the original author and PR (`Co-authored-by` and description link), and open a fresh upstream PR linked to the matching issue. For a closed PR, check the stated replacement and what actually shipped before proposing remaining work.
3. If no issue covers the change, open one before the PR. Write both in English. For a bug give the platform and version when known, concise reproduction, actual and expected behavior. For a feature describe the user task, current friction and expected result. Use a sanitized minimal example.
4. Target `stablyai/orca:main` with an atomic feature or fix from an isolated branch based on fresh upstream. Tag the issue as `Fixes #NUMBER` when the PR delivers it. For a partial contribution, follow the current template and issue guidance on linking. Keep fork packaging and compatibility overlays in `gentslava/orca`. When an upstream maintainer opens or merges a cleaner replacement for one of our PRs, close our superseded PR with a thank-you note linking the replacement and switch `selection.json` (`replacements` + `include`) to it.

## Follow issues opened by others

The owner authorizes comments on relevant issues opened by other people that we track for the current task or fork selection. Read the thread and check for an existing comment from the owner's GitHub account first. If there is none, leave one short English comment explaining our affected use case, a verified observation, or the linked contribution. This makes the owner's participation visible and helps follow notifications. Do not promise notifications regardless of GitHub settings, post empty acknowledgements, duplicate comments on each audit, or comment on unrelated issues. Record the comment URL in the audit report.

## Recheck before refreshing a PR

Read the linked issue’s state reason, closure discussion and successors. Compare the conflicting code and the original reproduction with current upstream. Verify equivalent behavior when upstream solved the issue differently. Close our obsolete PR with the reason and successor once the linked issue’s closure is understood. If a distinct gap remains, reuse a matching upstream issue and PR, or open a focused issue before proposing a replacement. When maintainers decline the approach, clarify the unmet need or propose a solution that fits their direction. Keep a still-needed fix in a fork issue and PR when upstream cannot take it. Aim for official desktop and mobile releases. Use [the lifecycle procedure](../../MAINTENANCE.md#decide-whether-a-pr-still-belongs) for the selection decision.

## Prepare the review

- Fill every required section of the current template. Start with the effect on the user. Explain the specific mechanism, affected platforms and hosts, verification performed, performance cost, risk and rollback. Make an explicit `## Performance` entry. Keep any generated PR test LoC block intact when editing a description.
- Capture actual before and after UI in English with the same sample and viewport. Remove personal paths, account names and transcripts. Embed the images or video in the PR's Visual Proof section with native GitHub attachments. Use `gh pr create --body-file FILE --attach BEFORE --attach AFTER` or the corresponding `gh pr edit` command. For an upstream repository without upload access, attach the images to a relevant public fork issue or PR, then reference those native attachment URLs inline in the upstream body. Verify the saved body and confirm that both image URLs load without authentication. Explain when a change has no visual or interaction effect and use the template's `N/A` wording.
- Run the checks relevant to the change and report their exact scope. Distinguish fixture checks, device checks, typechecking, hosted CI and publication. Follow [MAINTENANCE.md](../../MAINTENANCE.md) for the fork's default package run.
- Open ready for review when the scoped change and its review material are ready. Use draft status for a known pending prerequisite and identify it in the body. Verify the target repository, base, head SHA, issue link, visual evidence and draft status after opening or editing.
- Follow review comments and actual checks. After publishing a requested revision, verify the PR head and leave one concise English review update with the short SHA, specific changes, checks and any limitations. Ask maintainers to take another look when ready. Check for an existing update on that head first. Respect maintainer holds and avoid duplicate pings. Fix a failure on its source branch and verify the new head. Reevaluate merged or closed work on the next fork update, including code delivered by a replacement. Delete merged feature branches as documented in the fork runbook.

Previous merged contributions illustrate the pattern. PR 54071 linked issue 54070 and explained the concrete mobile send failure and scoped validation. PRs 33403 and 41540 combined a user-facing description with inline visual evidence. Read the live template for requirements added since those PRs.
