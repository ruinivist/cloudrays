/*
 * Local tab -> loopback Worker -> shared review handler
 * Wrangler supplies D1 access. Never deploy this entry point.
 */
import { serve, type StudyEnv } from "./study-http.ts";

export default {
  /** Trust only the local launcher address. */
  fetch(request: Request, env: StudyEnv) {
    return serve(request, env, "http://127.0.0.1:8787");
  },
};
