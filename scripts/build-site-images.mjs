// Regenerate small display copies from the existing public artwork only.
import {createRequire} from 'node:module';
import {readFile, writeFile} from 'node:fs/promises';

const {chromium} = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({channel: process.env.SITE_BROWSER || 'chrome'});
try {
  const page = await browser.newPage();
  const images = ['magarr-icon.png', 'cover-magpi-161.jpg', 'cover-pc-gamer-406.jpg',
    'cover-linux-format-325.jpg', 'cover-bbc-history-2024-01.jpg'];
  for (const image of images) {
    const source = await readFile(`site/img/${image}`);
    const icon = image.endsWith('.png');
    const dest = icon ? 'magarr-icon-96.png' : image.replace('.jpg', '.webp');
    const data = await page.evaluate(async ({icon, source}) => {
      const img = new Image();
      img.src = `data:image/${icon ? 'png' : 'jpeg'};base64,${source}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = icon ? 96 : 320;
      canvas.height = Math.round(canvas.width * img.naturalHeight / img.naturalWidth);
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL(icon ? 'image/png' : 'image/webp', 0.89).split(',')[1];
    }, {icon, source: source.toString('base64')});
    const bytes = Buffer.from(data, 'base64');
    await writeFile(`site/img/${dest}`, bytes);
    console.log(`${dest}: ${source.length} → ${bytes.length} bytes`);
  }
} finally {
  await browser.close();
}
