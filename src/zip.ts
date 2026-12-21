import { inflateRawSync } from "node:zlib";
import { QuranDataIntegrityError } from "./types.js";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

export function extractZipEntry(zipBuffer: Buffer, targetEntryName: string): Buffer {
  const minEocdOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;

  for (let offset = zipBuffer.length - 22; offset >= minEocdOffset; offset -= 1) {
    if (zipBuffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      eocdOffset = offset;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new QuranDataIntegrityError("Invalid ZIP archive: EOCD header not found");
  }

  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  let pos = centralDirOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (pos + 46 > zipBuffer.length) {
      throw new QuranDataIntegrityError("Invalid ZIP archive: truncated central directory");
    }
    if (zipBuffer.readUInt32LE(pos) !== CENTRAL_DIR_SIGNATURE) {
      throw new QuranDataIntegrityError("Invalid ZIP archive: bad central directory signature");
    }

    const compressionMethod = zipBuffer.readUInt16LE(pos + 10);
    const compressedSize = zipBuffer.readUInt32LE(pos + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(pos + 24);
    const nameLength = zipBuffer.readUInt16LE(pos + 28);
    const extraLength = zipBuffer.readUInt16LE(pos + 30);
    const commentLength = zipBuffer.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(pos + 42);

    const name = zipBuffer.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");

    if (name === targetEntryName || name.endsWith(`/${targetEntryName}`)) {
      if (localHeaderOffset + 30 > zipBuffer.length) {
        throw new QuranDataIntegrityError("Invalid ZIP archive: truncated local header");
      }
      if (zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_SIGNATURE) {
        throw new QuranDataIntegrityError("Invalid ZIP archive: bad local file signature");
      }

      const localNameLength = zipBuffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = zipBuffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;

      if (dataEnd > zipBuffer.length) {
        throw new QuranDataIntegrityError("Invalid ZIP archive: truncated file data");
      }

      const compressedPayload = zipBuffer.subarray(dataStart, dataEnd);
      let extracted: Buffer;

      if (compressionMethod === 0) {
        extracted = Buffer.from(compressedPayload);
      } else if (compressionMethod === 8) {
        extracted = inflateRawSync(compressedPayload);
      } else {
        throw new QuranDataIntegrityError(
          `Unsupported ZIP compression method ${compressionMethod} for "${name}"`
        );
      }

      if (extracted.length !== uncompressedSize) {
        throw new QuranDataIntegrityError(
          `ZIP entry "${name}" size mismatch: got ${extracted.length}, expected ${uncompressedSize}`
        );
      }

      return extracted;
    }

    pos += 46 + nameLength + extraLength + commentLength;
  }

  throw new QuranDataIntegrityError(
    `ZIP entry "${targetEntryName}" not found in archive`
  );
}
