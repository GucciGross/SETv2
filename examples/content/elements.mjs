// Framework-independent custom elements. All document data enters the DOM as text.
const styles = `
  :host { display:block; min-width:0; font:inherit; color:var(--lesson-ink, #20232a); overflow-wrap:anywhere }
  * { box-sizing:border-box }
  h2 { font:600 1.4rem/1.25 var(--lesson-heading, system-ui); margin:0 0 1rem }
  h3 { font:600 1.1rem/1.4 system-ui; margin:1rem 0 .6rem }
  p { margin:.6rem 0; line-height:1.6; white-space:pre-wrap }
  [role=note] { border-inline-start:3px solid currentColor; padding-inline-start:.8rem; font-weight:600 }
  header, footer { display:flex; align-items:center; gap:.6rem; flex-wrap:wrap; margin-block:1rem }
  button, textarea { font:inherit; color:inherit; padding:.6rem .8rem; border:1px solid currentColor; border-radius:.4rem; background:transparent }
  button { min-height:44px; cursor:pointer; font-weight:600 }
  button.primary { background:var(--lesson-accent, #344484); color:var(--lesson-on-accent, white); border-color:transparent }
  button:disabled { cursor:default; opacity:.58 }
  button:hover:enabled { text-decoration:underline; text-underline-offset:3px }
  :focus-visible { outline:3px solid var(--lesson-accent, #344484); outline-offset:3px }
  textarea { display:block; width:100%; resize:vertical; line-height:1.55; min-height:10rem; margin:.85rem 0 }
  summary { cursor:pointer; padding:.75rem 0 }
  [role=status] { font-size:.95rem }
  @media(max-width:48rem) {
    footer { display:grid; grid-template-columns:1fr 1fr }
    footer .primary { grid-column:1/-1; grid-row:2 }
  }
`;

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function notice(text) {
  const node = el('p', text);
  node.setAttribute('role', 'note');
  return node;
}
function authoringNotice(page) {
  if (page.superseded) return 'Superseded page. Do not follow these instructions.';
  if (page.workingCopy) return 'This working copy differs from the approved procedure.';
  return 'Authoring text. Saving here does not approve a procedure.';
}
function button(label, action, primary = false) {
  const node = el('button', label);
  node.type = 'button';
  if (primary) node.className = 'primary';
  node.onclick = action;
  return node;
}
function message(error) {
  return error.status === 401 ? 'Access expired. Reconnect to continue.'
    : error.status === 403 ? 'You no longer have access to do this.'
    : error.status === 409 ? 'The page changed. Your text is still here.'
    : error.status === 400 ? error.message : 'Could not reach this content. Try again.';
}

class Surface extends HTMLElement {
  #generation = 0;
  constructor() { super(); this.attachShadow({ mode: 'open' }); }
  disconnectedCallback() { this.#generation++; this.shadowRoot.replaceChildren(); }
  async mount(load, draw) {
    const generation = ++this.#generation;
    const active = () => generation === this.#generation && this.isConnected;
    const status = el('p', 'Loading…');
    status.setAttribute('role', 'status');
    const main = el('section');
    this.shadowRoot.replaceChildren(el('style', styles), main, status);
    try {
      const value = await load();
      if (!active()) return;
      status.textContent = '';
      draw({ value, main, status, active });
    } catch (error) {
      if (!active()) return;
      status.textContent = message(error);
      main.append(button('Retry', () => this.mount(load, draw)));
    }
  }
  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true })); }
}

export class SetDocument extends Surface {
  connect(client, documentId) {
    return this.mount(() => client.document(documentId), ({ value, main, status, active }) => {
      const warning = notice(authoringNotice(value));
      const editor = el('textarea');
      editor.value = value.markdown;
      editor.maxLength = 200000;
      editor.setAttribute('aria-label', 'Lesson Markdown');
      const conflict = el('div');
      let revision = value.revision;
      const save = button('Save text', async () => {
        save.disabled = true;
        editor.readOnly = true;
        conflict.replaceChildren();
        status.textContent = 'Saving…';
        try {
          const result = await client.save(documentId, revision, editor.value);
          if (!active()) return;
          revision = result.revision;
          status.textContent = 'Working copy saved.';
          this.emit('set-document-saved', { documentId, revision });
        } catch (error) {
          if (!active()) return;
          status.textContent = message(error);
          if (error.status === 409) {
            const latest = await client.document(documentId).catch(() => null);
            if (latest && active()) {
              warning.textContent = authoringNotice(latest);
              conflict.append(el('h3', 'Latest saved text'), el('p', latest.markdown),
                button('Keep my text for editing', () => {
                  revision = latest.revision;
                  conflict.replaceChildren();
                  status.textContent = 'Review your text before saving over the latest version.';
                  editor.focus();
                }));
            }
          }
        } finally { save.disabled = false; editor.readOnly = false; }
      }, true);
      editor.oninput = () => { status.textContent = 'Unsaved changes'; };
      main.append(el('h2', value.title), warning, editor, save, conflict);
    });
  }
}

export class SetLesson extends Surface {
  connect(client, pathId, editionId) {
    return this.mount(() => client.read(pathId, editionId), ({ value, main, status, active }) => {
      const { snapshot, receipts, number, procedureState } = value.edition;
      const done = new Set(receipts.map(r => r.index));
      const first = snapshot.lessons.findIndex((_, i) => !done.has(i));
      const show = (index, focus) => {
        const lesson = snapshot.lessons[index];
        const title = el('h3', lesson.title);
        title.tabIndex = -1;
        status.textContent = '';
        main.replaceChildren(el('h2', snapshot.title),
          el('p', `Edition ${number} · Lesson ${index + 1} of ${snapshot.lessons.length}`));
        if (procedureState) main.append(notice(procedureState === 'current'
          ? 'Current procedure. Open My Tasks in SET to acknowledge your assigned update.'
          : 'Historical edition. This wording is no longer in effect.'));
        main.append(title);
        if (lesson.note) main.append(el('p', lesson.note));
        main.append(el('p', lesson.markdown));
        if (lesson.recall) {
          const reveal = el('details');
          reveal.append(el('summary', lesson.recall.question), el('p', lesson.recall.answer));
          main.append(reveal);
        }
        const footer = el('footer');
        const previous = button('Previous', () => show(index - 1, true));
        const next = button('Next', () => show(index + 1, true));
        const ack = button(done.has(index) ? 'Acknowledged' : 'Acknowledge lesson', async () => {
          ack.disabled = previous.disabled = next.disabled = true;
          status.textContent = 'Saving…';
          try {
            const { receipt } = await client.acknowledge(pathId, editionId, index);
            if (!active()) return;
            done.add(index);
            ack.textContent = 'Acknowledged';
            status.textContent = `${done.size} of ${snapshot.lessons.length} acknowledged.`;
            this.emit('set-lesson-acknowledged', { pathId, editionId, ...receipt });
          } catch (error) {
            status.textContent = message(error);
          } finally { controls(); }
        }, true);
        function controls() {
          previous.disabled = index === 0;
          next.disabled = index === snapshot.lessons.length - 1;
          ack.disabled = done.has(index);
        }
        controls();
        footer.append(previous, next);
        if (!procedureState) footer.append(ack);
        else if (done.has(index)) footer.append(el('p', 'Acknowledged for this edition.'));
        main.append(footer);
        if (focus) title.focus();
      };
      show(Math.max(first, 0), false);
    });
  }
}

customElements.define('set-document', SetDocument);
customElements.define('set-lesson', SetLesson);
