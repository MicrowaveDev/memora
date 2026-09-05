import type { MemoryEvaluationDataset } from '../types.js';

/**
 * A single, realistic memory corpus for one fictional user, queried from
 * many angles. This mirrors how retrieval actually gets used — one growing
 * memory store, many different queries against it — rather than a fresh
 * isolated database per query, so metrics reflect real discrimination among
 * ~25 candidates, not a trivial one-memory lookup.
 *
 * `mongo-old` / `postgres-new` are seeded pre-resolved (mongo-old is already
 * SUPERSEDED) so the deterministic retrieval metrics don't depend on a live
 * LLM conflict-resolution call; the *mechanism* that produces that outcome is
 * exercised separately in evaluation.service.ts's conflict-resolution check.
 */
export const memoryEvaluationDataset: MemoryEvaluationDataset = {
  memories: [
    { key: 'ts-pref', content: 'I prefer TypeScript for backend development.', memoryType: 'semantic', importance: 0.9 },
    { key: 'fastify-pref', content: 'I am building backend APIs with Fastify.', memoryType: 'semantic', importance: 0.7 },
    { key: 'mongo-old', content: 'I prefer MongoDB for backend projects.', memoryType: 'semantic', importance: 0.8, status: 'superseded' },
    { key: 'postgres-new', content: 'I have switched to PostgreSQL and now prefer PostgreSQL for backend projects.', memoryType: 'semantic', importance: 0.85 },
    { key: 'error-handling-rule', content: 'Whenever you provide code, include error handling.', memoryType: 'procedural', importance: 0.75 },
    { key: 'hiking', content: 'I enjoy hiking on weekends.', memoryType: 'episodic', importance: 0.3 },
    { key: 'jazz', content: 'I like jazz music.', memoryType: 'episodic', importance: 0.2 },
    { key: 'rust-pref', content: 'I prefer Rust for systems programming.', memoryType: 'semantic', importance: 0.6 },
    { key: 'docker-usage', content: 'I use Docker Compose for local development.', memoryType: 'semantic', importance: 0.5 },
    { key: 'testing-pref', content: 'I write tests using Vitest.', memoryType: 'semantic', importance: 0.6 },
    { key: 'code-review-pref', content: 'I like concise code reviews without nitpicking style.', memoryType: 'semantic', importance: 0.4 },
    { key: 'timezone', content: 'I am based in the IST timezone.', memoryType: 'episodic', importance: 0.3 },
    { key: 'weekly-standup', content: 'Our team has a standup every Monday morning.', memoryType: 'episodic', importance: 0.3 },
    { key: 'graphql-dislike', content: 'I find GraphQL overly complex for simple APIs.', memoryType: 'semantic', importance: 0.5 },
    { key: 'rest-pref', content: 'I prefer REST APIs over GraphQL for simple backend services.', memoryType: 'semantic', importance: 0.6 },
    { key: 'auth-pattern', content: 'I usually implement authentication using JWT tokens.', memoryType: 'procedural', importance: 0.6 },
    { key: 'logging-pref', content: 'I prefer structured JSON logging in production services.', memoryType: 'procedural', importance: 0.5 },
    { key: 'archived-old-project', content: 'I used to work on a project called Foo.', memoryType: 'episodic', importance: 0.2, status: 'archived' },
    { key: 'eslint-pref', content: 'I configure ESLint with strict TypeScript rules.', memoryType: 'procedural', importance: 0.5 },
    { key: 'deploy-pref', content: 'I deploy backend services using Docker containers.', memoryType: 'procedural', importance: 0.55 },
    { key: 'db-migration-tool', content: 'I use Prisma for database migrations.', memoryType: 'procedural', importance: 0.6 },
    { key: 'code-comment-pref', content: 'I prefer minimal code comments, only explaining non-obvious logic.', memoryType: 'procedural', importance: 0.45 },
    { key: 'weekend-coding', content: 'I like working on side projects on weekends.', memoryType: 'episodic', importance: 0.25 },
    {
      key: 'reflection-backend',
      content: 'The user is focused on TypeScript-based backend development using Fastify and PostgreSQL.',
      memoryType: 'semantic',
      importance: 0.75,
      origin: 'llm_derived',
    },
    { key: 'coffee', content: 'I drink coffee while coding.', memoryType: 'episodic', importance: 0.2 },
  ],

  queries: [
    { id: 'q1', category: 'semantic', description: 'language preference', query: 'What language does the user prefer for backend work?', relevantKeys: ['ts-pref'] },
    { id: 'q2', category: 'keyword', description: 'exact term match', query: 'TypeScript', relevantKeys: ['ts-pref'] },
    { id: 'q3', category: 'paraphrase', description: 'framework, reworded', query: 'Which web framework does the user build backend APIs with?', relevantKeys: ['fastify-pref'] },
    { id: 'q4', category: 'conflict', description: 'supersession: current DB preference', query: 'What database does the user currently prefer?', relevantKeys: ['postgres-new'], excludedKeys: ['mongo-old'] },
    { id: 'q5', category: 'keyword', description: 'supersession via exact term', query: 'PostgreSQL', relevantKeys: ['postgres-new'], excludedKeys: ['mongo-old'] },
    { id: 'q6', category: 'semantic', description: 'coding-standard rule', query: 'What should code examples include?', relevantKeys: ['error-handling-rule'] },
    { id: 'q7', category: 'unrelated', description: 'no matching memory in the corpus', query: "What's the weather like today?", relevantKeys: [] },
    { id: 'q8', category: 'keyword', description: 'hobby, exact term', query: 'hiking', relevantKeys: ['hiking'] },
    { id: 'q9', category: 'semantic', description: 'weekend activities', query: 'What does the user do for fun on weekends?', relevantKeys: ['hiking', 'weekend-coding'] },
    { id: 'q10', category: 'semantic', description: 'music taste', query: 'What music does the user enjoy?', relevantKeys: ['jazz'] },
    { id: 'q11', category: 'semantic', description: 'systems language', query: 'What language does the user use for systems programming?', relevantKeys: ['rust-pref'] },
    { id: 'q12', category: 'keyword', description: 'tooling, exact term', query: 'Docker Compose', relevantKeys: ['docker-usage'] },
    { id: 'q13', category: 'semantic', description: 'testing tool', query: 'What testing framework does the user use?', relevantKeys: ['testing-pref'] },
    { id: 'q14', category: 'semantic', description: 'code review style', query: 'What does the user think about code review style?', relevantKeys: ['code-review-pref'] },
    { id: 'q15', category: 'semantic', description: 'timezone fact', query: 'What timezone is the user in?', relevantKeys: ['timezone'] },
    { id: 'q16', category: 'semantic', description: 'team schedule', query: 'When is the team standup?', relevantKeys: ['weekly-standup'] },
    { id: 'q17', category: 'refined', description: 'REST vs GraphQL opinion (refines an earlier, more general dislike)', query: 'What does the user think about GraphQL compared to REST?', relevantKeys: ['rest-pref', 'graphql-dislike'] },
    { id: 'q18', category: 'semantic', description: 'auth pattern', query: 'How does the user usually implement authentication?', relevantKeys: ['auth-pattern'] },
    { id: 'q19', category: 'semantic', description: 'logging preference', query: 'What logging approach does the user prefer in production?', relevantKeys: ['logging-pref'] },
    { id: 'q20', category: 'archived', description: 'archived memory must not surface', query: 'What project called Foo did the user mention?', relevantKeys: [], excludedKeys: ['archived-old-project'] },
    { id: 'q21', category: 'keyword', description: 'linting tool, exact term', query: 'ESLint', relevantKeys: ['eslint-pref'] },
    { id: 'q22', category: 'semantic', description: 'deployment approach', query: 'How does the user deploy backend services?', relevantKeys: ['deploy-pref'] },
    { id: 'q23', category: 'semantic', description: 'migration tool', query: 'What tool does the user use for database migrations?', relevantKeys: ['db-migration-tool'] },
    { id: 'q24', category: 'semantic', description: 'comment style', query: "What's the user's preference on code comments?", relevantKeys: ['code-comment-pref'] },
    { id: 'q25', category: 'reflection', description: 'derived reflection should itself be retrievable', query: "What is the user's overall backend development focus?", relevantKeys: ['reflection-backend'] },
    { id: 'q26', category: 'semantic', description: 'drink while coding', query: 'What does the user drink while coding?', relevantKeys: ['coffee'] },
  ],
};
