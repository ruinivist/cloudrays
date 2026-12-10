/*
 * One stable agent address
 *
 *   authorized request A --+
 *                          +--> STUDY_AGENT.getByName("study")
 *   authorized request B --+                 |
 *                                             v
 *                                   same Durable Object ID
 *                                             |
 *                                             v
 *                                       same SQLite state
 *
 * This helper chooses an address, not a user. The Discord handler checks
 * ownership before calling it. A user ID, prompt, or request ID must not
 * affect this lookup. The binding determines the Durable Object namespace;
 * the fixed name determines the instance within it.
 *
 * Review the binding name alongside wrangler.jsonc and the SQLite test in
 * scaffold.test.mjs. Changing the string would point future requests at a
 * different object, leaving the previous object's state at its old address.
 */

/** Look up the same durable object for every owner request. */
export function getStudyAgent(env: Pick<Env, "STUDY_AGENT">) {
  return env.STUDY_AGENT.getByName("study");
}
