/* D1 harness -> inert local Worker. Database tests need no application routes. */
export default { fetch: () => new Response(null, { status: 404 }) };
