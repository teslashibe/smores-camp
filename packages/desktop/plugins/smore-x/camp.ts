import plugin from "@opencode/plugin"
import { createAPI } from "./api"
import { setup } from "./init"

export default plugin.defineWindow(ctx => {
  if (!ctx.GetService("App").Arg("openwork-screen")) setup(ctx, createAPI(ctx, true))
})
