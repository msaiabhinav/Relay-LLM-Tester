# Architecture and API

## Request lifecycle

1. The browser loads the model catalog from `GET /api/models`.
2. The user selects between one and ten models and submits a prompt.
3. The browser sends the same conversation snapshot and selected model identifiers to `POST /api/chat`.
4. The server validates the selection and reads the chosen key from its environment.
5. Each model request checks endpoint availability and independently streams text from OpenRouter.
6. Server-sent events identify the model associated with each update, allowing the browser to render separate responses and diagnostics.
7. The client calculates estimated cost from reported token counts and catalog prices.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/models` | Retrieve the live catalog, filtered using model-name and description heuristics. |
| POST | `/api/chat` | Stream inference, status, and diagnostic events for the selected models. |

Example request body:

```json
{
  "models": ["provider/model-id"],
  "messages": [
    { "role": "user", "content": "Explain event streaming." }
  ],
  "keySlot": 1
}
```

Use a valid model ID from the catalog. The server responds with `text/event-stream` on successful setup; validation errors return JSON.

| Event | Purpose |
| --- | --- |
| delta | Incremental response content |
| complete | Resolved model and reported token usage, when available |
| diagnostic | Stage, elapsed time, and diagnostic details |
| retry | Scheduled transient-failure retry |
| error | Final failure or cancellation message |

## Design trade-offs

- A fixed ten-second retry delay simplifies transient-failure handling. Retries currently have no attempt limit.
- Catalog prices are estimates, not invoice reconciliation.
- The page-memory indicator estimates serialized client state size, not browser process memory.
- Model selection is heuristic and does not establish open-source license eligibility.
- Conversation state and diagnostics are held in browser memory; no database is implemented.
- There is no automated answer-quality scoring, authentication, or multi-user isolation.
