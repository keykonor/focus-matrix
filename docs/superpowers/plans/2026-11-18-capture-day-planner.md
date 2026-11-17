# Capture and Day Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement the approved Capture and 24-hour planner and install the verified desktop build.
**Architecture:** Local deterministic capture parser, controlled preview UI, narrow durable transactions, and a calendar timeline using existing agenda and memo data.
**Tech Stack:** React 19, TypeScript, Tauri 2, Vitest, isolated Edge CDP.
**Spec:** docs/superpowers/specs/2026-11-18-capture-day-planner-design.md (approved: 实现所有功能).

## Global Constraints
- Real-time preview; confirmation before saving; no unrelated matrix draft commits.
- Keep OCR/local-model long-text extraction, evidence, duplicates and undo.
- Keep all existing memo modes, attachments, history, settings and native update nonce protections.
- Native formal build and install-local; source snapshots before/after; full data backup before installed access.

## Review Focus
- Incomplete date/time must not silently turn into an incorrect appointment.
- Cross-midnight duration and hidden hours must remain visible.
- Concurrent queued saves must not reintroduce old data or commit matrix drafts.
- Repeated keypresses and save failures must not duplicate or lose capture inputs.
- Long notification paste must require a choice before splitting into records.

### Task 1: Local capture parser
Files: src/captureModel.ts, src/captureModel.test.ts.
Interface: parseCapture(text: string, today: string, contextDate?: string): CaptureDraft[]; readyCapture(draft): boolean.
- [x] Write RED tests for Chinese dates/times, relative dates, durations, midnight, invalid/incomplete inputs, default targets and multi-line records.
- [x] Implement typed drafts with editable title/date/startTime/endTime/period/deadline/target/quadrant/sourceText/error/suggestedDate.
- [x] Run tests GREEN and review API before UI integration.

### Task 2: Timeline and planning requests
Files: src/components/DayPlanner.tsx, src/dayPlanner.ts, src/dayPlanner.test.ts, src/components/dayPlanner.css.
Interface: DayPlanner props date/today/agenda/tasks/hours/previews/renderMemo/onPlan/onComplete/onCreateTask/onEdit. PlanRequest has eventId? taskId? date/startTime/endTime?; onPlan returns Promise<void>.
- [x] RED tests for overlap layout, durations, midnight and point events.
- [x] Build proportional day timeline, unplanned list, current-time line, drag and keyboard plan preview/confirm, hidden-hours expansion and memo slots.
- [x] GREEN unit checks and isolated screenshot review.

### Task 3: Capture UI and narrow transactions
Files: src/components/CapturePanel.tsx, src/captureCommit.ts, src/captureCommit.test.ts, src/App.tsx, src/components/CalendarPanel.tsx, src/components/TitleBar.tsx, src/components/ChatImportPanel.tsx.
- [x] RED tests prove narrow merge keeps baseline task text while adding confirmed new tasks/events atomically.
- [x] Implement live parser previews, editable chips/fields, Enter/IME protection, batch choice, image/native drop handoff, preserved draft on close, save retry and success only after durable commit.
- [x] Add Ctrl+K, common title entry and calendar capture integration; retain OCR pipeline and support seed inputs.
- [x] Reuse existing agenda editor for full event metadata; ensure saved events and preview shown on planner.

### Task 4: Browser acceptance, review, build and install
Files: scripts/check-capture-planner.mjs, docs/capture-planner-update-20261118.md, AGENTS.md.
- [x] RED browser check before new UI exists; GREEN after implementation: no save before confirm, failure retry, IME, multiline choice, dates, timeline, planning, existing memo preservation, reload and narrow windows.
- [x] Run full Vitest, frontend build, relevant existing browser tests and source policy.
- [x] Fresh independent code review; repair actionable findings and run covering checks.
- [x] Save source version; build npm run tauri build -- --no-bundle; install via scripts/install-local.ps1 with backup and full preservation checks.
- [x] Record evidence, limitations and installed backup/hash; save final source version.

## Progress
Work on existing codex/subtasks-20261104 development branch; no main branch edits. Source pre-change snapshot 2237441 and earlier baseline 6b9f577 preserved. Tasks 1 and 2 have disjoint owned files and may execute concurrently; root owns integration and installed data.

Completed: 211 Vitest tests, 12 expanded browser groups and existing regressions passed. Independent review four findings fixed, scoped verification109/109. Formal build and install-local complete; 448 protected files match, complete Store byte-identical. See docs/capture-planner-update-20261118.md.
