interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  GUARD: DurableObjectNamespace<import("./guard").Guard>;
}
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    ASSETS: Fetcher;
    GUARD: DurableObjectNamespace<import("./guard").Guard>;
  }
}
