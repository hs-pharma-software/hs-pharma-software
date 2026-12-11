// Cuts the logo into the pieces the web and mobile apps use. Run: node brand-src/make-assets.cjs
const sharp = require("sharp");
const src = __dirname + "/printley-logo.png";

/** White background → transparency, keeping smooth edges. */
async function cut(box, erase = []) {
  const { data, info } = await sharp(src).extract(box).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      const sx = x + box.left, sy = y + box.top;
      const gone = erase.some(([x1, y1, x2, y2]) => sx >= x1 && sx < x2 && sy >= y1 && sy < y2);
      const a = gone ? 0 : Math.max(0, Math.min(1, (255 - Math.min(data[i], data[i + 1], data[i + 2]) - 10) / 80));
      for (let c = 0; c < 3; c++) data[i + c] = a ? Math.max(0, Math.min(255, Math.round((data[i + c] - 255 * (1 - a)) / a))) : 0;
      data[i + 3] = Math.round(a * 255);
    }
  const png = await sharp(data, { raw: info }).png().toBuffer();
  return sharp(png).trim({ threshold: 1 }).png().toBuffer();
}

const square = async (mark, size, scale, background) => {
  const inner = await sharp(mark).resize(Math.round(size * scale), Math.round(size * scale), { fit: "inside" }).toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } }).composite([{ input: inner, gravity: "centre" }]).png();
};

(async () => {
  const out = __dirname + "/../public/brand/";
  const mark = await cut({ left: 515, top: 35, width: 610, height: 580 }, [[560, 596, 1125, 615]]);
  const word = await cut({ left: 320, top: 596, width: 900, height: 215 }, [[525, 596, 572, 614], [560, 785, 960, 815]]);
  const full = await cut({ left: 310, top: 30, width: 920, height: 945 });
  await sharp(mark).resize({ height: 256 }).toFile(out + "mark.png");
  await sharp(word).resize({ height: 120 }).toFile(out + "wordmark.png");
  await sharp(full).resize({ width: 720 }).toFile(out + "logo.png");
  const white = { r: 255, g: 255, b: 255, alpha: 1 };
  await (await square(mark, 192, 0.82, white)).toFile(__dirname + "/../src/app/icon.png");
  await (await square(mark, 1024, 0.78, white)).toFile(__dirname + "/app-icon.png");
  // Android launcher icons.
  const res = __dirname + "/../mobile/android/app/src/main/res/";
  for (const [density, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]])
    await (await square(mark, size, 0.82, white)).toFile(`${res}mipmap-${density}/ic_launcher.png`);
  require("fs").mkdirSync(__dirname + "/../mobile/assets", { recursive: true });
  await sharp(mark).resize({ height: 240 }).toFile(__dirname + "/../mobile/assets/mark.png");
  await sharp(word).resize({ height: 120 }).toFile(__dirname + "/../mobile/assets/wordmark.png");
  console.log("done");
})();
