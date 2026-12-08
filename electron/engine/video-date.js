'use strict';

const fs = require('node:fs');

const HEADER_BYTES = 64 * 1024;
const MOOV_WINDOW_BYTES = 256 * 1024;
const MAX_TOP_LEVEL_BOXES = 10000;
const ISO_EPOCH_MS = Date.UTC(1904, 0, 1);
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;

// 仅这些扩展名属于 ISO BMFF 容器，扫描器据此决定是否读取视频拍摄时间
const ISO_BMFF_EXTENSIONS = ['mp4', 'm4v', 'mov', '3gp', '3g2'];

/**
 * 读取 ISO BMFF 视频容器的创建时间（mvhd）。
 * moov 常被写在文件末尾，首部窗口未命中时按顶层盒尺寸逐段定位；
 * 所有读取窗口固定上限，结构异常一律返回 null，由调用方回退文件修改时间。
 * 容器时间按原值解释为设备墙钟，与 EXIF 本地时间语义一致，避免时区换算造成整体偏移。
 */
async function readVideoCaptureDate(filePath) {
  let handle = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const header = Buffer.alloc(HEADER_BYTES);
    const result = await handle.read(header, 0, HEADER_BYTES, 0);
    const head = header.subarray(0, result.bytesRead);
    if (!looksLikeIsoBmff(head)) return null;
    const inline = parseVideoCaptureDate(head);
    if (inline) return inline;

    const moovOffset = await locateMoov(handle);
    if (moovOffset === null) return null;
    const window = Buffer.alloc(MOOV_WINDOW_BYTES);
    const moovRead = await handle.read(window, 0, MOOV_WINDOW_BYTES, moovOffset);
    return parseVideoCaptureDate(window.subarray(0, moovRead.bytesRead));
  } catch (error) {
    return null;
  } finally {
    if (handle) await handle.close().catch(function ignore() {});
  }
}

function looksLikeIsoBmff(buffer) {
  if (!buffer || buffer.length < 12) return false;
  const type = buffer.toString('latin1', 4, 8);
  return type === 'ftyp' || type === 'moov' || type === 'mdat' || type === 'free' || type === 'skip' || type === 'wide';
}

/**
 * 在给定缓冲区内解析 ISO BMFF 顶层盒，命中 moov 时提取创建时间。
 */
function parseVideoCaptureDate(buffer) {
  if (!buffer || buffer.length < 8) return null;
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const box = readBoxHeader(buffer, offset);
    if (!box) return null;
    if (box.type === 'moov') return parseMoov(buffer.subarray(offset));
    if (box.size === 0) return null;
    offset += box.size;
  }
  return null;
}

function parseMoov(moov) {
  const header = readBoxHeader(moov, 0);
  if (!header || header.type !== 'moov') return null;
  let offset = header.headerSize;
  while (offset + 8 <= moov.length) {
    const box = readBoxHeader(moov, offset);
    if (!box) return null;
    if (box.type === 'mvhd') return parseMvhd(moov, offset, box);
    if (box.size === 0) return null;
    offset += box.size;
  }
  return null;
}

/**
 * 解析 mvhd 头部的 creation_time。version 0 为 32 位秒数，version 1 为 64 位秒数；
 * 超过 Number 安全精度的 64 位尺寸按不可信结构处理。
 */
function parseMvhd(buffer, offset, box) {
  const base = offset + box.headerSize;
  if (base + 4 > buffer.length) return null;
  const version = buffer[base];
  let seconds;
  if (version === 1) {
    if (base + 12 > buffer.length) return null;
    const high = buffer.readUInt32BE(base + 4);
    const low = buffer.readUInt32BE(base + 8);
    if (high > 0x1fffff) return null;
    seconds = high * 4294967296 + low;
  } else {
    if (base + 8 > buffer.length) return null;
    seconds = buffer.readUInt32BE(base + 4);
  }
  return toWallClock(seconds);
}

function toWallClock(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const utc = new Date(ISO_EPOCH_MS + seconds * 1000);
  if (Number.isNaN(utc.getTime())) return null;
  const year = utc.getUTCFullYear();
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  return new Date(
    year,
    utc.getUTCMonth(),
    utc.getUTCDate(),
    utc.getUTCHours(),
    utc.getUTCMinutes(),
    utc.getUTCSeconds()
  ).getTime();
}

async function locateMoov(handle) {
  const header = Buffer.alloc(16);
  let offset = 0;
  for (let index = 0; index < MAX_TOP_LEVEL_BOXES; index += 1) {
    const result = await handle.read(header, 0, 16, offset);
    if (result.bytesRead < 8) return null;
    const box = readBoxHeader(header.subarray(0, result.bytesRead), 0);
    if (!box) return null;
    if (box.type === 'moov') return offset;
    if (box.size === 0) return null;
    offset += box.size;
  }
  return null;
}

function readBoxHeader(buffer, offset) {
  if (offset + 8 > buffer.length) return null;
  let size = buffer.readUInt32BE(offset);
  const type = buffer.toString('latin1', offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > buffer.length) return null;
    const high = buffer.readUInt32BE(offset + 8);
    const low = buffer.readUInt32BE(offset + 12);
    if (high > 0x1fffff) return null;
    size = high * 4294967296 + low;
    headerSize = 16;
  }
  if (size !== 0 && size < headerSize) return null;
  return { type: type, size: size, headerSize: headerSize };
}

module.exports = { readVideoCaptureDate, parseVideoCaptureDate, ISO_BMFF_EXTENSIONS };
