import { escapeHtml as escape, renderAnswer } from './library.markdown.js';
import type { LibraryPage } from './library.repository.js';
import type { LibraryQuery } from './materials.schema.js';

const typeLabels = { questions_answers: 'Questions & answers', project: 'Project' } as const;
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

function libraryUrl(filters: LibraryQuery) {
  const params = new URLSearchParams();
  if (filters.type !== 'all') params.set('type', filters.type);
  if (filters.keyword) params.set('keyword', filters.keyword);
  for (const keyword of filters.keywords ?? []) params.append('keywords', keyword);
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

function topicOption(
  name: 'keywords' | 'untagged',
  value: string,
  label: string,
  count: number,
  checked: boolean,
) {
  return `<li ${name === 'keywords' ? 'data-keyword' : ''}><label class="topic-option">
    <input type="checkbox" name="${name}" value="${escape(value)}"${checked ? ' checked' : ''}>
    <span class="topic-label">${escape(label)}</span><span class="topic-count">${count}</span>
  </label></li>`;
}

export function libraryPage(filters: LibraryQuery, page?: LibraryPage) {
  const selected = new Set(filters.keyword ? [filters.keyword] : filters.keywords);
  const selectedCount = selected.size + Number(Boolean(filters.untagged));
  const clear = '<a class="quiet" href="/">Clear filters</a>';
  const filterIsActive = filters.type !== 'all' || selectedCount > 0;

  const results =
    page?.items
      .map(
        (item) => `<article class="entry" data-testid="library-block">
    <header>
      <h2>${escape(item.title)}</h2>
      <div class="entry-meta">
        <span class="entry-type">${typeLabels[item.type]}</span>
        <span class="source">${escape(item.documentTitle)}</span>
        <span class="revision">Revision ${item.revision} · <time datetime="${escape(item.updatedAt)}">${dateFormat.format(
          new Date(item.updatedAt),
        )}</time></span>
      </div>
    </header>
    <div class="reading">${renderAnswer(item.body, item.type)}</div>
    ${
      item.keywords.length
        ? `<ul class="tags" aria-label="Keywords">${item.keywords
            .map(
              (tag) =>
                `<li><a href="${escape(libraryUrl({ type: filters.type, keyword: tag, page: 1 }))}">${escape(tag)}</a></li>`,
            )
            .join('')}</ul>`
        : ''
    }
  </article>`,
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
    ? renderTopics(page, filters, selected, selectedCount, filterIsActive ? clear : '')
    : '';

  let state = '';
  if (!page) {
    state = `<div class="state" role="alert"><h2>Could not load materials</h2><a class="quiet"
      href="${escape(libraryUrl(filters))}">Retry</a> ${filterIsActive ? clear : ''}</div>`;
  } else if (!results) {
    state =
      !filterIsActive && page.total === 0
        ? '<div class="state"><h2>The library is empty</h2><p>Ask your agent to add materials with the Memora CLI.</p></div>'
        : `<div class="state"><h2>No matching blocks</h2>${
            page.total > 0
              ? `<a class="quiet" href="${escape(libraryUrl({ ...filters, page: 1 }))}">Go to first page</a>`
              : ''
          }</div>`;
  }
  return layout(
    `<div class="workspace">${topics}<main class="library" id="main" aria-label="Materials library">
    ${state}${results ? `<div class="entries">${results}</div>` : ''}${pagination}</main></div>`,
    true,
  );
}

function renderTopics(
  page: LibraryPage,
  filters: LibraryQuery,
  selected: Set<string>,
  selectedCount: number,
  clear: string,
) {
  const counts = new Map(page.keywords.map(({ keyword, count }) => [keyword, count]));
  for (const keyword of selected) if (!counts.has(keyword)) counts.set(keyword, 0);
  const search = counts.size
    ? `<label class="visually-hidden" for="topic-filter">Find a keyword</label>
        <input id="topic-filter" type="search" placeholder="Find a keyword" autocomplete="off" hidden>`
    : '';
  return `<details class="topics" open>
    <summary>Keywords${selectedCount ? ` <span>${selectedCount} selected</span>` : ''}</summary>
    <form class="topic-form" method="get" action="/" aria-label="Filter by keywords">
      <h2>Keywords</h2>
      ${filters.type !== 'all' ? `<input type="hidden" name="type" value="${filters.type}">` : ''}
      ${search}
      <ul>
        ${topicOption('untagged', 'true', 'Untagged', page.untaggedCount, Boolean(filters.untagged))}
        ${[...counts]
          .map(([keyword, count]) =>
            topicOption('keywords', keyword, keyword, count, selected.has(keyword)),
          )
          .join('')}
      </ul>
      <p data-empty-topics hidden>No matching keywords.</p>
      <div class="topic-actions"><button class="primary" type="submit">Apply filters</button>${clear}</div>
    </form></details>`;
}
