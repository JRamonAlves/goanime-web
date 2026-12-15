const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8282),
  publicDir: env.PUBLIC_DIR ?? "/app/public",
  bridge: env.GOANIME_BRIDGE ?? "/usr/local/bin/goanime-bridge",
};

export type Config = typeof config;
