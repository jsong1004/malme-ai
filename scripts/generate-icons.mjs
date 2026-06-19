/**
 * 말메 AI PWA 아이콘 생성 스크립트
 * 보라색 #7c3aed 배경 + 흰색 마이크 SVG → PNG/ICO 변환
 * 실행: node scripts/generate-icons.mjs
 */
import sharp from 'sharp';
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, '..', 'public');

// 보라색 배경 + 흰색 마이크 SVG (각 크기별로 사용)
function makeSVG(size) {
  const pad = Math.round(size * 0.18);
  const micW = Math.round(size * 0.28);
  const micH = Math.round(size * 0.38);
  const micX = (size - micW) / 2;
  const micY = Math.round(size * 0.13);
  const rx = micW / 2;

  // 아치(스탠드) 크기
  const archCx = size / 2;
  const archCy = micY + micH;
  const archR = Math.round(size * 0.22);
  const stemTop = archCy + archR;
  const stemH = Math.round(size * 0.09);
  const baseW = Math.round(size * 0.22);
  const baseX = (size - baseW) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <!-- 배경: 보라색 #7c3aed, 라운드 코너 -->
  <rect width="${size}" height="${size}" rx="${Math.round(size * 0.22)}" fill="#7c3aed"/>
  <!-- 마이크 몸체 -->
  <rect x="${micX}" y="${micY}" width="${micW}" height="${micH}" rx="${rx}" fill="white"/>
  <!-- 아치형 스탠드 -->
  <path d="M ${archCx - archR} ${archCy} A ${archR} ${archR} 0 0 0 ${archCx + archR} ${archCy}" stroke="white" stroke-width="${Math.round(size * 0.055)}" fill="none" stroke-linecap="round"/>
  <!-- 스탠드 기둥 -->
  <line x1="${archCx}" y1="${stemTop}" x2="${archCx}" y2="${stemTop + stemH}" stroke="white" stroke-width="${Math.round(size * 0.055)}" stroke-linecap="round"/>
  <!-- 받침대 -->
  <line x1="${baseX}" y1="${stemTop + stemH}" x2="${baseX + baseW}" y2="${stemTop + stemH}" stroke="white" stroke-width="${Math.round(size * 0.055)}" stroke-linecap="round"/>
</svg>`;
}

async function generateIcon(size, filename) {
  const svg = makeSVG(size);
  const svgBuf = Buffer.from(svg);
  const outPath = join(publicDir, filename);
  await sharp(svgBuf).resize(size, size).png().toFile(outPath);
  console.log(`생성: ${outPath}`);
}

async function generateFavicon() {
  // 32x32 ICO (PNG 바이트를 ICO 컨테이너에 감싸는 방식)
  const size = 32;
  const svg = makeSVG(size);
  const pngBuf = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();

  // ICO 포맷: 헤더(6) + 디렉터리 엔트리(16) + PNG 데이터
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);   // reserved
  header.writeUInt16LE(1, 2);   // type: 1=ICO
  header.writeUInt16LE(1, 4);   // image count

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size, 0);    // width
  entry.writeUInt8(size, 1);    // height
  entry.writeUInt8(0, 2);       // color count
  entry.writeUInt8(0, 3);       // reserved
  entry.writeUInt16LE(1, 4);    // color planes
  entry.writeUInt16LE(32, 6);   // bits per pixel
  entry.writeUInt32LE(pngBuf.length, 8);  // size of image data
  entry.writeUInt32LE(6 + 16, 12);        // offset of image data

  const icoPath = join(publicDir, 'favicon.ico');
  writeFileSync(icoPath, Buffer.concat([header, entry, pngBuf]));
  console.log(`생성: ${icoPath}`);
}

async function main() {
  await generateIcon(192, 'icon-192.png');
  await generateIcon(512, 'icon-512.png');
  await generateFavicon();
  console.log('\n아이콘 생성 완료!');
}

main().catch(err => {
  console.error('아이콘 생성 실패:', err);
  process.exit(1);
});
