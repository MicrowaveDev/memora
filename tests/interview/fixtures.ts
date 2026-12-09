export const themes = ['orchard', 'ceramics', 'astronomy', 'bicycles', 'cooking', 'gardening', 'weaving', 'sailing'];

/** Invented topics deliberately unrelated to the owner's interview material. */
export const markdown = themes.map((theme, i) => `### ${i + 1}. Explain ${theme}?

I practiced ${theme} and studied ${theme} techniques for ${theme} projects.

#### What happened next?

I documented my ${theme} observations.`).join('\n\n');
