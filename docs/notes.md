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

# Connecting discord

- need the DISCORD_PUBLIC_KEY and DISCORD_OWNER_ID set on worker for this project.

```bash
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put DISCORD_OWNER_ID
```

- have the interactions endpoint on the discord app to be `https://cloudrays.ruinivist.workers.dev/interactions`, this tells discord where to send the commands to.

- then the [register discord](../scripts/register-discord.mjs) script uses the bot token and application id to register the commands to the application using discord api.
- DISCORD_PUBLIC_KEY is to check that it was indeed discord that signed the message being sent on my interactions endpoint ( for any one can send it ) and the DISCORD_OWNER_ID is to check who discord says issues the command.
- Can anyone install it and exchaut my workers quota by using the bot? Yes, and to fix I disabled the public bot setting on this ( enabled by default ).

- a little bit of a problem is that to add to server, unless you want to handcraft the link, you have to make it public, add it to server and then take it back private again ( atleast that is my understanding )

# Some limitations

I wanted this flow => I do @ mention of the bot and then it comes up online and after some idle timeout it goes back to sleep. The mention would be an alternative of the /chat. This flow seems more natural but apparently I would need the gateway to be enabled always for this so this is deferred.

## DM only flow

- changing it all to be entirely dm only and remove any server handling, we still need slash commands as I cannot have a worker instance always up. slash commands send via an http request which ups a workers from sleep.
