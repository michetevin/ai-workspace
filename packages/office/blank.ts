import { crc32 } from 'node:zlib'

const namespaces = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"'
const documents = {
  document: {
    extension: 'odt', format: 'text',
    body: '<office:text><text:p xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"/></office:text>',
  },
  spreadsheet: {
    extension: 'ods', format: 'spreadsheet',
    body: '<office:spreadsheet><table:table xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" table:name="Sheet1">' +
      '<table:table-row><table:table-cell/></table:table-row></table:table></office:spreadsheet>',
  },
  presentation: {
    extension: 'odp', format: 'presentation',
    body: '<office:presentation><draw:page xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" draw:name="Slide 1"/></office:presentation>',
  },
} as const

export function blankOffice(kind: keyof typeof documents) {
  const { extension, format, body } = documents[kind]
  const mime = 'application/vnd.oasis.opendocument.' + format
  const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content' + namespaces +
    ' office:version="1.2"><office:body>' + body + '</office:body></office:document-content>'
  const manifest = '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest ' +
    'xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
    '<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="' + mime + '"/>' +
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'

  // OpenDocument requires the uncompressed mimetype entry to come first.
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  let centralSize = 0
  for (const [path, value] of [['mimetype', mime], ['content.xml', content], ['META-INF/manifest.xml', manifest]]) {
    const name = Buffer.from(path)
    const bytes = Buffer.from(value)
    const properties = Buffer.alloc(22)
    properties.writeUInt16LE(20, 0)
    properties.writeUInt16LE(33, 8)
    properties.writeUInt32LE(crc32(bytes), 10)
    properties.writeUInt32LE(bytes.length, 14)
    properties.writeUInt32LE(bytes.length, 18)
    const entry = Buffer.alloc(30)
    entry.writeUInt32LE(0x04034b50)
    properties.copy(entry, 4)
    entry.writeUInt16LE(name.length, 26)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50)
    directory.writeUInt16LE(20, 4)
    properties.copy(directory, 6)
    directory.writeUInt16LE(name.length, 28)
    directory.writeUInt32LE(offset, 42)
    local.push(entry, name, bytes)
    central.push(directory, name)
    offset += entry.length + name.length + bytes.length
    centralSize += directory.length + name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(3, 8)
  end.writeUInt16LE(3, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return { extension, bytes: Buffer.concat([...local, ...central, end]) }
}
