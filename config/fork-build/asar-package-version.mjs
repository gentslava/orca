import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

function readExactly(fd, length, position) {
  const bytes = Buffer.alloc(length)
  if (readSync(fd, bytes, 0, length, position) !== length) {
    throw new Error('Truncated ASAR package metadata')
  }
  return bytes
}

// Independent archive jobs have no npm dependencies and read only the packed root package.json.
export function readAsarPackageVersion(file) {
  const fd = openSync(file, 'r')
  try {
    const archiveSize = fstatSync(fd).size
    const lead = readExactly(fd, 16, 0)
    const headerSize = lead.readUInt32LE(4)
    const jsonSize = lead.readUInt32LE(12)
    if (
      lead.readUInt32LE(0) !== 4 ||
      headerSize < 8 ||
      headerSize > Math.min(64 * 1024 * 1024, archiveSize - 8) ||
      jsonSize === 0 ||
      jsonSize > headerSize - 8
    ) {
      throw new Error('Invalid ASAR header size')
    }
    const header = JSON.parse(readExactly(fd, jsonSize, 16).toString('utf8'))
    const entry = header.files?.['package.json']
    if (
      !entry ||
      entry.unpacked ||
      entry.link !== undefined ||
      !Number.isSafeInteger(entry.size) ||
      entry.size <= 0 ||
      entry.size > 1024 * 1024 ||
      typeof entry.offset !== 'string' ||
      !/^\d+$/.test(entry.offset)
    ) {
      throw new Error('Invalid ASAR package.json entry')
    }
    const offset = Number(entry.offset)
    const position = 8 + headerSize + offset
    if (!Number.isSafeInteger(position) || position + entry.size > archiveSize) {
      throw new Error('Invalid ASAR package.json extent')
    }
    const { version } = JSON.parse(readExactly(fd, entry.size, position).toString('utf8'))
    if (typeof version !== 'string' || !version) {
      throw new Error('Invalid ASAR application version')
    }
    return version
  } finally {
    closeSync(fd)
  }
}
