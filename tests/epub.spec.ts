import { expect, test } from '@playwright/test';
import type { Page, Download } from '@playwright/test';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64');
const image = { name: 'cover.png', mimeType:'image/png', buffer:png };
const EPUB = 'application/epub+zip';
async function unpack(download: Download) {
  const path = await download.path();
  if (!path) throw new Error('No exported file');
  const bytes = await readFile(path);
  // ZIP first local file header: uncompressed, no extra data, correct name/content.
  expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
  expect(bytes.readUInt16LE(8)).toBe(0);
  expect(bytes.readUInt16LE(28)).toBe(0);
  expect(bytes.subarray(30,38).toString()).toBe('mimetype');
  expect(bytes.subarray(38,58).toString()).toBe(EPUB);
  return JSZip.loadAsync(bytes);
}
async function createFixture(oldCover: boolean, version = '2.0', oldType: 'png' | 'jpg' = 'png') {
  const zip = new JSZip();
  zip.file('mimetype',EPUB,{compression:'STORE'});
  zip.file('META-INF/container.xml','<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="Book/Content/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const coverManifest = oldCover ? '<item id="old" href="../Images/old%20cover.'+oldType+'" media-type="image/'+(oldType === 'jpg' ? 'jpeg' : 'png')+'"'+(version.startsWith('3') ? ' properties="cover-image"' : '')+'/><item id="front" href="front.xhtml" media-type="application/xhtml+xml"/>' : '';
  zip.file('Book/Content/package.opf','<package xmlns="http://www.idpf.org/2007/opf" version="'+version+'" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">fixture</dc:identifier><dc:title>Existing &amp; Book</dc:title><dc:language>en</dc:language>'+(oldCover && version.startsWith('2') ? '<meta name="cover" content="old"/>' : '')+'</metadata><manifest>'+coverManifest+'<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine>'+(oldCover ? '<itemref idref="front"/>' : '')+'<itemref idref="chapter"/></spine>'+(oldCover && version.startsWith('2') ? '<guide><reference type="cover" href="front.xhtml" title="Cover"/></guide>' : '')+'</package>');
  zip.file('Book/Content/chapter.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head><body><p>Keep this content unchanged.</p></body></html>');
  if (oldCover) {
    zip.file('Book/Images/old cover.'+oldType,png);
    zip.file('Book/Content/front.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title></head><body><img src="../Images/old%20cover.'+oldType+'" alt="Cover"/></body></html>');
  }
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
async function openCover(page: Page, buffer: Buffer) {
  await page.goto('/#/epub-converter');
  await page.getByRole('tab',{name:'Edit EPUB cover'}).click();
  await page.locator('#epub-file').setInputFiles({name:'original.epub',mimeType:EPUB,buffer});
  await expect(page.locator('#existing-title')).toHaveText('Existing & Book');
  await page.locator('#new-cover').setInputFiles(image);
  await expect(page.locator('#cover-button')).toBeEnabled();
}
test('convert UTF-8 text with metadata, cover and valid OCF structure', async ({page}) => {
  await page.goto('/');
  await page.getByRole('link',{name:/EPUB Converter/}).click();
  await page.locator('#txt-file').setInputFiles({name:'My Book.txt',mimeType:'text/plain',buffer:Buffer.from('Hello <world> & friends.\nSecond line.\n\n日本語 中文')});
  await expect(page.locator('#book-title')).toHaveValue('My Book');
  await page.locator('#book-author').fill('A. Writer');
  await page.locator('#txt-cover').setInputFiles(image);
  await expect(page.locator('#convert-button')).toBeEnabled();
  const promise = page.waitForEvent('download');
  await page.locator('#convert-button').click();
  const download = await promise;
  expect(download.suggestedFilename()).toBe('My Book.epub');
  const zip = await unpack(download);
  const pkg = await zip.file('EPUB/package.opf')!.async('string');
  expect(pkg).toContain('<dc:title>My Book</dc:title>');
  expect(pkg).toContain('<dc:creator>A. Writer</dc:creator>');
  expect(pkg).toContain('properties="cover-image"');
  expect(await zip.file('EPUB/text-1.xhtml')!.async('string')).toContain('Hello &lt;world&gt; &amp; friends.<br/>Second line.');
  expect(await zip.file('EPUB/text-1.xhtml')!.async('string')).toContain('日本語 中文');
  expect(await zip.file('EPUB/nav.xhtml')!.async('string')).toContain('epub:type="toc"');
  expect(Buffer.from(await zip.file('EPUB/cover.png')!.async('uint8array'))).toEqual(png);
});

test('replace EPUB 2 cover in place, preserving nested cover links and chapter bytes', async ({page}) => {
  const fixture = await createFixture(true);
  await openCover(page,fixture);
  await expect(page.locator('#old-preview img')).toBeVisible();
  const promise = page.waitForEvent('download');
  await page.locator('#cover-button').click();
  const zip = await unpack(await promise);
  const original = await JSZip.loadAsync(fixture);
  expect(await zip.file('Book/Content/chapter.xhtml')!.async('string')).toBe(await original.file('Book/Content/chapter.xhtml')!.async('string'));
  expect(await zip.file('Book/Content/front.xhtml')!.async('string')).toContain('../Images/old%20cover.png');
  expect(await zip.file('Book/Content/package.opf')!.async('string')).toContain('name="cover" content="old"');
  expect(Buffer.from(await zip.file('Book/Images/old cover.png')!.async('uint8array'))).toEqual(png);
});

test('replace cover of different format and update existing cover page', async ({page}) => {
  await openCover(page, await createFixture(true,'3.0','jpg'));
  const promise = page.waitForEvent('download');
  await page.locator('#cover-button').click();
  const zip = await unpack(await promise);
  const pkg = await zip.file('Book/Content/package.opf')!.async('string');
  expect(pkg).toContain('href="tool-cover.png" media-type="image/png" properties="cover-image"');
  expect(pkg.match(/properties="cover-image"/g)).toHaveLength(1);
  expect(await zip.file('Book/Content/front.xhtml')!.async('string')).toContain('src="tool-cover.png"');
  expect(zip.file('Book/Content/tool-cover-page.xhtml')).toBeNull();
});

test('add EPUB 3 cover and a first cover page when there is no cover', async ({page}) => {
  await openCover(page,await createFixture(false,'3.0'));
  await expect(page.locator('#old-preview .preview-empty')).toBeVisible();
  const promise = page.waitForEvent('download');
  await page.locator('#cover-button').click();
  const zip = await unpack(await promise);
  const pkg = await zip.file('Book/Content/package.opf')!.async('string');
  expect(pkg).toContain('properties="cover-image"');
  expect(pkg).toMatch(/<spine><itemref idref="tool-cover-page"\s*\/>/);
  expect(await zip.file('Book/Content/tool-cover-page.xhtml')!.async('string')).toContain('src="tool-cover.png"');
});

test('invalid file is rejected and mobile layout does not overflow', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await page.goto('/#/epub-converter');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('#txt-file').setInputFiles({name:'book.txt',mimeType:'text/plain', buffer:Buffer.from('Hello')});
  await page.locator('#txt-cover').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
  await expect(page.locator('#txt-status')).toContainText('Choose a JPG or PNG');
  await expect(page.locator('#convert-button')).toBeDisabled();
  await page.locator('[data-selected="txt-cover"] button').click();
  await expect(page.locator('#convert-button')).toBeEnabled();
  await page.getByRole('tab',{name:'Edit EPUB cover'}).click();
  await page.locator('#epub-file').setInputFiles({name:'fake.epub',mimeType:EPUB,buffer:Buffer.from('not a zip')});
  await expect(page.locator('#cover-status')).toContainText('not a readable EPUB');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
