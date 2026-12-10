# How to use Durable Objects?

First step is define the class ts

```ts
export class StudyAgent extends Agent<Env> {
  // Our agent logic
}
```

Have bindings for it in `wrangler.jsonc`

```json
"durable_objects": {
  "bindings": [
    {
      "name": "STUDY_AGENT",
      "class_name": "StudyAgent"
    }
  ]
}
```

The name in "bindings" above is what you use the env with.
STUDY_AGENT above becomes `env.STUDY_AGENT`

For access, use `const agent = env.STUDY_AGENT.getByName("study");`

```mermaid
flowchart TD
    A[wrangler.jsonc declares bindings] --> B[Cloudflare runtime supplies env]
    B --> C["handleDiscord(request, env, ctx)"]
    C --> D["getStudyAgent(env)"]
    D --> E["env.STUDY_AGENT.getByName('study')"]
```

- why the `getByName`? It's the identity, each different name has it's own durable storage
  - idea being say you want to use the same class but have different agents for different chats/people
- why the whole env thing?
  - cloudflare workers invoke functions lambda like, they need to pass it to the invocation so my code can use, that is the whole idea here
  - cloudflare's choice is that you define it in bindings and can expect the object created and attached to the relevant db
    - thy can make it arg based but can be too many args
    - can just have a function like `getBinding(name)` but well this is the same too
