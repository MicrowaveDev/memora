export const styles = `
:root {
  color-scheme: light;
  --background: #f7f8f5; --paper: #fff; --ink: #212b27; --muted: #52625a;
  --line: #dbe3dc; --accent: #185139; --soft: #e4efe6;
  font: 16px/1.55 system-ui, sans-serif; color: var(--ink); background: var(--background);
}
* { box-sizing: border-box; }
body { margin: 0; }
button, input { font: inherit; }
a { color: var(--accent); }
a:hover { text-decoration-thickness: 2px; }
a, button, input, summary { outline-offset: 4px; }
:focus-visible { outline: 2px solid #1c7350; }
[hidden] { display: none !important; }
.masthead { border-bottom: 1px solid var(--line); background: var(--paper); }
.masthead-inner {
  max-width: 85rem; min-height: 4.25rem; margin: auto; padding: .5rem clamp(1rem, 4vw, 3rem);
  display: flex; align-items: center; justify-content: space-between; gap: 1rem;
}
.brand { display: inline-flex; align-items: center; gap: .65rem; font-weight: 700; text-decoration: none; color: var(--ink); }
.brand-mark {
  display: inline-grid; place-items: center; width: 1.8rem; height: 1.8rem;
  background: var(--accent); color: white; border-radius: .42rem; font: bold 1.05rem Georgia, serif;
}
.quiet, .primary, .pagination a {
  display: inline-block; border: 1px solid var(--line); border-radius: .5rem; padding: .4rem .8rem;
  color: var(--accent); background: var(--paper); text-decoration: none; cursor: pointer;
}
.quiet:hover, .pagination a:hover { background: var(--soft); }
.primary { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 650; }
.primary:hover { background: #103b29; }
.signin {
  width: min(28rem, calc(100% - 2rem)); margin: clamp(2.5rem, 12vh, 7rem) auto;
  padding: clamp(1.25rem, 5vw, 2.25rem); background: var(--paper); border: 1px solid var(--line);
  border-radius: 1rem;
}
.signin h1 { font-size: clamp(1.85rem, 6vw, 2.5rem); margin: 0 0 1.5rem; }
.signin form { display: grid; gap: .7rem; }
.signin button { margin-top: .5rem; }
.error { color: #a12e2c; margin: 0; }
input {
  width: 100%; min-width: 0; border: 1px solid #a9b9ad; padding: .48rem .65rem;
  border-radius: .48rem; background: var(--paper); color: var(--ink);
}
.workspace {
  display: grid; grid-template-columns: minmax(12rem, 16rem) minmax(0, 1fr); align-items: start;
  gap: clamp(1.5rem, 4vw, 4.25rem); max-width: 85rem; margin: auto;
  padding: clamp(1rem, 4vw, 3rem);
}
.workspace:has(> main:first-child) { grid-template-columns: minmax(0, 1fr); }
.topics { position: sticky; top: 1.5rem; max-height: calc(100dvh - 3rem); overflow: auto; padding: .25rem .3rem .5rem; }
.topics summary { display: none; }
.topics h2 { font-size: 1rem; margin: 0 0 .65rem; }
.topics ul, .tags { padding: 0; list-style: none; }
.topics ul { margin: .65rem 0 0; }
.topics li + li { margin-top: .18rem; }
.topics a {
  display: flex; justify-content: space-between; gap: .65rem; padding: .42rem .55rem;
  color: var(--ink); text-decoration: none; border-radius: .4rem;
}
.topics a:hover, .topics [aria-current] { background: var(--soft); }
.topics [aria-current] { font-weight: 650; color: var(--accent); }
.topics a span:first-child, .selection strong, .source, .tags { overflow-wrap: anywhere; }
.topic-count { color: var(--muted); font-size: .88rem; font-variant-numeric: tabular-nums; }
.library { min-width: 0; max-width: 64rem; }
.heading h1, .signin h1 { font-family: Georgia, serif; font-weight: 500; line-height: 1.1; }
.heading h1 { font-size: clamp(2.35rem, 6vw, 3.7rem); margin: 0 0 1.1rem; letter-spacing: -.045em; }
.types { display: flex; flex-wrap: wrap; gap: .4rem; }
.types a {
  padding: .35rem .75rem; color: var(--muted); border: 1px solid var(--line); text-decoration: none;
  border-radius: 2rem; background: var(--paper); font-size: .92rem;
}
.types a:hover, .types [aria-current] { background: var(--soft); color: var(--accent); }
.types [aria-current] { border-color: #a4c2ab; font-weight: 650; }
.selection { min-height: 3.4rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .3rem .85rem; }
.selection p { margin: .45rem 0; color: var(--muted); font-size: .92rem; }
.selection strong { color: var(--ink); }
.entry, .state {
  border: 1px solid var(--line); background: var(--paper); border-radius: .8rem;
  padding: clamp(1rem, 3vw, 2rem); margin: 0 0 .85rem;
}
.entry header { display: flex; flex-wrap: wrap; align-items: baseline; gap: .3rem .75rem; font-size: .88rem; }
.entry-type { font-weight: 650; color: var(--accent); }
.source, .revision { color: var(--muted); }
.entry h2, .state h2 { font-size: clamp(1.24rem, 3vw, 1.65rem); line-height: 1.25; overflow-wrap: anywhere; margin: .55rem 0 .7rem; }
.state h2 { margin-top: 0; }
.state p { margin: 0; }
.reading { max-width: 74ch; overflow-wrap: anywhere; }
.reading > :first-child { margin-top: 0; }
.reading > :last-child { margin-bottom: 0; }
.reading pre { white-space: pre-wrap; background: var(--background); padding: .75rem; border-radius: .35rem; }
.reading blockquote { margin-inline: 0; padding-inline: 1rem; border-inline-start: 3px solid #a4c2ab; }
.reading table { display: block; overflow: auto; border-collapse: collapse; max-width: 100%; }
.reading th, .reading td { border: 1px solid var(--line); padding: .3rem .5rem; }
.entry footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .45rem .65rem; margin-top: 1.15rem; }
.tags { display: flex; flex-wrap: wrap; gap: .35rem; margin: 0; }
.tags:empty { display: none; }
.tags a {
  display: inline-block; padding: .12rem .48rem; background: var(--soft);
  border-radius: .3rem; text-decoration: none; font-size: .84rem;
}
.tags a:hover { text-decoration: underline; }
.revision { font-size: .83rem; margin-left: auto; }
.pagination { display: flex; align-items: center; justify-content: center; gap: .8rem; margin-top: 1.3rem; }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 45rem) {
  .workspace { grid-template-columns: minmax(0, 1fr); gap: 1.1rem; }
  .topics { position: static; max-height: none; border: 1px solid var(--line); padding: 0; background: var(--paper); border-radius: .65rem; }
  .topics summary { display: list-item; cursor: pointer; padding: .55rem .75rem; font-weight: 650; }
  .topics summary span { float: right; max-width: 62%; color: var(--accent); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topics nav { padding: .45rem .7rem .6rem; max-height: min(23rem, 50dvh); overflow: auto; }
  .topics h2 { display: none; }
}
`;

export const readerScript = `
const topics = document.querySelector('.topics');
const search = document.querySelector('#topic-filter');
if (topics && search) {
  const mobile = matchMedia('(max-width: 45rem)');
  const sync = () => { topics.open = !mobile.matches; };
  mobile.addEventListener('change', sync);
  sync();

  const entries = [...topics.querySelectorAll('[data-keyword]')];
  const empty = topics.querySelector('[data-empty-topics]');
  search.hidden = false;
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    let matched = 0;
    for (const entry of entries) {
      entry.hidden = !entry.querySelector('span').textContent.toLowerCase().includes(query);
      if (!entry.hidden) matched++;
    }
    empty.hidden = matched > 0;
  });
}
`;
