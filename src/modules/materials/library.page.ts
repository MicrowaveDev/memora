import MarkdownIt from 'markdown-it';
import type { LibraryPage } from './library.repository.js';
import type { LibraryQuery } from './materials.schema.js';

const markdown = new MarkdownIt({ html: false, linkify: false });
markdown.disable('image');
markdown.validateLink = (url: string) => /^https:\/\//i.test(url);
const escape = (value: string) => markdown.utils.escapeHtml(value);

const types = {
  all: 'All',
  questions_answers: 'Questions & answers',
  project: 'Projects',
} as const;
const typeLabels = { questions_answers: 'Questions & answers', project: 'Project' } as const;
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

function libraryUrl(filters: LibraryQuery) {
  const params = new URLSearchParams();
  if (filters.type !== 'all') params.set('type', filters.type);
  if (filters.keyword) params.set('keyword', filters.keyword);
  if (filters.untagged) params.set('untagged', filters.untagged);
  if (filters.page > 1) params.set('page', String(filters.page));
  return params.size ? '/?' + params : '/';
}

function layout(content: string, signOut = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Memora · Materials library</title>
    <link rel="stylesheet" href="/library.css"><script src="/library.js" defer></script></head>
    <body><header class="masthead"><div class="masthead-inner">
    <a class="brand" href="/"><span class="brand-mark" aria-hidden="true">M</span> Memora</a>
    ${signOut ? '<form action="/logout" method="post"><button class="quiet" type="submit">Sign out</button></form>' : ''}
    </div></header>${content}</body></html>`;
}

export function signInPage(message?: string) {
  return layout(`<main class="signin"><h1>Materials library</h1>
    <form method="post" action="/login">
      <label for="password">Library password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256">
      ${message ? `<p class="error" role="alert">${escape(message)}</p>` : ''}
      <button type="submit" class="primary">Sign in</button>
    </form></main>`);
}

function topicLink(label: string, count: number, url: string, active: boolean, searchable = false) {
  return `<li ${searchable ? 'data-keyword' : ''}><a href="${escape(url)}" ${active ? 'aria-current="true"' : ''}>
    <span>${escape(label)}</span><span class="topic-count">${count}</span></a></li>`;
}

export function libraryPage(filters: LibraryQuery, page?: LibraryPage) {
  const selected = filters.keyword || (filters.untagged ? 'Untagged' : 'All');
  const allUrl = libraryUrl({ type: filters.type, page: 1 });
  const chips = Object.entries(types)
    .map(
      ([type, label]) =>
        `<a href="${escape(libraryUrl({ ...filters, type: type as LibraryQuery['type'], page: 1 }))}"
      ${filters.type === type ? 'aria-current="true"' : ''}>${label}</a>`,
    )
    .join('');
  const clear = '<a class="quiet" href="/">Clear filters</a>';
  const filterIsActive = filters.type !== 'all' || Boolean(filters.keyword || filters.untagged);
  const results =
    page?.items
      .map(
        (item) => `<article class="entry" data-testid="library-block">
    <header><span class="entry-type">${typeLabels[item.type]}</span>
      <span class="source">${escape(item.documentTitle)}</span></header>
    <h2>${escape(item.title)}</h2><div class="reading">${markdown.render(item.body)}</div>
    <footer>
      <ul class="tags" aria-label="Keywords">${item.keywords
        .map(
          (tag) =>
            `<li><a href="${escape(
              libraryUrl({ type: filters.type, keyword: tag, page: 1 }),
            )}">${escape(tag)}</a></li>`,
        )
        .join('')}</ul>
      <span class="revision">Revision ${item.revision} · <time datetime="${escape(item.updatedAt)}">${dateFormat.format(
        new Date(item.updatedAt),
      )}</time></span>
    </footer></article>`,
      )
      .join('') ?? '';
  const pageCount = page ? Math.ceil(page.total / page.pageSize) : 0;
  const pagination =
    page && pageCount > 1 && page.page <= pageCount
      ? `<nav class="pagination" aria-label="Pages">
      ${page.page > 1 ? `<a href="${escape(libraryUrl({ ...filters, page: page.page - 1 }))}">Previous</a>` : ''}
      <span>Page ${page.page} of ${pageCount}</span>
      ${page.page < pageCount ? `<a href="${escape(libraryUrl({ ...filters, page: page.page + 1 }))}">Next</a>` : ''}</nav>`
      : '';

  const topics = page
    ? `<details class="topics" open>
    <summary>Topics <span>${escape(selected)}</span></summary>
    <nav aria-label="Topics"><h2>Topics</h2>
      <label class="visually-hidden" for="topic-filter">Find a keyword</label>
      <input id="topic-filter" type="search" placeholder="Find a keyword" autocomplete="off" hidden>
      <ul>${topicLink(
        'All',
        page.untaggedCount + page.taggedCount,
        allUrl,
        !filters.keyword && !filters.untagged,
      )}
        ${topicLink(
          'Untagged',
          page.untaggedCount,
          libraryUrl({ type: filters.type, page: 1, untagged: 'true' }),
          filters.untagged === 'true',
        )}
        ${page.keywords
          .map(({ keyword, count }) =>
            topicLink(
              keyword,
              count,
              libraryUrl({ type: filters.type, keyword, page: 1 }),
              filters.keyword === keyword,
              true,
            ),
          )
          .join('')}
      </ul><p data-empty-topics hidden>No matching keywords.</p>
    </nav></details>`
    : '';

  let state = '';
  if (!page) {
    state = `<div class="state" role="alert"><h2>Could not load materials</h2><a class="quiet"
      href="${escape(libraryUrl(filters))}">Retry</a></div>`;
  } else if (!results) {
    state =
      !filterIsActive && page.total === 0
        ? '<div class="state"><h2>The library is empty</h2><p>Ask your agent to add materials with the Memora CLI.</p></div>'
        : `<div class="state"><h2>No matching blocks</h2>${
            page.total > 0
              ? `<a class="quiet" href="${escape(libraryUrl({ ...filters, page: 1 }))}">Go to first page</a>`
              : clear
          }</div>`;
  }
  return layout(
    `<div class="workspace">${topics}<main class="library" id="main">
    <div class="heading"><h1>All materials</h1>
      <nav class="types" aria-label="Document type">${chips}</nav></div>
    <div class="selection"><p>Topic <strong>${escape(selected)}</strong>
      ${page ? `<span>· ${page.total} ${page.total === 1 ? 'block' : 'blocks'}</span>` : ''}</p>
      ${filterIsActive && (results || !page) ? clear : ''}</div>
    ${state}${results}${pagination}</main></div>`,
    true,
  );
}
