// Makes a ZIP in the browser, for the web version's "ZIP all" (the app's server makes its own).
// Files are stored without compression and referenced, not copied, so big ones don't fill the memory.

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n;
});

async function crc32(blob) {
    let crc = 0xFFFFFFFF;
    const step = 4 * 1024 * 1024;
    for (let at = 0; at < blob.size; at += step) {
        const bytes = new Uint8Array(await blob.slice(at, at + step).arrayBuffer());
        for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

// The plain ZIP format counts sizes in 32 bits and files in 16
export const MAX_ZIP_BYTES = 0xFFFFFFFF - 64 * 1024 * 1024;
const MAX_ZIP_FILES = 65000;

/** "photo.jpg" twice -> "photo.jpg", "photo (2).jpg"; no absolute paths, no "..". */
function uniqueName(name, used) {
    const clean = String(name).replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..').join('/') || 'file';
    const dot = clean.lastIndexOf('.');
    const [base, ext] = dot > clean.lastIndexOf('/') + 1 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
    let result = clean;
    for (let n = 2; used.has(result.toLowerCase()); n++) result = `${base} (${n})${ext}`;
    used.add(result.toLowerCase());
    return result;
}

/** files: [{ name, blob }]. Resolves to the ZIP as a Blob; throws a RangeError when they don't fit in one. */
export async function makeZip(files) {
    if (files.length > MAX_ZIP_FILES || files.reduce((n, f) => n + f.blob.size, 0) > MAX_ZIP_BYTES) throw new RangeError('Too big for one ZIP');
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const used = new Set();
    const body = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;

    for (const { name, blob } of files) {
        const nameBytes = new TextEncoder().encode(uniqueName(name, used));
        // The fields a local header and a directory entry have in common
        const common = new DataView(new ArrayBuffer(26));
        common.setUint16(0, 20, true);              // ZIP version needed: 2.0
        common.setUint16(2, 0x0800, true);          // names are UTF-8
        common.setUint16(4, 0, true);               // stored
        common.setUint16(6, time, true);
        common.setUint16(8, date, true);
        common.setUint32(10, await crc32(blob), true);
        common.setUint32(14, blob.size, true);
        common.setUint32(18, blob.size, true);
        common.setUint16(22, nameBytes.length, true);

        const entry = new DataView(new ArrayBuffer(6));
        entry.setUint32(0, 0x02014B50, true);
        entry.setUint16(4, 20, true);
        const tail = new DataView(new ArrayBuffer(14));
        tail.setUint32(10, offset, true);

        body.push(new Uint8Array([0x50, 0x4B, 3, 4]), common.buffer, nameBytes, blob);
        directory.push(entry.buffer, common.buffer, tail.buffer, nameBytes);
        offset += 30 + nameBytes.length + blob.size;
        directorySize += 46 + nameBytes.length;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054B50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...body, ...directory, end.buffer], { type: 'application/zip' });
}
