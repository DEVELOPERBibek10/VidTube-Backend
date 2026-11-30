## Guardrails

- New dependency? Flag name + reason first, don't add silently.
- Deviating from an existing pattern above (new response shape, skipping asyncHandler/validation/verifyJWT)? Flag it, don't just do it.
- No destructive ops (drop collection, force-push, delete files outside task scope) without explicit confirmation.
- Never hardcode secrets/tokens/credentials — use existing env config only.
- Minimal diffs: touch only what the task requires, no drive-by refactors.

## Commands

- `npm run dev` — watch mode (tsx watch src/index.ts)
- `npm run dev:worker` — watch mode for the background worker (tsx watch src/worker.ts)
- `npm run clean` — remove compiled `dist/`
- `npm run build` — clean dist/, compile TS
- `npm start` — run compiled dist/index.js
- `npm run start:worker` — run the compiled background worker
- `npm run lint` — check the linting of the codebase
- `npm run lint:fix` — auto-fix (partial, doesn't cover semantic rules)
- `npm run format` — apply Prettier formatting
- No test scripts configured yet (`npm test` is undefined).

## High-level architecture

- Entry points: `src/index.ts` starts the API after MongoDB and both Redis clients connect; `src/worker.ts` starts the background worker after MongoDB and the queue Redis client connect. Both release their resources on SIGINT/SIGTERM.
- `src/app.ts`: CORS (`CORS_ORIGIN`, credentials), 20 KB JSON/urlencoded limits, `public/` static files, cookies, versioned routers, then global error middleware last.
- Cookies: access and refresh tokens are `httpOnly`, `secure`, and `sameSite: "none"` (`src/constants/cookieOption.ts`).
- Flow: routes (`src/routes/*`, chains verifyJWT/validation/upload) → controllers (`src/controllers/*`, req/res only) → services (`src/services/*`, business logic) → models (`src/models/*`, Mongo schemas/indexes). Playlist and subscription services exist but have no routes or controllers yet.
- MongoDB/Mongoose = source of truth; multi-step writes go through `executeTransaction` (`src/utils/executeTransaction.ts`). Redis caches video details (`video:<videoId:userId>`, 6-hour TTL) and semantic-search video IDs (`search:<searchHash>`, 10-minute TTL).
- Media: Cloudinary = storage; Multer stages uploads in `public/temp` before upload.
- Routes: `/api/v1/user`, `/api/v1/video`, `/api/v1/like`, `/api/v1/comment`, `/api/v1/watch-history`, and `/api/v1/health`.
- BullMQ (queue Redis client) — 2 queues in `src/queues/*.queue.ts`: video cleanup and user interaction cleanup. Only the video cleanup queue has a worker (`src/workers/cleanUp.worker.ts`); the interaction cleanup queue has no worker or producers yet.
- Video deletion runs asynchronously through BullMQ: the API soft-deletes and enqueues, the worker marks the deletion, clears Cloudinary assets, batch-removes dependent likes/comments/watch history, pulls the video from playlists, then deletes it, marking failures after the last attempt. Startup recovery and a daily scheduler re-queue leftovers (`src/services/recoverVideoDeletions.service.ts`, `src/schedulers/videoDeletion.scheduler.ts`).
- Search: Atlas `$search` for user/title autocomplete and user search; `$vectorSearch` on `title_embedding` for semantic video search, using external query embeddings.

## Conventions

- Higher preferece for conventional function syntax over arrow functions (e.g., `function foo() {}` vs `const foo = () => {}`) for better stack traces.
- File structure: `src/{configs,constants,db,routes,controllers,services,models,middlewares,utils,types,validators,queues,schedulers,workers}`.
- ESM: local imports use `.js` specifiers (NodeNext).
- Async middleware/controllers wrapped in `asyncHandler` (`src/utils/asyncHandler.ts`) — no try/catch inside, and none needed in awaited calls beneath it either (except cleanup, error-enrichment, or an intentional fallback); un-awaited calls and cron/queue code aren't covered and need explicit handling.
- Responses: success → `ApiResponse`; failure → throw `ApiError`. Global error middleware (`src/middlewares/error.middleware.ts`) + transformers (`src/utils/errorTransformers.ts`) normalize Zod/Multer/MongoDB/parse errors.
- Pagination: cursor-based lists use `paginationHelper` (`src/utils/paginationHelper.ts`), returning `res`, `nextCursor`, and `hasNextPage`.
- Types: `src/types/Error/*` (ApiError, GlobalError), `Model/*`, `Services/*` (return/param types), `request.ts` (AuthTypedRequest, TypedRequestBody/Query/Params).
- Zod schemas: `{ body?, params?, query?, file? }`; `validation(schema)`
  (`src/middlewares/validation.middleware.ts`) supplies empty objects for missing body, params, and query sections and assigns parsed sections back to the request.
- Auth: `verifyJWT` on protected routes; JWT from `accessToken` cookie or `Authorization: Bearer`; user on `req.user` (typed `AuthTypedRequest`).
- Workers batch-remove dependent docs before destructive deletes.
