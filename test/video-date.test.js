'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { readVideoCaptureDate, parseVideoCaptureDate } = require('../electron/engine/video-date');

function box(type, payload) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, payload]);
}

function mvhdBox(seconds, version) {
  const payload = Buffer.alloc(version === 1 ? 12 : 8);
  payload[0] = version;
  if (version === 1) {
    payload.writeUInt32BE(Math.floor(seconds / 4294967296), 4);
    payload.writeUInt32BE(seconds % 4294967296, 8);
  } else {
    payload.writeUInt32BE(seconds, 4);
  }
  return box('mvhd', payload);
}

function isoTicks(year, month, day, hour, minute, second) {
  return Math.round((Date.UTC(year, month - 1, day, hour, minute, second) - Date.UTC(1904, 0, 1)) / 1000);
}

function buildMp4(seconds, version, trailing) {
  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'));
  const moov = box('moov', mvhdBox(seconds, version));
  return Buffer.concat(trailing ? [ftyp, trailing, moov] : [ftyp, moov]);
}

test('解析 moov/mvhd 中的 32 位创建时间', function () {
  const buffer = buildMp4(isoTicks(2024, 3, 15, 8, 9, 10), 0);
  assert.strictEqual(parseVideoCaptureDate(buffer), new Date(2024, 2, 15, 8, 9, 10).getTime());
});

test('解析 64 位版本创建时间', function () {
  const buffer = buildMp4(isoTicks(2050, 1, 2, 3, 4, 5), 1);
  assert.strictEqual(parseVideoCaptureDate(buffer), new Date(2050, 0, 2, 3, 4, 5).getTime());
});

test('创建时间缺失、越界或结构损坏时返回 null', function () {
  assert.strictEqual(parseVideoCaptureDate(buildMp4(0, 0)), null);
  assert.strictEqual(parseVideoCaptureDate(buildMp4(isoTicks(2200, 1, 1, 0, 0, 0), 1)), null);
  assert.strictEqual(parseVideoCaptureDate(Buffer.from('not a video')), null);
  assert.strictEqual(parseVideoCaptureDate(Buffer.alloc(0)), null);
  const full = buildMp4(isoTicks(2024, 3, 15, 8, 9, 10), 0);
  for (let length = 0; length < full.length; length += 3) {
    assert.doesNotThrow(function parse() {
      parseVideoCaptureDate(full.subarray(0, length));
    });
  }
});

test('moov 位于文件末尾时按顶层盒定位读取', async function () {
  const root = path.join(os.tmpdir(), 'framord-video-' + crypto.randomUUID());
  await fs.promises.mkdir(root, { recursive: true });
  try {
    const target = path.join(root, 'clip.mp4');
    const mdat = box('mdat', Buffer.alloc(70000));
    await fs.promises.writeFile(target, buildMp4(isoTicks(2023, 12, 31, 23, 59, 58), 0, mdat));
    assert.strictEqual(await readVideoCaptureDate(target), new Date(2023, 11, 31, 23, 59, 58).getTime());
    assert.strictEqual(await readVideoCaptureDate(path.join(root, 'missing.mp4')), null);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test('非 ISO BMFF 内容的文件返回 null', async function () {
  const root = path.join(os.tmpdir(), 'framord-video-' + crypto.randomUUID());
  await fs.promises.mkdir(root, { recursive: true });
  try {
    const target = path.join(root, 'fake.mp4');
    await fs.promises.writeFile(target, Buffer.from('plain text payload'));
    assert.strictEqual(await readVideoCaptureDate(target), null);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
