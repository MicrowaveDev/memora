import Image from 'next/image';
import EvaluationChart, { METRICS } from './components/EvaluationChart';

// ---------------------------------------------------------------------
// Demo video: fill this in once you have a recording, then redeploy.
//
//   YouTube -> { type: "youtube", id: "dQw4w9WgXcQ" }
//   Loom    -> { type: "loom",    id: "abc123..."   }
//   Vimeo   -> { type: "vimeo",   id: "76979871"    }
//   A hosted file -> { type: "file", url: "https://.../demo.mp4" }
// Leave type as null to keep the "recording pending" placeholder.
// ---------------------------------------------------------------------
type DemoVideo =
  | { type: null }
  | { type: 'youtube' | 'loom' | 'vimeo'; id: string }
  | { type: 'file'; url: string };

const DEMO_VIDEO: DemoVideo = { type: null };

const CAPABILITIES = [
  {
    path: 'src/modules/memory-formation',
    name: 'Remember',
    body: "Extracts durable facts from a conversation with an LLM, deduplicates against what's already known, and embeds them for retrieval. A question is never mistaken for a stated preference.",
  },
  {
    path: 'src/modules/memories',
    name: 'Recall',
    body: 'Hybrid semantic + keyword search, ranked by relevance, importance, confidence, and recency — every score fully explainable, no black-box reranker.',
  },
  {
    path: 'memories/lifecycle',
    name: 'Evolve',
    body: "Retrieval reinforces a memory's strength; disuse lets it decay; a maintenance pass archives what's gone stale. Nothing is deleted, only archived.",
  },
  {
    path: 'src/modules/conflicts',
    name: 'Resolve',
    body: 'An LLM classifies how a new memory relates to an existing one — supersedes, refines, or coexists — gated by a confidence threshold and a direction check before anything is written.',
  },
  {
    path: 'src/modules/consolidation',
    name: 'Consolidate',
    body: 'Merges several related memories into one clearer memory, with full provenance recorded back to the originals.',
  },
  {
    path: 'src/modules/memories',
    name: 'Forget',
    body: "Archives what's no longer useful. Reversible and inspectable — never a silent, permanent delete.",
  },
];

const DEMO_STEPS = [
  {
    n: '01',
    title: 'State a preference.',
    body: '"I prefer MongoDB for backend projects." The agent answers, and the exchange becomes a memory in the background.',
  },
  {
    n: '02',
    title: 'Ask about it later.',
    body: '"What database do I use?" — in a new request, with only a session id, the answer reflects the MongoDB memory Memora recalled.',
  },
  {
    n: '03',
    title: 'Change the preference.',
    body: '"I\'ve switched to PostgreSQL." Conflict resolution runs automatically — no button, no retraining.',
  },
  {
    n: '04',
    title: 'Ask again.',
    body: 'The answer now reflects PostgreSQL. The MongoDB memory is marked superseded, not deleted — still inspectable, still reversible.',
  },
];

const DECISIONS = [
  {
    decision: 'An OpenAI-compatible proxy',
    instead: 'A custom memory API + client SDK',
    why: 'Point your existing OpenAI client at Memora and pass a session id — nothing new to install or learn. The provider response is relayed byte-for-byte, so streaming and tool calling stay exactly as they were.',
  },
  {
    decision: 'Recall blocks; everything else is fire-and-forget',
    instead: 'Extracting and saving on the request path',
    why: 'Only the recall + injection is synchronous. Extraction, embedding, and conflict resolution run after the response streams back, so the memory layer adds latency in one place, not four.',
  },
  {
    decision: 'PostgreSQL + a relationship table',
    instead: 'Neo4j / a graph database',
    why: 'The relationships are small and bounded, and already live next to the data they connect — a second database is a second thing to run and keep in sync for links that never need unbounded traversal.',
  },
  {
    decision: 'pgvector',
    instead: 'A separate vector database',
    why: 'One connection pool, one backup story. Joining vector search against relational filters is a single SQL query instead of a cross-system merge.',
  },
  {
    decision: 'Conflict resolution runs inline on save',
    instead: 'A background reconciliation worker',
    why: 'No queue, no retry policy to design — a new memory is classified against what it contradicts as it is formed, which keeps the behavior fully covered by deterministic tests.',
  },
];

const STACK = [
  'Fastify',
  'TypeScript',
  'PostgreSQL',
  'pgvector',
  'Prisma 7',
  'Zod',
  'Vitest',
  'Docker Compose',
];

function VideoEmbed() {
  if (DEMO_VIDEO.type === 'youtube') {
    return (
      <iframe
        src={`https://www.youtube.com/embed/${DEMO_VIDEO.id}`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        className="absolute inset-0 w-full h-full border-0"
      />
    );
  }
  if (DEMO_VIDEO.type === 'loom') {
    return (
      <iframe
        src={`https://www.loom.com/embed/${DEMO_VIDEO.id}`}
        allowFullScreen
        className="absolute inset-0 w-full h-full border-0"
      />
    );
  }
  if (DEMO_VIDEO.type === 'vimeo') {
    return (
      <iframe
        src={`https://player.vimeo.com/video/${DEMO_VIDEO.id}`}
        allow="autoplay; fullscreen; picture-in-picture"
        allowFullScreen
        className="absolute inset-0 w-full h-full border-0"
      />
    );
  }
  if (DEMO_VIDEO.type === 'file') {
    return (
      <video src={DEMO_VIDEO.url} controls className="absolute inset-0 w-full h-full border-0" />
    );
  }
  return (
    <div className="video-stripes absolute inset-0 flex flex-col items-center justify-center gap-3 text-center p-6">
      <span className="font-mono text-[11px] tracking-widest uppercase text-neutral-400 border border-dashed border-neutral-300 px-3 py-1">
        recording pending
      </span>
      <p className="text-sm text-neutral-500 max-w-[32ch]">
        The 5-minute walkthrough goes here — narrated, showing the steps at left happening live
        against the real API.
      </p>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <header className="sticky top-0 z-20 bg-white/90 backdrop-blur border-b border-neutral-200">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-6">
          <a href="#top" className="flex items-center gap-2 font-mono font-semibold text-sm">
            <Image
              src="/memora.png"
              alt=""
              width={24}
              height={24}
              className="h-6 w-6 object-contain"
            />
            MEMORA
          </a>
          <nav className="flex flex-wrap items-center gap-6 text-sm">
            <a href="#capabilities" className="text-neutral-600 hover:text-neutral-900 font-medium">
              Capabilities
            </a>
            <a href="#demo" className="text-neutral-600 hover:text-neutral-900 font-medium">
              Demo
            </a>
            <a href="#evaluation" className="text-neutral-600 hover:text-neutral-900 font-medium">
              Evaluation
            </a>
            <a href="#architecture" className="text-neutral-600 hover:text-neutral-900 font-medium">
              Architecture
            </a>
            <a href="#decisions" className="text-neutral-600 hover:text-neutral-900 font-medium">
              Decisions
            </a>
            <a
              href="https://github.com/Nikeshchaudhary52494/memora"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-300 font-medium text-neutral-900 hover:border-neutral-500"
            >
              GitHub <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20 grid md:grid-cols-2 gap-14 items-center">
            <div>
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-brand-700">
                An OpenAI-compatible long-term memory proxy
              </p>
              <h1 className="font-display font-semibold text-4xl sm:text-5xl leading-tight mt-4 mb-5">
                Most agents forget the moment they answer.{' '}
                <span className="italic text-brand-700">This one remembers</span> — behind an
                endpoint your OpenAI client already speaks.
              </h1>
              <p className="text-neutral-600 text-lg max-w-md">
                Point your OpenAI client at Memora and pass a session id. It recalls what&rsquo;s
                relevant into each request, resolves memories when your answer changes, and saves
                new ones in the background — the model&rsquo;s response comes back untouched.
              </p>
              <div className="flex flex-wrap gap-3 mt-8">
                <a
                  href="#demo"
                  className="inline-flex items-center px-6 py-3 bg-neutral-900 text-white text-sm font-semibold hover:bg-neutral-800"
                >
                  Watch the demo
                </a>
                <a
                  href="#evaluation"
                  className="inline-flex items-center px-6 py-3 border border-neutral-300 text-sm font-semibold hover:border-neutral-500"
                >
                  See the evaluation
                </a>
              </div>
            </div>

            <div>
              <div className="flex flex-col gap-1">
                <div className="border border-neutral-200 bg-neutral-50 p-4 opacity-60">
                  <div className="flex justify-between items-baseline mb-2.5">
                    <span className="font-mono text-xs text-neutral-400">mem_8f21c…</span>
                    <span className="font-mono text-[10px] font-semibold tracking-wide uppercase border border-neutral-300 text-neutral-500 px-2 py-0.5 line-through">
                      superseded
                    </span>
                  </div>
                  <p className="mb-3">&ldquo;I prefer MongoDB for backend projects.&rdquo;</p>
                  <div className="flex flex-wrap gap-4 font-mono text-xs text-neutral-500">
                    <span>
                      type: <b className="text-neutral-700 font-semibold">semantic</b>
                    </span>
                    <span>
                      importance: <b className="text-neutral-700 font-semibold">0.80</b>
                    </span>
                    <span>
                      confidence: <b className="text-neutral-700 font-semibold">0.90</b>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pl-5 py-1.5 font-mono text-xs text-brand-700">
                  <span aria-hidden="true">↓</span> supersedes · confidence 0.92 · &ldquo;switched
                  databases&rdquo;
                </div>

                <div className="border border-neutral-200 bg-white p-4">
                  <div className="flex justify-between items-baseline mb-2.5">
                    <span className="font-mono text-xs text-neutral-400">mem_a93c0…</span>
                    <span className="font-mono text-[10px] font-semibold tracking-wide uppercase bg-brand-600 text-white px-2 py-0.5">
                      active
                    </span>
                  </div>
                  <p className="mb-3">
                    &ldquo;I&rsquo;ve switched to PostgreSQL and now prefer PostgreSQL.&rdquo;
                  </p>
                  <div className="flex flex-wrap gap-4 font-mono text-xs text-neutral-500">
                    <span>
                      type: <b className="text-neutral-700 font-semibold">semantic</b>
                    </span>
                    <span>
                      importance: <b className="text-neutral-700 font-semibold">0.85</b>
                    </span>
                    <span>
                      confidence: <b className="text-neutral-700 font-semibold">0.90</b>
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-xs text-neutral-400 mt-3">
                A real relationship Memora records automatically — not a mockup.
              </p>
            </div>
          </div>
        </section>

        {/* Problem / Solution */}
        <section className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20 grid md:grid-cols-2 gap-12">
            <div>
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                The problem
              </p>
              <h3 className="font-display font-semibold text-2xl mt-3 mb-3">
                Replaying history doesn&rsquo;t scale
              </h3>
              <p className="text-neutral-600">
                A stateless LLM call forgets everything the moment its response streams back. The
                usual workaround — resending the whole conversation into every request — is
                expensive, hits context limits, and can&rsquo;t tell a fact you stated once from a
                question you merely asked.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-brand-700">
                The solution
              </p>
              <h3 className="font-display font-semibold text-2xl mt-3 mb-3">
                A memory, not a transcript
              </h3>
              <p className="text-neutral-600">
                Something that decides what&rsquo;s worth keeping, retrieves only what&rsquo;s
                relevant right now, and evolves as new information arrives — sitting behind an
                endpoint your existing OpenAI client already speaks. That&rsquo;s what the six
                capabilities below add up to.
              </p>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className="border-b border-neutral-200 bg-brand-50/50">
          <div className="max-w-6xl mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                What it does
              </p>
              <h2 className="font-display font-semibold text-3xl mt-3">
                Six capabilities, one memory store
              </h2>
              <p className="text-neutral-600 mt-3">
                Every module owns exactly one of these — none of them re-implement another&rsquo;s
                job.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-neutral-200 border border-neutral-200">
              {CAPABILITIES.map((c) => (
                <div key={c.name} className="bg-white p-6 flex flex-col gap-2.5">
                  <span className="font-mono text-xs text-neutral-400">{c.path}</span>
                  <h4 className="font-semibold text-lg">{c.name}</h4>
                  <p className="text-sm text-neutral-600">{c.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Demo */}
        <section id="demo" className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                See it work
              </p>
              <h2 className="font-display font-semibold text-3xl mt-3">
                The whole loop, in under five minutes
              </h2>
              <p className="text-neutral-600 mt-3">
                One preference stated, one conflicting preference stated later, and Memora resolving
                which one is current — without being told which.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-10 items-start">
              <div className="flex flex-col gap-5">
                {DEMO_STEPS.map((s) => (
                  <div key={s.n} className="grid grid-cols-[26px_1fr] gap-3">
                    <span className="font-mono text-sm font-semibold text-brand-700">{s.n}</span>
                    <p className="text-sm text-neutral-600">
                      <b className="text-neutral-900 font-semibold">{s.title}</b> {s.body}
                    </p>
                  </div>
                ))}
              </div>

              <div className="aspect-video border border-neutral-200 relative overflow-hidden">
                <VideoEmbed />
              </div>
            </div>
          </div>
        </section>

        {/* Evaluation */}
        <section id="evaluation" className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                Measured, not asserted
              </p>
              <h2 className="font-display font-semibold text-3xl mt-3">
                Retrieval quality, from a real benchmark run
              </h2>
              <p className="text-neutral-600 mt-3">
                25 memories, 26 queries — semantic, paraphrased, keyword, a genuine supersession
                pair, and an archived memory. Scored with standard IR metrics
                against the real ranking code. No live LLM calls; reproducible with{' '}
                <span className="font-mono">pnpm evaluate</span> and no API key.
              </p>
            </div>

            <div className="grid sm:grid-cols-3 gap-6 mb-12">
              <div className="border-l-2 border-brand-600 pl-4">
                <div className="font-sans font-bold text-4xl">96%</div>
                <div className="text-sm text-neutral-600 mt-1">
                  Recall@5 — hybrid retrieval finds the right memory in the top 5
                </div>
                <div className="font-mono text-xs text-neutral-400 mt-2">
                  vs. 25% for keyword search alone
                </div>
              </div>
              <div className="border-l-2 border-brand-600 pl-4">
                <div className="font-sans font-bold text-4xl">0.78</div>
                <div className="text-sm text-neutral-600 mt-1">
                  MRR — how high the first correct answer ranks, on average
                </div>
                <div className="font-mono text-xs text-neutral-400 mt-2">
                  vs. 0.23 for keyword search alone
                </div>
              </div>
              <div className="border-l-2 border-brand-600 pl-4">
                <div className="font-sans font-bold text-4xl">67%</div>
                <div className="text-sm text-neutral-600 mt-1">
                  Recall@1 — the top result is correct on the first try
                </div>
                <div className="font-mono text-xs text-neutral-400 mt-2">
                  vs. 21% for keyword search alone
                </div>
              </div>
            </div>

            <div className="border border-neutral-200 p-7">
              <div className="flex gap-6 mb-5 text-sm text-neutral-600">
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-neutral-400 inline-block" />
                  Keyword only (baseline)
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-brand-600 inline-block" />
                  Memora hybrid retrieval
                </span>
              </div>
              <EvaluationChart />
              <details className="data-table mt-5">
                <summary className="text-sm font-semibold text-brand-700">
                  View the numbers as a table
                </summary>
                <table className="w-full mt-3 text-sm">
                  <thead>
                    <tr className="text-neutral-500">
                      <th className="text-left font-medium py-2 border-b border-neutral-200">
                        Metric
                      </th>
                      <th className="text-right font-medium py-2 border-b border-neutral-200">
                        Keyword only
                      </th>
                      <th className="text-right font-medium py-2 border-b border-neutral-200">
                        Memora hybrid
                      </th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {METRICS.map((m) => (
                      <tr key={m.label}>
                        <td className="text-left py-2 border-b border-neutral-100 font-sans">
                          {m.label}
                        </td>
                        <td className="text-right py-2 border-b border-neutral-100">
                          {m.keyword.toFixed(2)}
                        </td>
                        <td className="text-right py-2 border-b border-neutral-100">
                          {m.hybrid.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </div>

            <div className="flex flex-wrap gap-2.5 mt-7">
              <span className="font-mono text-xs text-brand-700 border border-brand-600 bg-brand-50 px-2.5 py-1">
                ✓ Deduplication
              </span>
              <span className="font-mono text-xs text-brand-700 border border-brand-600 bg-brand-50 px-2.5 py-1">
                ✓ Supersession mechanism
              </span>
              <span className="font-mono text-xs text-brand-700 border border-brand-600 bg-brand-50 px-2.5 py-1">
                ✓ Archived/superseded exclusion
              </span>
              <span className="font-mono text-xs text-brand-700 border border-brand-600 bg-brand-50 px-2.5 py-1">
                ✓ False-memory rejection
              </span>
            </div>
            <p className="text-sm text-neutral-500 mt-4 max-w-2xl">
              Each of these is a black-box check against the real services, isolated so one
              check&rsquo;s fixtures can&rsquo;t crowd out another&rsquo;s — e.g. a genuinely newer,
              conflicting memory has to actually flip the older one to{' '}
              <span className="font-mono">superseded</span> through the real conflict-resolution
              service, not a pre-set status.
            </p>

            <div className="mt-16 pt-12 border-t border-neutral-200">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                Beyond the deterministic suite
              </p>
              <h3 className="font-display font-semibold text-2xl mt-3">
                The same ranking, run against real OpenAI embeddings
              </h3>
              <p className="text-neutral-600 mt-3 max-w-2xl">
                The reproducible suite above uses a deterministic bag-of-words stand-in so it
                needs no API key. To check the ranking holds up with real language understanding,
                the same code was re-run against live{' '}
                <span className="font-mono">text-embedding-3-small</span> vectors and{' '}
                <span className="font-mono">gpt-4o-mini</span> extraction.
              </p>

              <div className="grid sm:grid-cols-3 gap-6 mt-8">
                <div className="border-l-2 border-brand-600 pl-4">
                  <div className="font-sans font-bold text-4xl">0.96</div>
                  <div className="text-sm text-neutral-600 mt-1">
                    Recall@5 across 1,000 memories with injected typos and noise
                  </div>
                  <div className="font-mono text-xs text-neutral-400 mt-2">
                    vs. 0.12 for keyword search — an 8× gap once the text is messy
                  </div>
                </div>
                <div className="border-l-2 border-brand-600 pl-4">
                  <div className="font-sans font-bold text-4xl">89%</div>
                  <div className="text-sm text-neutral-600 mt-1">
                    End-to-end answer accuracy — real extraction → recall → answer, LLM-judged
                  </div>
                  <div className="font-mono text-xs text-neutral-400 mt-2">
                    100% on temporal/conflict and on correctly abstaining
                  </div>
                </div>
                <div className="border-l-2 border-neutral-300 pl-4">
                  <div className="font-sans font-bold text-4xl text-neutral-500">~67%</div>
                  <div className="text-sm text-neutral-600 mt-1">
                    The honest weak spot: broad, multi-hop, or aggregation questions
                  </div>
                  <div className="font-mono text-xs text-neutral-400 mt-2">
                    nearest-neighbor similarity has no query understanding
                  </div>
                </div>
              </div>

              <p className="text-sm text-neutral-500 mt-6 max-w-2xl">
                Honest caveats: these are small samples (18 QA questions, 1,000 memories), over
                short histories, and the end-to-end score is LLM-judged — so it is{' '}
                <em>not</em> directly comparable to published LOCOMO or LongMemEval numbers, which
                run on different, larger corpora. It is a sanity check that the ranking survives
                real embeddings, not a leaderboard claim.
              </p>
            </div>
          </div>
        </section>

        {/* Architecture */}
        <section id="architecture" className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                How it&rsquo;s built
              </p>
              <h2 className="font-display font-semibold text-3xl mt-3">
                One Node.js process, one endpoint, three tables
              </h2>
              <p className="text-neutral-600 mt-3">
                Your app points its OpenAI client at a single endpoint — no SDK to install, no
                message queue, no worker, no second database anywhere in this diagram.
              </p>
            </div>

            <div className="border border-neutral-200 p-8 overflow-x-auto">
              <div className="flex flex-col items-center gap-1.5 min-w-[640px]">
                <div className="font-mono text-sm border border-neutral-300 px-5 py-2.5">
                  Your app — OpenAI client
                </div>
                <div className="text-neutral-400 text-xs font-mono" aria-hidden="true">
                  ↓ base_url + x-memora-session-id
                </div>

                <div className="flex flex-col items-center">
                  <div className="font-mono text-sm border border-brand-600 text-brand-700 bg-brand-50 px-5 py-2.5">
                    Memora — POST /v1/chat/completions — Fastify
                  </div>
                  <div className="text-neutral-400 text-xs font-mono mt-1.5" aria-hidden="true">
                    ↕ forwards to your upstream LLM with your key, relays the response verbatim
                  </div>
                  <div className="font-mono text-xs border border-neutral-300 px-4 py-2 mt-1.5">
                    Upstream LLM — OpenAI, Anthropic, …
                  </div>
                </div>

                <div className="text-neutral-400 my-1" aria-hidden="true">
                  ↓
                </div>

                <div className="flex justify-center gap-3.5 flex-wrap mb-4">
                  <div className="font-mono text-xs border border-neutral-300 px-4 py-2">
                    Formation
                  </div>
                  <div className="font-mono text-xs border border-neutral-300 px-4 py-2">
                    Retrieval &amp; Ranking
                  </div>
                  <div className="font-mono text-xs border border-neutral-300 px-4 py-2">
                    Lifecycle
                  </div>
                  <div className="font-mono text-xs border border-neutral-300 px-4 py-2">
                    Conflicts &amp; Consolidation
                  </div>
                </div>

                <div className="h-px bg-neutral-300 w-[88%] mb-4" />

                <div className="flex flex-col items-center">
                  <div className="font-mono text-sm text-center border border-brand-600 bg-brand-50 text-brand-700 px-6 py-3">
                    PostgreSQL + pgvector
                  </div>
                  <p className="text-xs text-neutral-400 text-center mt-2 max-w-sm">
                    three tables — <span className="font-mono">Memory</span>,{' '}
                    <span className="font-mono">MemoryRelationship</span>, and the proxy&rsquo;s
                    per-session <span className="font-mono">ChatSession</span> summary
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-10">
              <p className="text-neutral-600 mb-4 max-w-2xl">
                Using it is one line of difference: point the official{' '}
                <span className="font-mono">openai</span> client&rsquo;s{' '}
                <span className="font-mono">baseURL</span> at Memora and pass a session id header.
                Your key is forwarded to the upstream LLM and never stored.
              </p>
              <div className="border border-neutral-800 bg-neutral-900 overflow-x-auto">
                <div className="flex items-center gap-2 px-4 py-2 border-b border-neutral-800">
                  <span className="font-mono text-[11px] tracking-widest uppercase text-neutral-500">
                    TypeScript
                  </span>
                </div>
                <pre className="p-5 text-sm leading-relaxed text-neutral-100 font-mono">
                  <code>{`import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'http://localhost:3000/v1', // Memora, instead of api.openai.com/v1
  apiKey: process.env.OPENAI_API_KEY,  // your own key — forwarded upstream, never stored
});

const res = await client.chat.completions.create(
  {
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'What database should I use for my backend?' }],
  },
  { headers: { 'x-memora-session-id': 'user-123' } }, // ties this turn to one memory
);

console.log(res.choices[0].message.content);`}</code>
                </pre>
              </div>
              <p className="text-xs text-neutral-400 mt-3 max-w-2xl">
                No Memora SDK, no new endpoints — the standard chat-completions call is unchanged;
                recall and saving happen inside the proxy.
              </p>
            </div>
          </div>
        </section>

        {/* Design decisions */}
        <section id="decisions" className="border-b border-neutral-200">
          <div className="max-w-6xl mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400">
                Why it&rsquo;s built this way
              </p>
              <h2 className="font-display font-semibold text-3xl mt-3">Design decisions</h2>
            </div>

            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-neutral-400">
                  <th className="pb-3 pr-4 border-b border-neutral-300 font-medium">Decision</th>
                  <th className="pb-3 pr-4 border-b border-neutral-300 font-medium hidden sm:table-cell">
                    Instead of
                  </th>
                  <th className="pb-3 border-b border-neutral-300 font-medium">Why</th>
                </tr>
              </thead>
              <tbody>
                {DECISIONS.map((d, i) => (
                  <tr
                    key={d.decision}
                    className={`align-top ${i < DECISIONS.length - 1 ? 'border-b border-neutral-200' : ''}`}
                  >
                    <td className="py-4 pr-4 font-semibold w-[24%]">{d.decision}</td>
                    <td className="py-4 pr-4 text-neutral-400 hidden sm:table-cell w-[20%]">
                      {d.instead}
                    </td>
                    <td className="py-4 text-neutral-600">{d.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Stack */}
        <section className="pb-4">
          <div className="max-w-6xl mx-auto px-6 py-14">
            <p className="font-mono text-xs font-medium tracking-widest uppercase text-neutral-400 mb-4">
              Built with
            </p>
            <div className="flex flex-wrap gap-2.5">
              {STACK.map((s) => (
                <span
                  key={s}
                  className="font-mono text-xs border border-neutral-300 text-neutral-600 px-3 py-1.5"
                >
                  {s}
                </span>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="max-w-6xl mx-auto px-6 py-12 flex flex-wrap justify-between items-end gap-6">
        <p className="text-sm text-neutral-600 max-w-2xl">
          Built by <b className="text-neutral-900">Nikesh Chaudhary</b> — a long-term memory engine
          that drops in as an OpenAI-compatible proxy, with an evaluation suite measuring retrieval
          quality against a real dataset.
        </p>
        <p className="text-xs text-neutral-400 max-w-sm">
          Source, full technical documentation, and setup instructions:{' '}
          <a
            href="https://github.com/Nikeshchaudhary52494/memora"
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-700 font-medium hover:underline"
          >
            github.com/Nikeshchaudhary52494/memora
          </a>
        </p>
      </footer>
    </>
  );
}
