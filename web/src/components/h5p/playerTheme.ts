import css from './playerTheme.css?inline';

// Match the revision actually running. An author can have a newer draft
// with a completely different library from the published revision.
const supported = new Map([
  ['H5P.SortParagraphs 0.11', 'sequence'],
  ['H5P.QuestionSet 1.20', 'quiz'],
  ['H5P.Blanks 1.14', 'blanks'],
  ['H5P.Dialogcards 1.9', 'cards'],
  ['H5P.BranchingScenario 1.8', 'branching'],
]);
const tokens = ['bg', 'panel', 'panel2', 'text', 'dim', 'accent', 'on-accent', 'border', 'field',
  'ok', 'err', 'ease', 'sans', 'serif', 'shadow'];

type PlayerWindow = Window & {
  H5PIntegration?: { contents?: Record<string, { library?: string }> };
};

/** Presentation only. Never rewrite activity content, event handlers or exports. */
export function themePlayer(frame: HTMLIFrameElement, doc: Document, recall: { title?: string; scenery: boolean }) {
  const contents = (doc.defaultView as PlayerWindow | null)?.H5PIntegration?.contents;
  const game = supported.get(Object.values(contents ?? {})[0]?.library ?? '');
  const root = doc.documentElement;
  if (!game || root.dataset.setH5p !== 'true' || !doc.querySelector('.h5p-content')) return;

  const parent = frame.ownerDocument.documentElement;
  const sync = () => {
    const palette = getComputedStyle(parent);
    for (const token of tokens) {
      const name = '--set-' + token;
      root.style.setProperty(name, palette.getPropertyValue(name));
    }
    root.classList.toggle('light', parent.classList.contains('light'));
  };
  sync();
  const theme = new MutationObserver(sync);
  theme.observe(parent, { attributes: true, attributeFilter: ['class'] });
  root.dataset.setGame = game;
  if (game === 'cards' && recall.title && recall.scenery) root.dataset.setRecall = 'true';
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.append(style);

  // The game grows when feedback opens or a question wraps. Let the workspace
  // scroll instead of trapping the pointer inside a fixed-height white panel.
  // Changing the outer frame during an inner resize can trigger another
  // layout in the same observer delivery, especially in mobile WebKit.
  let resizeFrame = 0;
  const fitContent = () => {
    resizeFrame = 0;
    if (!frame.isConnected || doc.fullscreenElement || doc.querySelector('.h5p-semi-fullscreen, .h5p-fullscreen')) return;
    // H5P can finish rendering after the iframe load event. Keep a
    // different authored heading, and keep the label for screen readers.
    if (game === 'cards' && recall.title) {
      const title = doc.querySelector('.h5p-dialogcards-title-inner');
      root.toggleAttribute('data-repeated-title', title?.textContent?.trim() === recall.title.trim() &&
        !title?.querySelector('a, img, audio, video'));
    }
    const height = Math.ceil(doc.body.getBoundingClientRect().height);
    const target = Math.min(4000, height + 2) + 'px';
    if (height > 0 && frame.style.height !== target) frame.style.height = target;
  };
  const size = new ResizeObserver(() => {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(fitContent);
  });
  frame.style.minHeight = '0';
  size.observe(doc.body);
  return () => {
    theme.disconnect();
    size.disconnect();
    cancelAnimationFrame(resizeFrame);
    style.remove();
    delete root.dataset.setGame;
    delete root.dataset.setRecall;
    root.removeAttribute('data-repeated-title');
    frame.style.removeProperty('height');
    frame.style.removeProperty('min-height');
  };
}
