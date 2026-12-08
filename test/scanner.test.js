'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { scanFolder } = require('../electron/engine/scanner');

const VIDEO_CAPTURE = new Date(2023, 5, 1, 12, 0, 0);

// 最小 ISO BMFF 结构：ftyp + moov/mvhd，用于验证视频拍摄时间读取链路
function buildVideo() {
  const seconds = Math.round((Date.UTC(2023, 5, 1, 12, 0, 0) - Date.UTC(1904, 0, 1)) / 1000);
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftyp', 4, 'latin1');
  ftyp.write('isom', 8, 'latin1');
  const mvhd = Buffer.alloc(16);
  mvhd.writeUInt32BE(16, 0);
  mvhd.write('mvhd', 4, 'latin1');
  mvhd.writeUInt32BE(seconds, 12);
  const moov = Buffer.alloc(24);
  moov.writeUInt32BE(24, 0);
  moov.write('moov', 4, 'latin1');
  mvhd.copy(moov, 8);
  return Buffer.concat([ftyp, moov]);
}

async function withRoot(run) {
  const root = path.join(os.tmpdir(), 'framord-scan-' + crypto.randomUUID());
  await fs.promises.mkdir(path.join(root, '子目录'), { recursive: true });
  await fs.promises.writeFile(path.join(root, 'a.png'), Buffer.alloc(24));
  await fs.promises.writeFile(path.join(root, 'b.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  await fs.promises.writeFile(path.join(root, 'note.txt'), 'not a photo');
  await fs.promises.writeFile(path.join(root, 'd.mp4'), buildVideo());
  await fs.promises.writeFile(path.join(root, '子目录', 'c.webp'), Buffer.alloc(16));
  try {
    await run(root);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

test('扫描照片与视频并分配随机名称', async function () {
  await withRoot(async function (root) {
    const data = await scanFolder({ dir: root, recursive: true, typeFilter: 'all' });
    assert.deepStrictEqual(
      data.files.map(function name(file) { return file.name; }).sort(),
      ['a.png', 'b.jpg', 'c.webp', 'd.mp4']
    );
    assert.strictEqual(data.files.length, 4);
    assert.strictEqual(data.stats.count, 4);
    assert.strictEqual(data.stats.folders, 2);
    assert.ok(Array.isArray(data.dirIndex[root]));
    assert.ok(data.dirIndex[root].includes('note.txt'));
    const video = data.files.find(function find(file) { return file.name === 'd.mp4'; });
    assert.strictEqual(video.captureDate, VIDEO_CAPTURE.getTime());

    const codes = new Set();
    const numbers = new Set();
    data.files.forEach(function verify(file) {
      assert.match(file.randomCode, /^[A-Z][A-Z0-9]{5}$/);
      assert.match(file.randomNumber, /^[1-9]\d{5}$/);
      assert.ok(file.randomWord);
      codes.add(file.randomCode);
      numbers.add(file.randomNumber);
    });
    assert.strictEqual(codes.size, 4);
    assert.strictEqual(numbers.size, 4);
  });
});

test('关闭子目录扫描时忽略嵌套条目', async function () {
  await withRoot(async function (root) {
    const data = await scanFolder({ dir: root, recursive: false, typeFilter: 'all' });
    assert.deepStrictEqual(
      data.files.map(function name(file) { return file.name; }).sort(),
      ['a.png', 'b.jpg', 'd.mp4']
    );
  });
});

test('类型筛选只保留指定格式', async function () {
  await withRoot(async function (root) {
    const png = await scanFolder({ dir: root, recursive: true, typeFilter: 'png' });
    assert.deepStrictEqual(png.files.map(function name(file) { return file.name; }), ['a.png']);
    const photo = await scanFolder({ dir: root, recursive: true, typeFilter: 'photo' });
    assert.deepStrictEqual(
      photo.files.map(function name(file) { return file.name; }).sort(),
      ['a.png', 'b.jpg', 'c.webp']
    );
    const video = await scanFolder({ dir: root, recursive: true, typeFilter: 'video' });
    assert.deepStrictEqual(video.files.map(function name(file) { return file.name; }), ['d.mp4']);
    const mp4 = await scanFolder({ dir: root, recursive: true, typeFilter: 'mp4' });
    assert.deepStrictEqual(mp4.files.map(function name(file) { return file.name; }), ['d.mp4']);
  });
});

test('目录不存在时抛出扫描错误', async function () {
  await assert.rejects(function run() {
    return scanFolder({ dir: path.join(os.tmpdir(), 'framord-missing-' + crypto.randomUUID()) });
  }, function verify(error) {
    return error.code === 'SCAN_FAILED';
  });
});
