const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** A small page for people who follow a link that doesn't lead anywhere, or who ask to see where it leads. */
export function page(title: string, text: string, link?: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><link rel="stylesheet" href="/app/style.css"><link rel="icon" href="data:,"></head>
<body class="notice"><main><h1>${escape(title)}</h1><p>${escape(text)}</p>${link ? `<p><a href="${escape(link)}" rel="noreferrer">${escape(link)}</a></p>` : ''}</main></body>
</html>
`;
}
