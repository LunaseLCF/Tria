# LLM configuration and visibility

The deployment stores one shared LLM configuration under the owner account. All AI calls resolve to that record, so a single provider/key can serve the workspace. **Visibility** and **management** are two different things.

## Visibility matrix

| Model added by | Visible to | Can edit / test / remove |
| --- | --- | --- |
| Owner | Every member | Owner only |
| Any other member | That member + owner | That member only |

Owner-added models are deliberately shared: a new member can use the configured model without waiting for the owner to re-add it. Member-added models stay private because they usually contain that member's own key.

API keys are never returned to a user who cannot manage the model. Such a model is returned with `apiKey: ''`, `keyMasked: true` and `canManage: false`.

## Call-time filtering

`callLLM()` filters candidates with `canSeeLLMModel(model, currentUserId())` before any request. In `auto` mode it walks only the models visible to the caller. A hidden model is therefore never used to answer another member's request, and a private model can never become the workspace-wide active model.

If filtering leaves no enabled model, the call fails with `No enabled LLM model configured` rather than falling back to someone else's key.

## Save-time protection

`GET /api/llm-config` only returns models the caller may see. The SPA submits that same visible list on save. The server merges it back into the full config, so saving your own model cannot delete a model hidden from you. Attempts to edit or delete another user's model are rejected with 403.

## Operational notes

- Model status (last success/failure and error) is stored per model and shown in the UI.
- `POST /api/llm-test` uses the same visibility rules.
- Adding a model does not grant management rights to anyone else, even the owner: the owner can see a private model but cannot spend from it in another user's context.
