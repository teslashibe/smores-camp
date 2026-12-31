import { expect, test } from "bun:test"
import { connectedAccounts, restoreAccount } from "../../packages/desktop/plugins/smore-reddit/adapter"
import { Refusal } from "../../packages/desktop/plugins/smore-reddit/core/contract"
import type { Contract } from "../../packages/desktop/plugins/smore-reddit/core/types"

const connected = { connection_id: "fixture", status: "connected", username: "example", can_send: true }

function fixture(results: unknown[]) {
  let active = true
  const waits: number[] = []
  const calls: string[] = []
  const api: Contract = {
    async tools() { return [] },
    async call<T>(name: string) {
      calls.push(name)
      const reply = results.shift()
      if (reply instanceof Error) throw reply
      return { connections: await reply } as T
    },
  }
  return {
    calls, waits,
    stop() { active = false },
    check: () => connectedAccounts(api, () => active, async seconds => { waits.push(seconds) }),
  }
}

test("Rufus recovers a momentarily offline connection without opening the account picker", async () => {
  const f = fixture([new Refusal("offline"), new Refusal("offline"), [connected]])
  expect(await f.check()).toBe(true)
  expect(f.waits).toEqual([1, 3])
  expect(f.calls).toEqual(Array(3).fill("smore_list_reddit_connections"))
})

test("Rufus distinguishes an empty account list from unavailable discovery and respects limits", async () => {
  for (const result of [[], [{ ...connected, can_send: false }], [{ ...connected, status: "disconnected" }]]) {
    const f = fixture([result])
    expect(await f.check()).toBe(false)
    expect(f.waits).toEqual([])
  }
  for (const code of ["account_forbidden", "rate_limited", "signed_out"] as const) {
    const f = fixture([new Refusal(code)])
    expect(await f.check()).toBeUndefined()
    expect(f.calls.length).toBe(1)
  }
  const f = fixture(Array(4).fill(new Refusal("offline")))
  expect(await f.check()).toBeUndefined()
  expect(f.calls.length).toBe(3)
})

test("Rufus ignores successful and failed reads from an earlier workspace", async () => {
  for (const result of [[connected], new Refusal("offline")]) {
    const f = fixture([result])
    const pending = f.check()
    f.stop()
    expect(await pending).toBeUndefined()
    expect(f.waits).toEqual([])
    expect(f.calls.length).toBe(1)
  }
})

test("Rufus reuses the saved Reddit account and selects the only connected one when none is saved", async () => {
  let calls = 0
  const api: Contract = {
    async tools() { return [] },
    async call<T>() { calls++; return { connections: [connected] } as T },
  }
  expect(await restoreAccount(api, { connectionId: "saved", sender: "saved_user" }, () => true)).toEqual({
    connectionId: "saved", sender: "saved_user",
  })
  expect(calls).toBe(0)
  expect(await restoreAccount(api, undefined, () => true)).toEqual({ connectionId: "fixture", sender: "example", karma: null, ageDays: null })
  expect(calls).toBe(1)
  let active = true
  const multiple: Contract = {
    async tools() { return [] },
    async call<T>() { return { connections: [connected, { ...connected, connection_id: "other", username: "second" }] } as T },
  }
  expect(await restoreAccount(multiple, undefined, () => active)).toBeUndefined()
  active = false
  expect(await restoreAccount(api, { connectionId: "saved", sender: "saved_user" }, () => active)).toBeUndefined()
})
