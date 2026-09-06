# Developer docs

The top-level [README](../README.md) explains what Memora is and why it exists — read
that first if you haven't. This folder is for the next step: actually working in the
codebase. Each doc below answers a specific "how does this work" or "why is it built this
way" question you'll run into while reading or extending the code.

| Doc | Read this when you want to know... |
| --- | --- |
| [architecture.md](architecture.md) | How the layers fit together, how a module is composed, and why there's no shared DI container |
| [data-model.md](data-model.md) | What every field on `Memory` and `MemoryRelationship` means, and why the schema is shaped the way it is |
| [request-lifecycle.md](request-lifecycle.md) | What actually happens, file by file, when a specific endpoint is called |
| [conventions.md](conventions.md) | The pattern every module follows, how errors are modeled, and how to add a new module or endpoint |
| [testing.md](testing.md) | How tests are structured, why they hit a real database, and how the fake LLM/embedding providers work |
| [glossary.md](glossary.md) | A quick-reference table for terms that look similar but aren't (`importance` vs `confidence` vs `strength`, `status` vs `origin`, etc.) |

## The one-sentence mental model

Everything in this codebase is one of five things: a **route** (parses HTTP), a
**controller** (adapts HTTP to a service call), a **service** (business logic), a
**repository** (the only thing that talks to Prisma/SQL), or a **provider** (a
swappable, narrow interface to something external — an LLM or an embedding model). Nine
modules under `src/modules/` each build their own small stack of these five things from
the same two shared repository classes and two shared provider interfaces. If you
understand one module (`conflicts/` is a good, self-contained example — see
[architecture.md](architecture.md#a-worked-example-conflicts)), you understand the shape
of all of them.

## If you're about to add something

Read [conventions.md](conventions.md) first — specifically "Adding a new module." The
short version: don't build a shared abstraction for your new feature until you've written
it the boring way once, following the same repository → service → controller → routes
shape every other module uses. Nothing in this codebase shares a database connection pool,
a DI container, or a base class across modules — each module is a self-contained,
copy-and-adapt unit, which is what keeps any one of them safe to read in isolation.
