import { expect, test } from "bun:test"
import { readConnectedIntegrationsAsync, readProviderAccessAsync } from "../packages/desktop/plugins/smore-openwork/providers.js"

const server = (data: unknown) => ({
  IsLive: () => true,
  RequestAsync: async () => ({ status: 200, json: data }),
})

test("a missing provider or a custom provider with no exposed credentials is not known to be disconnected", async () => {
  const unknown = { connected: [], disconnected: [] }
  expect(await readProviderAccessAsync(server({ data: [] }), [])).toEqual(unknown)
  expect(await readProviderAccessAsync(server([{ id: "campfake" }]), [])).toEqual(unknown)
})

test("an incomplete server response cannot trigger model repair", async () => {
  expect(await readConnectedIntegrationsAsync(server(null))).toBeNull()
  expect(await readProviderAccessAsync(server({}), [])).toBeNull()
})

test("respect configured keys, headers, local endpoints and linked integrations", async () => {
  const rows = [
    { id: "openrouter", settings: { apiKey: "test-fixture" } },
    { id: "custom-header", headers: { "X-Example": "test-fixture" } },
    { id: "local", settings: { baseURL: "http://127.0.0.1:9911" } },
    { id: "alias", integrationID: "linked" },
    { id: "unlinked", integrationID: "missing" },
    { id: "opencode", settings: { apiKey: "public" } },
  ]
  expect(await readProviderAccessAsync(server({ data: rows }), ["linked"])).toEqual({
    connected: ["linked", "openrouter", "custom-header", "local", "alias"],
    disconnected: ["unlinked", "opencode"],
  })
})
