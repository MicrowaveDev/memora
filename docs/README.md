# Developer docs

The top-level [README](../README.md) explains what Memora is and how to run it — read that
first if you haven't. This folder is for the next step: actually working in the codebase.
Each doc answers a specific "how does this work" or "why is it built this way" question
you'll hit while reading or extending the code.

| Doc | Read this when you want to know... |
| --- | --- |
| [architecture.md](architecture.md) | How the proxy composes the memory engine, how a module is built, and why there's no shared DI container |
| [Rust architecture review (Russian)](rust-architecture-review.md) | Whether to port Memora to Rust and how to evaluate offline search in Micro Trainer |
| [data-model.md](data-model.md) | What every field on `Memory`, `MemoryRelationship`, and `ChatSession` means, and why the schema is shaped the way it is |
| [request-lifecycle.md](request-lifecycle.md) | What actually happens, file by file, when a chat completion comes in |
| [conventions.md](conventions.md) | The pattern the modules follow, how errors are modeled, and how to extend the engine |
| [testing.md](testing.md) | How tests are structured, what runs without a database, and how the fake LLM/embedding providers work |
| [interview-service.md](interview-service.md) | Dedicated prepared-material import/search mode, API contract, setup and unverified real-embedding gate |
| [materials-library.md](materials-library.md) | Dedicated materials service, its CLI and read-only site |
| [glossary.md](glossary.md) | A quick-reference table for terms that look similar but aren't (`importance` vs `confidence` vs `strength`, `archived` vs `superseded`, etc.) |

## The one-sentence mental model

Normal Memora mode has one application HTTP surface — the OpenAI-compatible proxy (`src/modules/proxy/`)
— and the other modules under `src/modules/` are the memory engine it composes **in
process**, never over HTTP. The proxy recalls, injects, forwards, and saves; underneath it,
each engine module is a small stack of the same few building blocks: a **service** (business
logic), a **repository** (the only thing that talks to Prisma/SQL), and — where it calls
something external — a **provider** (a swappable, narrow interface to an LLM or an embedding
model). If you understand one engine module (`conflicts/` is a good, self-contained example
— see [architecture.md](architecture.md#a-worked-example-conflicts)), you understand the
shape of all of them.

The local fork also supports an explicitly selected `INTERVIEW_MODE=true`: one search endpoint
for imported prepared material replaces the proxy, reusing the existing search/embedding/repository
code. See [interview-service.md](interview-service.md). It never learns from live calls.

## If you're about to add something

Read [conventions.md](conventions.md) first — specifically "Extending the engine." The short
version: don't build a shared abstraction until you've written the feature the boring way
once, following the same service → repository shape every engine module uses, and wire it
into the proxy's dependency graph (`proxy.routes.ts`) rather than exposing a new endpoint.
Nothing in this codebase shares a connection pool, a DI container, or a base class across
modules — each is a self-contained, copy-and-adapt unit, which is what keeps any one of them
safe to read in isolation.
