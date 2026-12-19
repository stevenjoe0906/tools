import JSZip from 'jszip';

const OPF = 'http://www.idpf.org/2007/opf';
const DC = 'http://purl.org/dc/elements/1.1/';
const XHTML = 'http://www.w3.org/1999/xhtml';
const EPUB_TYPE = 'application/epub+zip';
const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const max = 1024 * 1024;

export interface Cover {
  bytes: Uint8Array<ArrayBuffer>;
  type: 'image/jpeg' | 'image/png';
  extension: 'jpg' | 'png';
}
export interface BookOptions {
  title: string;
  author: string;
  language: string;
  text: string;
  cover?: Cover;
}

function xml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function parse(content: string, label: string): XMLDocument {
  const doc = new DOMParser().parseFromString(content, 'application/xml');
  if (doc.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Invalid XML in ' + label + '.');
  return doc;
}
function all(node: Document | Element, name: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', name));
}
function direct(node: Element, name: string): Element | undefined {
  return Array.from(node.children).find(child => child.localName === name);
}
function serialize(doc: Document): string {
  const content = new XMLSerializer().serializeToString(doc);
  return content.startsWith('<?xml') ? content : xmlHeader + '\n' + content;
}
function add(parent: Element, name: string, attrs: Record<string, string>): Element {
  const el = parent.ownerDocument.createElementNS(parent.namespaceURI || OPF, name);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
}
function parentDir(path: string): string {
  return path.slice(0, path.lastIndexOf('/') + 1);
}
function resolvePath(from: string, href: string): string | undefined {
  const clean = href.split(/[?#]/)[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:|^\/|^\\/i.test(clean)) return;
  const path = parentDir(from).split('/').filter(Boolean);
  for (const segment of clean.split('/')) {
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { return; }
    if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) return;
    if (decoded === '..') { if (!path.length) return; path.pop(); }
    else if (decoded && decoded !== '.') path.push(decoded);
  }
  return path.join('/');
}
function relativePath(from: string, to: string): string {
  const a = parentDir(from).split('/').filter(Boolean);
  const b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  return [...a.map(() => '..'), ...b.map(encodeURIComponent)].join('/');
}
function coverPage(title: string, href: string, lang: string, version3: boolean): string {
  return xmlHeader + '\n' +
    '<html xmlns="' + XHTML + '"' + (version3 ? ' xmlns:epub="http://www.idpf.org/2007/ops"' : '') +
    ' xml:lang="' + xml(lang) + '"><head><title>Cover</title></head><body' +
    (version3 ? ' epub:type="cover"' : '') + ' style="margin:0;padding:0;text-align:center;">' +
    '<div><img src="' + xml(href) + '" alt="' + xml(title) + '" style="max-width:100%;max-height:100%;height:auto;"/></div></body></html>';
}
async function required(zip: JSZip, path: string): Promise<string> {
  const file = zip.file(path);
  if (!file) throw new Error('Missing EPUB file: ' + path);
  return file.async('string');
}
async function writeEpub(zip: JSZip): Promise<Blob> {
  // OCF requires mimetype to be first, with no compression or extra fields.
  const output = new JSZip();
  output.file('mimetype', EPUB_TYPE, { compression: 'STORE', createFolders: false });
  for (const entry of Object.values(zip.files)) {
    if (entry.name === 'mimetype') continue;
    if (entry.dir) {
      output.file(entry.name, null, { dir: true, date: entry.date, createFolders: false });
    } else {
      output.file(entry.name, await entry.async('uint8array'), {
        date: entry.date, comment: entry.comment, unixPermissions: entry.unixPermissions,
        dosPermissions: entry.dosPermissions, createFolders: false
      });
    }
  }
  return output.generateAsync({ type: 'blob', mimeType: EPUB_TYPE, compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

export async function readCover(file: File): Promise<Cover> {
  if (!file.size || file.size > 20 * max) throw new Error('Choose a non-empty image up to 20 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let result: Cover;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    result = { bytes, type: 'image/jpeg', extension: 'jpg' };
  } else if ([137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) {
    result = { bytes, type: 'image/png', extension: 'png' };
  } else {
    throw new Error('Choose a JPG or PNG cover image.');
  }
  const url = URL.createObjectURL(new Blob([result.bytes], { type: result.type }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();
  } catch { throw new Error('This image could not be decoded.'); }
  finally { URL.revokeObjectURL(url); }
  return result;
}

export async function decodeText(file: File, encoding = 'utf-8'): Promise<string> {
  if (!file.size || file.size > 20 * max) throw new Error('Choose a non-empty TXT file up to 20 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new Error('The text could not be decoded. Try a different text encoding.'); }
}

function sections(text: string): string[] {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n(?:[\t ]*\n)+/);
  const result: string[] = [];
  let section = '';
  for (const paragraph of paragraphs) {
    // Whitespace within paragraphs is preserved; line breaks stay explicit.
    const html = '<p>' + xml(paragraph).replace(/\n/g, '<br/>') + '</p>';
    if (section && section.length + html.length > 80_000) {
      result.push(section); section = '';
    }
    section += html + '\n';
  }
  if (section) result.push(section);
  return result;
}
function bookId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const s = Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
  return 'urn:uuid:' + [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}

export async function convertText(options: BookOptions): Promise<Blob> {
  const title = options.title.trim();
  if (!title) throw new Error('Enter a book title.');
  if (!options.text.trim()) throw new Error('The text file is empty.');
  let language: string;
  try { language = Intl.getCanonicalLocales(options.language.trim() || 'en')[0]; }
  catch { throw new Error('Enter a valid language code, such as en, de, zh, or ja.'); }
  const zip = new JSZip();
  const id = bookId();
  zip.file('META-INF/container.xml', xmlHeader + '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const manifest: string[] = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', '<item id="style" href="book.css" media-type="text/css"/>'];
  const spine: string[] = [];
  const nav: string[] = [];
  zip.file('EPUB/book.css', 'body { margin: 5%; line-height: 1.65; } p { white-space: pre-wrap; overflow-wrap: break-word; margin: 0 0 1em; }');
  if (options.cover) {
    const cover = options.cover;
    const href = 'cover.' + cover.extension;
    zip.file('EPUB/' + href, cover.bytes);
    zip.file('EPUB/cover.xhtml', coverPage(title, href, language, true));
    manifest.push('<item id="cover-image" href="' + href + '" media-type="' + cover.type + '" properties="cover-image"/>', '<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="cover-page"/>');
  }
  const parts = sections(options.text);
  parts.forEach((part, i) => {
    const name = 'text-' + (i + 1);
    const label = parts.length === 1 ? title : 'Part ' + (i + 1);
    zip.file('EPUB/' + name + '.xhtml', xmlHeader + '<html xmlns="' + XHTML + '" xml:lang="' + xml(language) + '"><head><title>' + xml(label) + '</title><link rel="stylesheet" type="text/css" href="book.css"/></head><body>' + part + '</body></html>');
    manifest.push('<item id="' + name + '" href="' + name + '.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="' + name + '"/>');
    nav.push('<li><a href="' + name + '.xhtml">' + xml(label) + '</a></li>');
  });
  zip.file('EPUB/nav.xhtml', xmlHeader + '<html xmlns="' + XHTML + '" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + xml(language) + '"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>' + nav.join('') + '</ol></nav></body></html>');
  zip.file('EPUB/package.opf', xmlHeader + '<package xmlns="' + OPF + '" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="' + DC + '"><dc:identifier id="book-id">' + id + '</dc:identifier><dc:title>' + xml(title) + '</dc:title>' + (options.author.trim() ? '<dc:creator>' + xml(options.author.trim()) + '</dc:creator>' : '') + '<dc:language>' + xml(language) + '</dc:language><meta property="dcterms:modified">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</meta></metadata><manifest>' + manifest.join('') + '</manifest><spine>' + spine.join('') + '</spine></package>');
  return writeEpub(zip);
}

interface Package {
  zip: JSZip;
  doc: XMLDocument;
  path: string;
  metadata: Element;
  manifest: Element;
  spine: Element;
  guide?: Element;
  version3: boolean;
  title: string;
  language: string;
}
function items(book: Package): Element[] { return all(book.manifest, 'item'); }
function hrefOf(book: Package, item: Element): string | undefined {
  return resolvePath(book.path, item.getAttribute('href') || '');
}
function manifestById(book: Package, id: string | null): Element | undefined {
  return items(book).find(item => item.getAttribute('id') === id);
}
function coverGuide(book: Package): Element | undefined {
  return book.guide && all(book.guide, 'reference').find(ref => ref.getAttribute('type') === 'cover');
}
function coverByMetadata(book: Package): Element | undefined {
  const v3 = items(book).find(item => (item.getAttribute('properties') || '').split(/\s+/).includes('cover-image') && item.getAttribute('media-type')?.startsWith('image/'));
  const v2 = all(book.metadata, 'meta').find(meta => meta.getAttribute('name') === 'cover');
  const legacy = v2 && manifestById(book, v2.getAttribute('content'));
  return v3 || (legacy?.getAttribute('media-type')?.startsWith('image/') ? legacy : undefined);
}
function imageReferences(doc: Document): { el: Element; attribute: Attr }[] {
  const result: { el: Element; attribute: Attr }[] = [];
  for (const element of Array.from(doc.getElementsByTagName('*'))) {
    if (element.localName !== 'img' && element.localName !== 'image') continue;
    for (const attribute of Array.from(element.attributes)) {
      if (['src','href'].includes(attribute.localName)) result.push({ el: element, attribute });
    }
  }
  return result;
}
async function coverItem(book: Package): Promise<Element | undefined> {
  const declared = coverByMetadata(book);
  if (declared) return declared;
  const guide = coverGuide(book);
  const path = guide && resolvePath(book.path, guide.getAttribute('href') || '');
  if (!path || !book.zip.file(path)) return;
  const directImage = items(book).find(item => hrefOf(book, item) === path && item.getAttribute('media-type')?.startsWith('image/'));
  if (directImage) return directImage;
  try {
    const doc = parse(await required(book.zip, path), path);
    for (const { attribute } of imageReferences(doc)) {
      const target = resolvePath(path, attribute.value);
      const item = items(book).find(item => hrefOf(book, item) === target && item.getAttribute('media-type')?.startsWith('image/'));
      if (item) return item;
    }
  } catch { /* An unrecognized guide page can still receive a new cover. */ }
}

async function openEpub(file: File): Promise<Package> {
  if (!file.size || file.size > 100 * max) throw new Error('Choose a non-empty EPUB file up to 100 MB.');
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); }
  catch { throw new Error('This file is not a readable EPUB archive.'); }
  if (Object.keys(zip.files).length > 20_000) throw new Error('This EPUB has too many archive entries.');
  if (Object.values(zip.files).some(entry => entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name)) throw new Error('This EPUB contains unsafe file paths.');
  if ((await required(zip, 'mimetype')).trim() !== EPUB_TYPE) throw new Error('This archive is not an EPUB book.');
  if (zip.file('META-INF/rights.xml')) throw new Error('DRM-protected EPUBs are not supported.');
  if (zip.file('META-INF/encryption.xml')) {
    const encryption = parse(await required(zip, 'META-INF/encryption.xml'), 'encryption.xml');
    const algorithms = all(encryption, 'EncryptionMethod').map(el => el.getAttribute('Algorithm'));
    if (!algorithms.length || algorithms.some(a => a !== 'http://www.idpf.org/2008/embedding' && a !== 'http://ns.adobe.com/pdf/enc#RC')) {
      throw new Error('Encrypted EPUBs are not supported. Font obfuscation is supported.');
    }
  }
  const container = parse(await required(zip, 'META-INF/container.xml'), 'container.xml');
  const rootfiles = all(container, 'rootfile');
  if (rootfiles.length !== 1) throw new Error('Only EPUBs with one book package are supported.');
  const path = rootfiles[0].getAttribute('full-path') || '';
  if (!path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid EPUB package path.');
  const doc = parse(await required(zip, path), path);
  const pkg = doc.documentElement;
  const version = pkg.getAttribute('version') || '';
  if (pkg.localName !== 'package' || !/^[23]\./.test(version)) throw new Error('Only EPUB 2 and EPUB 3 are supported.');
  const metadata = direct(pkg,'metadata'), manifest = direct(pkg,'manifest'), spine = direct(pkg,'spine');
  if (!metadata || !manifest || !spine) throw new Error('This EPUB has an incomplete package.');
  return { zip, doc, path, metadata, manifest, spine, guide: direct(pkg,'guide'), version3: version.startsWith('3.'),
    title: all(metadata,'title')[0]?.textContent?.trim() || 'Untitled', language: all(metadata,'language')[0]?.textContent?.trim() || 'en' };
}

export interface OpenBook {
  title: string;
  version: string;
  cover?: Blob;
  replace: (cover: Cover) => Promise<Blob>;
}
export async function inspectEpub(file: File): Promise<OpenBook> {
  const book = await openEpub(file);
  const old = await coverItem(book);
  const path = old && hrefOf(book, old);
  const entry = path && book.zip.file(path);
  let preview: Blob | undefined;
  if (entry && old) {
    const type = old.getAttribute('media-type') || '';
    if (['image/jpeg','image/png','image/gif','image/webp','image/svg+xml','image/avif'].includes(type)) {
      preview = new Blob([await entry.async('arraybuffer')], { type });
    }
  }
  return { title: book.title, version: book.version3 ? 'EPUB 3' : 'EPUB 2', cover: preview,
    // Reopen the original on every export so repeated exports are independent.
    replace: async cover => replaceCover(await openEpub(file), cover) };
}

function uniqueId(book: Package, base: string): string {
  const ids = new Set(Array.from(book.doc.getElementsByTagName('*')).map(el => el.getAttribute('id')));
  let id = base, i = 1;
  while (ids.has(id)) id = base + '-' + i++;
  return id;
}
function uniquePath(book: Package, base: string, ext: string): string {
  const directory = parentDir(book.path);
  let path = directory + base + '.' + ext, i = 1;
  const reserved = new Set(items(book).map(item => hrefOf(book,item)));
  while (book.zip.files[path] || reserved.has(path)) path = directory + base + '-' + i++ + '.' + ext;
  return path;
}
async function replaceCover(book: Package, cover: Cover): Promise<Blob> {
  if (book.zip.file('META-INF/signatures.xml')) throw new Error('Digitally signed EPUBs cannot be edited without invalidating the signature.');
  const old = await coverItem(book);
  const oldPath = old && hrefOf(book, old);
  const sameType = !!(old && oldPath && book.zip.file(oldPath) && old.getAttribute('media-type') === cover.type);
  const newPath = sameType ? oldPath! : uniquePath(book, 'tool-cover', cover.extension);
  const coverId = sameType ? old!.getAttribute('id')! : uniqueId(book, 'tool-cover-image');
  book.zip.file(newPath, cover.bytes);
  const coverManifest = sameType ? old! : add(book.manifest, 'item', { id: coverId, href: relativePath(book.path, newPath), 'media-type': cover.type });
  for (const item of items(book)) {
    const properties = (item.getAttribute('properties') || '').split(/\s+/).filter(p => p && p !== 'cover-image');
    if (book.version3 && item === coverManifest) properties.push('cover-image');
    if (properties.length) item.setAttribute('properties', properties.join(' '));
    else item.removeAttribute('properties');
  }
  const legacy = all(book.metadata,'meta').filter(meta => meta.getAttribute('name') === 'cover');
  if (!book.version3 || legacy.length) {
    if (!legacy.length) add(book.metadata,'meta',{ name:'cover', content:coverId });
    else {
      legacy[0].setAttribute('content', coverId);
      legacy.slice(1).forEach(meta => meta.remove());
    }
  }
  if (book.version3) {
    const modified = all(book.metadata,'meta').find(meta => meta.getAttribute('property') === 'dcterms:modified') || add(book.metadata,'meta',{ property:'dcterms:modified' });
    modified.textContent = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  }
  const guide = coverGuide(book);
  const guidePath = guide && resolvePath(book.path, guide.getAttribute('href') || '');
  const firstRef = all(book.spine,'itemref')[0];
  const firstItem = firstRef && manifestById(book, firstRef.getAttribute('idref'));
  const firstPath = firstItem && hrefOf(book, firstItem);
  let coverPagePath: string | undefined;
  for (const item of items(book)) {
    const type = item.getAttribute('media-type');
    if (type !== 'application/xhtml+xml' && type !== 'image/svg+xml') continue;
    const path = hrefOf(book, item);
    if (!path || !book.zip.file(path) || path === oldPath) continue;
    // Only alter XML documents referencing the old cover image. Keep unrelated book files unchanged.
    if (!oldPath) continue;
    let doc: XMLDocument;
    try { doc = parse(await required(book.zip, path), path); }
    catch { continue; }
    let linked = false, changed = false;
    for (const { el, attribute } of imageReferences(doc)) {
      if (resolvePath(path, attribute.value) !== oldPath) continue;
      linked = true;
      if (!sameType) {
        el.setAttributeNS(attribute.namespaceURI, attribute.name, relativePath(path,newPath));
        changed = true;
      }
    }
    if (changed) book.zip.file(path, serialize(doc));
    const spineRef = all(book.spine,'itemref').some(ref => ref.getAttribute('idref') === item.getAttribute('id'));
    if (linked && spineRef && (path === guidePath || path === firstPath || all(doc,'body').some(body => body.getAttributeNS('http://www.idpf.org/2007/ops','type')?.split(/\s+/).includes('cover')))) coverPagePath ||= path;
  }
  if (!coverPagePath) {
    // Reuse an explicitly designated XHTML cover page when possible; otherwise add a first page.
    const designated = guidePath && items(book).find(item => hrefOf(book,item) === guidePath && item.getAttribute('media-type') === 'application/xhtml+xml');
    if (designated && guidePath && book.zip.file(guidePath)) {
      coverPagePath = guidePath;
      book.zip.file(coverPagePath, coverPage(book.title, relativePath(coverPagePath,newPath), book.language, book.version3));
      const id = designated.getAttribute('id')!;
      if (!all(book.spine,'itemref').some(ref => ref.getAttribute('idref') === id)) {
        const ref = add(book.spine,'itemref',{idref:id}); book.spine.prepend(ref);
      }
    } else {
      coverPagePath = uniquePath(book,'tool-cover-page','xhtml');
      const id = uniqueId(book,'tool-cover-page');
      book.zip.file(coverPagePath, coverPage(book.title, relativePath(coverPagePath,newPath), book.language, book.version3));
      add(book.manifest,'item',{id, href:relativePath(book.path,coverPagePath), 'media-type':'application/xhtml+xml'});
      const ref = add(book.spine,'itemref',{idref:id}); book.spine.prepend(ref);
    }
  }
  if (!book.version3 || guide) {
    const guideElement = book.guide || add(book.doc.documentElement,'guide',{});
    const reference = guide || add(guideElement,'reference',{type:'cover',title:'Cover',href:''});
    reference.setAttribute('href', relativePath(book.path,coverPagePath));
  }
  book.zip.file(book.path,serialize(book.doc));
  return writeEpub(book.zip);
}

export function filename(title: string): string {
  const clean = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  return (clean || 'book').slice(0,150) + '.epub';
}
