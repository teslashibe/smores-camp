import { expect, test } from "bun:test"
import { reduceWork, type WorkEvent } from "../../bundled/camp-leader/events"
import type { Work } from "../../bundled/camp-leader/work"

test("Penny native summary is visible on the card while absent execution evidence keeps it verifying", () => {
  const work: Work = {
    id: "penny-work", scope: "synthetic-business-scope", memberId: "penny", ownerSessionId: "penny-owner",
    childSessionId: "penny-child", attemptId: "penny-attempt", origin: { kind: "scheduled", key: "local-window" },
    state: "queued", attempt: 1, createdAt: 1, updatedAt: 1, lastSequence: 0, questions: [], sourceLinks: [], history: [],
  }
  const report: WorkEvent = {
    workId: work.id, attemptId: work.attemptId, childSessionId: work.childSessionId,
    sequence: 1, eventId: "native-report", at: 2, type: "reported",
    report: "3 receipt candidates, 1 item to review, coverage incomplete",
  }
  const visible = reduceWork(work, report)
  expect(visible.state).toBe("verifying")
  expect(visible.title).toBe(report.report)
  expect(visible.report).toBe(report.report)
  expect(visible.result).toBeUndefined()
  const unproven = reduceWork(visible, {
    ...report, type: "completed", sequence: 2, eventId: "unproven-completion", at: 3,
    source: { type: "session.execution.succeeded", sessionId: "penny-child", eventId: "not-started" },
    result: { verified: true, kind: "answer", messageId: "msg_penny_note" },
  })
  expect(unproven.state).toBe("verifying")
  expect(unproven.result).toBeUndefined()
})

test("a pending native review form reaches Needs you and clearing it restores verification without completion", () => {
  const work: Work = {
    id: "penny-work", scope: "synthetic-business-scope", memberId: "penny", ownerSessionId: "penny-owner",
    childSessionId: "penny-child", attemptId: "penny-attempt", origin: { kind: "scheduled", key: "local-window" },
    state: "queued", attempt: 1, createdAt: 1, updatedAt: 1, lastSequence: 0, questions: [], sourceLinks: [], history: [],
  }
  const reported = reduceWork(work, { workId: work.id, attemptId: work.attemptId, childSessionId: work.childSessionId,
    type: "reported", sequence: 1, eventId: "report", at: 2, report: "One missing receipt needs review" })
  const waiting = reduceWork(reported, { workId: work.id, attemptId: work.attemptId, type: "question",
    sequence: 2, eventId: "question", at: 3, question: { id: "frm_penny_fixture", kind: "form", text: "Review this receipt" },
    source: { sessionId: "penny-child", type: "form.created", eventId: "form-created" } })
  expect(waiting.state).toBe("needs-user")
  expect(waiting.question?.id).toBe("frm_penny_fixture")
  expect(waiting.startedEventId).toBeUndefined()
  const cleared = reduceWork(waiting, { workId: work.id, attemptId: work.attemptId, type: "answered",
    sequence: 3, eventId: "cleared", at: 4, questionId: "frm_penny_fixture",
    source: { sessionId: "penny-child", type: "form.replied", eventId: "form-cleared" } })
  expect(cleared.state).toBe("verifying")
  expect(cleared.questions).toHaveLength(0)
  expect(cleared.result).toBeUndefined()
})
