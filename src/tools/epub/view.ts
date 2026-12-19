import { convertText, decodeText, filename, inspectEpub, readCover } from './epub';
import type { Cover, OpenBook } from './epub';

function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' :
    Math.max(1, Math.round(bytes / 1024)) + ' KB';
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try another file.';
}
function picker(id: string, label: string, accept: string, hint: string, optional = false): string {
  return `<div class="field"><label class="field-label" for="${id}">${label}${optional ? '<span class="optional">Optional</span>' : ''}</label>
    <label class="dropzone" data-drop="${id}">
      <input id="${id}" type="file" accept="${accept}" aria-label="${label}">
      <span class="upload-mark" aria-hidden="true">↑</span><span class="file-copy"><strong>Choose a file</strong><small>or drag and drop</small></span><span class="file-hint">${hint}</span>
    </label><div class="file-selected" data-selected="${id}" hidden><span data-filename></span><button type="button" class="text-button" data-clear>Remove</button></div>
  </div>`;
}
function attachPicker(root: HTMLElement, id: string, onChange: (file?: File) => void): void {
  const input = root.querySelector<HTMLInputElement>('#' + id)!;
  const zone = root.querySelector<HTMLElement>('[data-drop="' + id + '"]')!;
  const selected = root.querySelector<HTMLElement>('[data-selected="' + id + '"]')!;
  function select(file?: File) {
    selected.hidden = !file;
    zone.hidden = !!file;
    if (file) selected.querySelector('[data-filename]')!.textContent = file.name + ' · ' + size(file.size);
    else input.value = '';
    onChange(file);
  }
  input.addEventListener('change', () => { if (input.files?.[0]) select(input.files[0]); });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragging'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault(); zone.classList.remove('dragging');
    if (!input.disabled && e.dataTransfer?.files[0]) select(e.dataTransfer.files[0]);
  });
  selected.querySelector('button')!.addEventListener('click', () => select());
}

function previewSlot(root: HTMLElement, selector: string) {
  const slot = root.querySelector<HTMLElement>(selector)!;
  const img = slot.querySelector<HTMLImageElement>('img')!;
  const empty = slot.querySelector<HTMLElement>('.preview-empty')!;
  let url: string | undefined;
  function set(blob?: Blob) {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    img.removeAttribute('src'); img.hidden = true; empty.hidden = false;
    if (blob) {
      url = URL.createObjectURL(blob);
      img.src = url; img.hidden = false; empty.hidden = true;
    }
  }
  img.addEventListener('error', () => { img.hidden = true; empty.hidden = false; });
  return { set, dispose: () => { if (url) URL.revokeObjectURL(url); } };
}
function previewMarkup(id: string, caption: string, empty: string): string {
  return `<div class="preview-slot" id="${id}"><div class="preview-image"><img hidden alt="${caption}"><div class="preview-empty"><span class="book-icon" aria-hidden="true"></span><small>${empty}</small></div></div><p>${caption}</p></div>`;
}

export function mountEpubConverter(root: HTMLElement): () => void {
  root.innerHTML = `
    <section class="tool-intro">
      <a class="back-link" href="#/">← All tools</a>
      <div class="intro-row"><div><h1>EPUB Converter</h1><p class="lead">Create an ebook from text, or give an existing EPUB a new cover.</p></div><span class="privacy-note"><span class="privacy-dot"></span> On-device processing</span></div>
    </section>
    <div class="converter">
      <div class="tabs" role="tablist" aria-label="EPUB tool">
        <button id="tab-text" role="tab" aria-selected="true" aria-controls="panel-text" type="button">TXT to EPUB</button>
        <button id="tab-cover" role="tab" aria-selected="false" aria-controls="panel-cover" type="button" tabindex="-1">Edit EPUB cover</button>
      </div>
      <section id="panel-text" role="tabpanel" aria-labelledby="tab-text">
        <div class="workspace-grid">
          <form id="text-form" class="form-area">
            <h2>Convert text to EPUB</h2>
            <p class="form-subtitle">Create a new EPUB 3 book from a plain text file.</p>
            ${picker('txt-file','Text file','.txt,text/plain','TXT · up to 20 MB')}
            <div class="field"><label class="field-label" for="book-title">Book title</label><input id="book-title" type="text" placeholder="Enter a title" required maxlength="250"></div>
            <div class="field"><label class="field-label" for="book-author">Author<span class="optional">Optional</span></label><input id="book-author" type="text" placeholder="Author name" maxlength="250"></div>
            <div class="input-grid">
              <div class="field"><label class="field-label" for="book-language">Language</label><input id="book-language" type="text" value="en" placeholder="en" required maxlength="35"><small class="field-help">Language code, e.g. en, de, zh, ja</small></div>
              <div class="field"><label class="field-label" for="text-encoding">Text encoding</label><select id="text-encoding"><option value="utf-8">UTF-8</option><option value="utf-16le">UTF-16 LE</option><option value="utf-16be">UTF-16 BE</option><option value="gb18030">GB18030 (Chinese)</option><option value="shift_jis">Shift JIS (Japanese)</option><option value="windows-1252">Windows-1252</option></select></div>
            </div>
            ${picker('txt-cover','Cover image','.jpg,.jpeg,.png,image/jpeg,image/png','JPG or PNG · up to 20 MB',true)}
            <div id="txt-status" class="status" role="status" aria-live="polite" hidden></div>
            <button type="submit" class="primary" id="convert-button" disabled>Convert and download <span aria-hidden="true">↓</span></button>
          </form>
          <aside class="preview-area"><h2>Book preview</h2>
            ${previewMarkup('txt-preview','Cover image','No cover selected')}
            <div class="book-metadata"><strong id="preview-title">Untitled book</strong><span id="preview-author">Author not specified</span></div>
            <div class="preview-note">The original text is preserved, including paragraph breaks. A table of contents is created automatically.</div>
          </aside>
        </div>
      </section>
      <section id="panel-cover" role="tabpanel" aria-labelledby="tab-cover" hidden>
        <div class="workspace-grid">
          <form id="cover-form" class="form-area">
            <h2>Add or replace a cover</h2>
            <p class="form-subtitle">Keep your existing book and update its cover image.</p>
            ${picker('epub-file','EPUB file','.epub,application/epub+zip','EPUB 2 / 3 · up to 100 MB')}
            <div class="book-summary" id="book-summary" hidden><span>BOOK DETAILS</span><strong id="existing-title"></strong><small id="existing-version"></small></div>
            ${picker('new-cover','New cover image','.jpg,.jpeg,.png,image/jpeg,image/png','JPG or PNG · up to 20 MB')}
            <div id="cover-status" class="status" role="status" aria-live="polite" hidden></div>
            <button type="submit" class="primary" id="cover-button" disabled>Save and download EPUB <span aria-hidden="true">↓</span></button>
            <p class="field-help">Your original file will not be overwritten. DRM-protected books are not supported.</p>
          </form>
          <aside class="preview-area"><h2>Cover preview</h2>
            <div class="cover-comparison">${previewMarkup('old-preview','Current cover','No cover found')}${previewMarkup('new-preview','New cover','Choose an image')}</div>
            <div class="preview-note">The new image becomes the book's designated cover in the EPUB metadata. A cover page is added or updated.</div>
          </aside>
        </div>
      </section>
    </div>
  `;
  let disposed = false;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const title = get<HTMLInputElement>('book-title'), author = get<HTMLInputElement>('book-author');
  const language = get<HTMLInputElement>('book-language'), encoding = get<HTMLSelectElement>('text-encoding');
  const convertButton = get<HTMLButtonElement>('convert-button'), coverButton = get<HTMLButtonElement>('cover-button');
  const txtPreview = previewSlot(root,'#txt-preview'), oldPreview = previewSlot(root,'#old-preview'), newPreview = previewSlot(root,'#new-preview');
  let textFile: File | undefined, textCover: Cover | undefined, newCover: Cover | undefined, book: OpenBook | undefined;
  let textCoverPending = false, newCoverPending = false, bookPending = false, converting = false, saving = false;
  let textCoverInvalid = false;
  let textToken = 0, imageToken = 0, bookToken = 0;
  function refresh() {
    convertButton.disabled = !textFile || !title.value.trim() || textCoverPending || textCoverInvalid || converting;
    coverButton.disabled = !book || !newCover || bookPending || newCoverPending || saving;
    get('preview-title').textContent = title.value.trim() || 'Untitled book';
    get('preview-author').textContent = author.value.trim() || 'Author not specified';
  }
  function status(id: string, message: string, type = 'info') {
    const el = get(id);
    el.hidden = !message;
    el.textContent = message;
    el.dataset.type = type;
  }
  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = name;
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  function switchTab(index: number, focus = false) {
    ['text','cover'].forEach((tab,i) => {
      const button = get<HTMLButtonElement>('tab-' + tab);
      button.setAttribute('aria-selected', String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      get('panel-' + tab).hidden = i !== index;
      if (focus && i === index) button.focus();
    });
  }
  ['text','cover'].forEach((tab,i) => {
    const button = get('tab-' + tab);
    button.addEventListener('click', () => switchTab(i));
    button.addEventListener('keydown', (event) => {
      if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
        event.preventDefault();
        switchTab(event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1-i, true);
      }
    });
  });
  attachPicker(root,'txt-file',(file) => {
    textFile = undefined;
    status('txt-status','');
    if (file) {
      if (!/\.txt$/i.test(file.name)) status('txt-status','Choose a .txt file.','error');
      else if (!file.size || file.size > 20 * 1024 * 1024) status('txt-status','Choose a non-empty TXT file up to 20 MB.','error');
      else { textFile = file; title.value = file.name.replace(/\.txt$/i,''); }
    }
    refresh();
  });
  attachPicker(root,'txt-cover', async (file) => {
    const token = ++textToken; textCover = undefined; textCoverInvalid = false; txtPreview.set();
    textCoverPending = !!file; status('txt-status',''); refresh();
    try {
      if (file) {
        const cover = await readCover(file);
        if (!disposed && token === textToken) { textCover = cover; txtPreview.set(new Blob([cover.bytes],{type:cover.type})); }
      }
    } catch (error) {
      if (!disposed && token === textToken) { textCoverInvalid = true; status('txt-status',errorMessage(error),'error'); }
    } finally { if (!disposed && token === textToken) { textCoverPending = false; refresh(); } }
  });
  attachPicker(root,'epub-file', async (file) => {
    const token = ++bookToken; book = undefined; oldPreview.set(); bookPending = !!file;
    get('book-summary').hidden = true; status('cover-status', file ? 'Reading EPUB…' : ''); refresh();
    try {
      if (file) {
        const opened = await inspectEpub(file);
        if (!disposed && token === bookToken) {
          book = opened;
          get('book-summary').hidden = false;
          get('existing-title').textContent = opened.title; get('existing-version').textContent = opened.version;
          oldPreview.set(opened.cover); status('cover-status','');
        }
      }
    } catch (error) { if (!disposed && token === bookToken) status('cover-status',errorMessage(error),'error'); }
    finally { if (!disposed && token === bookToken) { bookPending = false; refresh(); } }
  });
  attachPicker(root,'new-cover', async (file) => {
    const token = ++imageToken; newCover = undefined; newPreview.set(); newCoverPending = !!file;
    status('cover-status',''); refresh();
    try {
      if (file) {
        const cover = await readCover(file);
        if (!disposed && token === imageToken) { newCover = cover; newPreview.set(new Blob([cover.bytes],{type:cover.type})); }
      }
    } catch (error) { if (!disposed && token === imageToken) status('cover-status',errorMessage(error),'error'); }
    finally { if (!disposed && token === imageToken) { newCoverPending = false; refresh(); } }
  });
  title.addEventListener('input',refresh); author.addEventListener('input',refresh);
  function lock(form: HTMLFormElement, locked: boolean) {
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,button').forEach(el => { el.disabled = locked; });
  }
  get<HTMLFormElement>('text-form').addEventListener('submit',async e => {
    e.preventDefault();
    if (!textFile || converting || textCoverPending || textCoverInvalid) return;
    converting = true; lock(get('text-form'),true); convertButton.textContent = 'Converting…'; status('txt-status','Creating your EPUB…');
    try {
      const blob = await convertText({ title:title.value, author:author.value, language:language.value, text:await decodeText(textFile,encoding.value), cover:textCover });
      if (!disposed) { download(blob,filename(title.value)); status('txt-status','Your EPUB was created. Download started.','success'); }
    } catch (error) { if (!disposed) status('txt-status',errorMessage(error),'error'); }
    finally {
      if (!disposed) { converting = false; lock(get('text-form'),false); convertButton.innerHTML = 'Convert and download <span aria-hidden="true">↓</span>'; refresh(); }
    }
  });
  get<HTMLFormElement>('cover-form').addEventListener('submit',async e => {
    e.preventDefault();
    if (!book || !newCover || saving) return;
    saving = true; lock(get('cover-form'),true); coverButton.textContent = 'Updating…'; status('cover-status','Updating your EPUB…');
    try {
      const blob = await book.replace(newCover);
      if (!disposed) { download(blob,filename(book.title + ' - new cover')); status('cover-status','Your updated EPUB is ready. Download started.','success'); }
    } catch (error) { if (!disposed) status('cover-status',errorMessage(error),'error'); }
    finally {
      if (!disposed) { saving = false; lock(get('cover-form'),false); coverButton.innerHTML = 'Save and download EPUB <span aria-hidden="true">↓</span>'; refresh(); }
    }
  });
  refresh();
  return () => { disposed = true; txtPreview.dispose(); oldPreview.dispose(); newPreview.dispose(); };
}
