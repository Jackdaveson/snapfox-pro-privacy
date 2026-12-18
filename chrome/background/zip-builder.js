/* SnapFox Pro - Pure JS Store-Mode ZIP Archive Builder */
(function (global) {
  'use strict';

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosTimeDate(date) {
    const d = date || new Date();
    const dosTime =
      ((d.getSeconds() >> 1) & 0x1f) |
      ((d.getMinutes() & 0x3f) << 5) |
      ((d.getHours() & 0x1f) << 11);
    const dosDate =
      (d.getDate() & 0x1f) |
      (((d.getMonth() + 1) & 0x0f) << 5) |
      (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9);
    return { dosTime, dosDate };
  }

  class ZipBuilder {
    constructor() {
      this.files = [];
      this.usedNames = new Set();
    }

    addFile(name, uint8Array) {
      let safeName = name.replace(/^\/+/, '');
      if (this.usedNames.has(safeName.toLowerCase())) {
        const dot = safeName.lastIndexOf('.');
        const base = dot > 0 ? safeName.slice(0, dot) : safeName;
        const ext = dot > 0 ? safeName.slice(dot) : '';
        let n = 2;
        while (this.usedNames.has(`${base}_${n}${ext}`.toLowerCase())) n++;
        safeName = `${base}_${n}${ext}`;
      }
      this.usedNames.add(safeName.toLowerCase());
      const data = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array);
      this.files.push({ name: safeName, data });
    }

    buildBlob() {
      const encoder = new TextEncoder();
      const { dosTime, dosDate } = dosTimeDate(new Date());
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      for (const file of this.files) {
        const nameBytes = encoder.encode(file.name);
        const crc = crc32(file.data);
        const size = file.data.length;

        const localHdr = new ArrayBuffer(30);
        const lv = new DataView(localHdr);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);

        localParts.push(new Uint8Array(localHdr), nameBytes, file.data);

        const centralHdr = new ArrayBuffer(46);
        const cv = new DataView(centralHdr);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);

        centralParts.push(new Uint8Array(centralHdr), nameBytes);
        offset += 30 + nameBytes.length + size;
      }

      let centralSize = 0;
      for (const p of centralParts) centralSize += p.length;

      const eocd = new ArrayBuffer(22);
      const ev = new DataView(eocd);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, this.files.length, true);
      ev.setUint16(10, this.files.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], {
        type: 'application/zip'
      });
    }
  }

  global.SnapZipBuilder = ZipBuilder;
})(typeof self !== 'undefined' ? self : window);
