import { serve } from "@hono/node-server";
import { config } from "./config.ts";
import { createApp } from "./app.ts";

serve({ fetch: createApp(config).fetch, port: config.port }, (info) => {
  console.log(`goanime-web ouvindo na porta ${info.port}`);
});
