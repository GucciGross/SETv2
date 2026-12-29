// The same parser for note metadata and both archive directions. Fenced
// examples and inline code are text, even when they contain valid links.
type Rewrite = (match: string, image: string, wiki: string | undefined, label: string, href: string) => string;
export function mapLinks(markdown: string, rewrite: Rewrite) {
  let fence = '';
  return markdown
    .split('\n')
    .map((line) => {
      const delim = /^\s*(```+|~~~+)/.exec(line)?.[1];
      if (delim) {
        if (!fence) fence = delim;
        else if (delim.startsWith(fence)) fence = '';
        return line;
      }
      if (fence) return line;
      return line.replace(
        /`[^`]*`|(!?)(?:\[\[([^\]\n]+)\]\]|\[([^\]\n]*)\]\(([^)\n]+)\))/g,
        (m, image, wiki, label, href) => (image === undefined ? m : rewrite(m, image, wiki, label, href)),
      );
    })
    .join('\n');
}

export function wikiTargets(markdown: string) {
  const targets: string[] = [];
  mapLinks(markdown, (m, image, wiki) => {
    if (!image && wiki) targets.push(wiki.split('|')[0].trim());
    return m;
  });
  return targets;
}
