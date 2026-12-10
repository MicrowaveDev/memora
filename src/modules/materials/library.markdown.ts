import MarkdownIt from 'markdown-it';
const markdown = new MarkdownIt({ html: false, linkify: false });
type Token = ReturnType<typeof markdown.parse>[number];
markdown.disable('image');
markdown.validateLink = (url: string) => /^https:\/\//i.test(url);

export const escapeHtml = (value: string) => markdown.utils.escapeHtml(value);

const addendum =
  /^(?:follow[- ]?ups?|additional (?:questions?|answers?|details)|alternative(?: answer)?|if asked|details|example|additional wording|notes?|questions?|answers?|[qa])\s*[:.—–-]/i;
function plainText(tokens: Token[]) {
  return tokens
    .filter(({ type }) => type === 'inline')
    .map(({ children }) => children?.map(({ content }) => content).join('') ?? '')
    .join(' ')
    .trim();
}

export function renderAnswer(body: string, type: 'questions_answers' | 'project') {
  const environment = {};
  const blocks: Token[][] = [];
  for (const token of markdown.parse(body, environment)) {
    if (token.level === 0 && token.nesting !== -1) blocks.push([]);
    blocks.at(-1)?.push(token);
  }

  const answer: Token[] = [];
  const supplement: Token[] = [];
  let inSupplement = false;
  for (const tokens of blocks) {
    const heading = tokens[0]?.type === 'heading_open';
    const text = plainText(tokens);
    if (type === 'questions_answers' && answer.length && (heading || addendum.test(text))) {
      inSupplement = true;
    }
    (inSupplement ? supplement : answer).push(...tokens);
  }

  const render = (tokens: Token[]) =>
    markdown.renderer.render(tokens, markdown.options, environment);
  return (
    render(answer) +
    (supplement.length ? `<div class="answer-supplement">${render(supplement)}</div>` : '')
  );
}
