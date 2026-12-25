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
  max-width: 85rem; min-height: 3.5rem; margin: auto; padding: .5rem clamp(1rem, 4vw, 3rem);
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
input[type="password"], input[type="search"] {
  width: 100%; min-width: 0; border: 1px solid #a9b9ad; padding: .48rem .65rem;
  border-radius: .48rem; background: var(--paper); color: var(--ink);
}
.workspace {
  display: grid; grid-template-columns: minmax(11rem, 14rem) minmax(0, 1fr); align-items: start;
  gap: clamp(1rem, 3vw, 2.5rem); max-width: 85rem; margin: auto;
  padding: clamp(.75rem, 2.5vw, 1.75rem) clamp(1rem, 4vw, 3rem);
}
.workspace:has(> main:first-child) { grid-template-columns: minmax(0, 1fr); }
.topics { position: sticky; top: 1rem; max-height: calc(100dvh - 2rem); overflow: auto; padding: .2rem .25rem .5rem; }
.topics summary { display: none; }
.topics h2 { font-size: .95rem; margin: 0 0 .4rem; }
.topic-form ul, .tags { padding: 0; list-style: none; }
.topic-form ul { margin: .35rem 0; max-height: min(52dvh, 26rem); overflow: auto; }
.topic-option {
  display: flex; align-items: center; gap: .48rem; min-height: 2rem; padding: .18rem .3rem;
  border-radius: .3rem; cursor: pointer; font-size: .9rem;
}
.topic-option:hover, .topic-option:has(:checked) { background: var(--soft); }
.topic-option input { width: 1rem; height: 1rem; flex: none; margin: 0; accent-color: var(--accent); }
.topic-label { flex: 1; overflow-wrap: anywhere; }
.topic-count { color: var(--muted); font-size: .82rem; font-variant-numeric: tabular-nums; }
.topic-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem .45rem; font-size: .82rem; }
.topic-actions :is(button, a) { padding: .22rem .45rem; }
[data-empty-topics] { margin: .35rem 0; color: var(--muted); font-size: .86rem; }
.library { min-width: 0; max-width: 64rem; }
.signin h1 { font-family: Georgia, serif; font-weight: 500; line-height: 1.1; }
.entries, .state { border: 1px solid var(--line); background: var(--paper); border-radius: .55rem; }
.entry, .state { padding: .75rem clamp(.8rem, 2vw, 1.35rem); }
.entry + .entry { border-top: 1px solid var(--line); }
.entry h2, .state h2 { font-size: clamp(1.03rem, 2.7vw, 1.18rem); line-height: 1.3; overflow-wrap: anywhere; margin: 0 0 .25rem; }
.entry-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: .12rem .58rem; font-size: .8rem; margin-bottom: .4rem; }
.entry-type { font-weight: 600; color: var(--accent); }
.source, .revision { color: var(--muted); overflow-wrap: anywhere; }
.revision { font-size: .77rem; margin-left: auto; }
.state p { margin: .3rem 0 0; }
.reading { max-width: 78ch; overflow-wrap: anywhere; font-size: .95rem; line-height: 1.48; }
.reading :is(p, ul, ol, blockquote, pre) { margin-block: .38rem; }
.reading > :first-child { margin-top: 0; }
.reading > :last-child { margin-bottom: 0; }
.answer-supplement {
  color: var(--muted); border-inline-start: 2px solid var(--line); margin-top: .6rem;
  padding: .12rem 0 .12rem .65rem; font-size: .91rem;
}
.answer-supplement > :first-child { margin-top: 0; }
.answer-supplement > :last-child { margin-bottom: 0; }
.answer-supplement :is(h2, h3, h4, h5, h6) { font-size: inherit; line-height: 1.35; margin: .38rem 0 .2rem; }
.answer-supplement a { color: inherit; }
.reading pre { white-space: pre-wrap; background: var(--background); padding: .65rem; border-radius: .3rem; }
.reading blockquote { margin-inline: 0; padding-inline: .7rem; border-inline-start: 3px solid #a4c2ab; }
.reading table { display: block; overflow: auto; border-collapse: collapse; max-width: 100%; }
.reading th, .reading td { border: 1px solid var(--line); padding: .24rem .4rem; }
.tags { display: flex; flex-wrap: wrap; gap: .28rem; margin: .4rem 0 0; overflow-wrap: anywhere; }
.tags a {
  display: inline-block; padding: .06rem .35rem; background: var(--soft);
  border-radius: .25rem; text-decoration: none; font-size: .79rem;
}
.tags a:hover { text-decoration: underline; }
.pagination { display: flex; align-items: center; justify-content: center; gap: .8rem; margin-top: .85rem; }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 45rem) {
  .workspace { grid-template-columns: minmax(0, 1fr); gap: .6rem; }
  .topics { position: static; max-height: none; border: 1px solid var(--line); padding: 0; background: var(--paper); border-radius: .65rem; }
  .topics summary { display: list-item; cursor: pointer; padding: .55rem .75rem; font-weight: 650; }
  .topics summary span { float: right; max-width: 62%; color: var(--accent); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topic-form { padding: .35rem .6rem .55rem; }
  .topic-form ul { max-height: min(38dvh, 18rem); }
  .topics h2 { display: none; }
  .revision { margin-left: 0; }
}
`;

export const readerScript = `
const topics = document.querySelector('.topics');
const search = document.querySelector('#topic-filter');
if (topics) {
  const mobile = matchMedia('(max-width: 45rem)');
  const sync = () => { topics.open = !mobile.matches; };
  mobile.addEventListener('change', sync);
  sync();
}
if (topics && search) {
  const entries = [...topics.querySelectorAll('[data-keyword]')];
  const empty = topics.querySelector('[data-empty-topics]');
  search.hidden = false;
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    let matched = 0;
    for (const entry of entries) {
      entry.hidden = !entry.querySelector('.topic-label').textContent.toLowerCase().includes(query);
      if (!entry.hidden) matched++;
    }
    empty.hidden = matched > 0;
  });
}
`;
