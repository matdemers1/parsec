import { serve } from "@hono/node-server";
import { config } from "./config.ts";
import { migrate } from "./db/index.ts";
import { createOidcClient, type OidcClient } from "./auth/oidc.ts";
import { bootstrap } from "./boot.ts";
import { SEED_DIR } from "./routes/api.ts";
import { createApp } from "./server.ts";

await migrate();
await bootstrap(SEED_DIR);
let oidc: OidcClient | null = null;
const app = createApp(() => oidc);
serve({ fetch: app.fetch, port: config.port }, (i) => console.log(`[http] listening on :${i.port}`));
// D3 Auth stays dormant until configured; discovery never blocks the password path.
void createOidcClient({ ...config.d3auth, baseUrl: config.baseUrl }).then((c) => {
  oidc = c;
  if (c) console.log(`[auth] Sign in with D3 Auth: ${c.issuer}`);
});
process.on("unhandledRejection", (e) => console.error("[unhandled]", e));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(0));
