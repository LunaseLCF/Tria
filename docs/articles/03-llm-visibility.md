# Who should see an API key in Tria?

Our app has one shared LLM configuration. It lives under the workspace owner so that every AI feature resolves to the same provider settings. That is simple to operate — but it creates a subtle privacy question the moment a second user signs in.

The rule we settled on:

> A model added by the owner is visible to everyone. A model added by any other member is visible only to that member and the owner.

And a separate rule that is just as important:

> Seeing a model does not grant the right to edit, test or spend from it. Only its creator can manage it.

## Why owner models are shared

The owner configures the workspace's baseline provider. New members should be able to use it immediately, without waiting for someone to re-enter credentials for them. Sharing the *existence* of the model is enough; the key itself is never returned to a non-manager.

## Why member models are private

A member who adds their own provider is usually adding their own key. Showing that model to unrelated users would expose a credential they did not agree to share — and in `auto` mode, an exposed model can actually be called. Visibility and spend are linked in practice, so we made visibility narrow by default.

The owner can see that such a model exists, which is useful for support, but cannot manage or spend from it in another user's context.

## Three places the rule has to hold

A privacy rule written only in the UI is not a privacy rule. We enforced it at three points.

**1. Response filtering.** `GET /api/llm-config` maps every model through `canSeeLLMModel(model, viewerId)`. Hidden models are absent from the list; models you can see but not manage come back with `apiKey: ''`, `keyMasked: true` and `canManage: false`.

**2. Save-time merge.** The SPA submits the list it can see. A naive server would replace the whole stored list with that payload, silently deleting models hidden from the caller. The server now merges the submitted list back into the full config, preserves hidden models, and rejects edits or deletions of another user's model with 403.

**3. Call-time candidates.** `callLLM()` filters `configFile.models` through `canSeeLLMModel(..., currentUserId())` before building its candidate list. In `auto` mode it walks only visible models. If none remain, it throws `No enabled LLM model configured` — it does not fall back to someone else's key.

We also prevented a private model from becoming the workspace-wide active model. Otherwise a member could set their personal key as the default and other users would either fail or, worse, spend from it without seeing it.

## The mental model

| Question | Answer |
| --- | --- |
| Can I see it? | Shared model: yes. Private model: creator and owner only. |
| Can I see its key? | Only if I created it. |
| Can I edit/test/delete it? | Only if I created it. |
| Can my AI request use it? | Only if it is visible to me. |

Visibility is not ownership, and ownership is not global configuration. Keeping those three concepts separate is what makes a shared workspace usable without making it careless.

See [the feature doc](../features/llm-config.md) for the endpoint-level details.
