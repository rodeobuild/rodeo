// Finds the picture a CAD file's own program saved inside it, for the Quick Look extensions
// (Finder thumbnails and Space-bar previews) and for probe.swift, which tests this file.
//
// Only what the picture needs is read: a file is opened with FileHandle and read at the places
// its own tables name, so a 500 MB model costs a few kilobytes of reads. Each format's finder is a
// port of the TypeScript reader that already knows where the picture is (see the comment on each
// function); nothing here decodes the model. Pictures are handed on as the bytes the file holds
// (PNG or JPEG), and the caller decodes them with ImageIO.
//
// Pure Foundation: no dependencies, no third-party code.

import Compression
import Foundation

/// The picture formats a finder may return, as the bytes the file holds them.
enum ImageKind: String {
    case png
    case jpeg

    /// the UTI a Quick Look preview reply names for these bytes
    var contentType: String {
        switch self {
        case .png: return "public.png"
        case .jpeg: return "public.jpeg"
        }
    }
}

/// What a finder found: the picture, or why there is none (for probe and for the report).
enum EmbeddedResult {
    case picture(data: Data, kind: ImageKind, note: String)
    case none(reason: String)
}

/// A read that failed because the file is not what its format says it is.
struct EmbeddedPreviewError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

/// The picture a CAD file saved inside itself, as PNG or JPEG bytes, or nil when it has none.
/// Throws when the file is not the format its extension names, or a table in it is damaged.
func embeddedPreview(of url: URL) throws -> (data: Data, kind: ImageKind)? {
    switch try findEmbeddedPreview(of: url) {
    case .picture(let data, let kind, _): return (data, kind)
    case .none: return nil
    }
}

/// The same search as `embeddedPreview`, saying why nothing was found.
func findEmbeddedPreview(of url: URL) throws -> EmbeddedResult {
    let ext = url.pathExtension.lowercased()
    switch ext {
    case "rvt", "rfa", "rte", "rft":
        return try revitPreview(of: url)
    case "vwx", "sta":
        return try vectorworksPreview(of: url)
    case "fcstd":
        return try zipPicture(of: url, names: ["thumbnails/Thumbnail.png"], reason: "no thumbnails/Thumbnail.png")
    case "skp":
        return try zipPicture(of: url, names: ["meta/model_thumbnail.png", "meta/preview_thumbnail.png"], reason: "no VFF thumbnail", classicReason: "SketchUp before 2021 (not a ZIP): its thumbnail is not read")
    default:
        return .none(reason: "no picture finder for .\(ext)")
    }
}

// MARK: - Revit (OLE compound file, RevitPreview4.0 stream)

/// Revit keeps a thumbnail in the root stream "RevitPreview4.0": a short header, then the picture.
/// Most files hold a PNG (128 by 128 in the samples); some hold a JPEG at the same place, which
/// web/packages/rvt/src/rvt.ts does not read and this finder does. The stream is found in the
/// compound file's directory, as rvt.ts finds it.
private func revitPreview(of url: URL) throws -> EmbeddedResult {
    let cfb = try CompoundFile(url: url)
    guard let stream = try cfb.stream(named: "RevitPreview4.0") else {
        return .none(reason: "no RevitPreview4.0 stream")
    }
    guard let found = pictureInside(stream) else {
        return .none(reason: "RevitPreview4.0 holds no complete PNG or JPEG")
    }
    return .picture(data: found.data, kind: found.kind, note: "RevitPreview4.0 \(found.width)x\(found.height)")
}

/// The first picture in `b` that is a complete PNG or JPEG, with its size in pixels.
func pictureInside(_ b: Data) -> (data: Data, kind: ImageKind, width: Int, height: Int)? {
    if let (png, w, h) = pngInside(b) { return (png, .png, w, h) }
    if let (jpeg, w, h) = jpegInside(b) { return (jpeg, .jpeg, w, h) }
    return nil
}

/// The first JPEG in `b`: from its start-of-image marker to the end-of-image marker that follows
/// its header segments and entropy-coded data. Size from the frame header; nil when no complete
/// JPEG is there.
func jpegInside(_ b: Data) -> (Data, Int, Int)? {
    let bytes = [UInt8](b)
    var i = 0
    while i + 3 <= bytes.count {
        if bytes[i] == 0xFF && bytes[i + 1] == 0xD8 && bytes[i + 2] == 0xFF, let jpeg = jpegAt(bytes, i) {
            return (Data(bytes[i..<jpeg.end]), jpeg.width, jpeg.height)
        }
        i += 1
    }
    return nil
}

/// The JPEG that starts at `start` (a start-of-image marker): where it ends and its size in pixels.
/// Header segments are skipped by their lengths; after the start-of-scan segment the entropy-coded
/// data is walked for the end-of-image marker, past stuffed bytes and restart markers. Nil when it
/// is cut short or a marker is not one a JPEG has.
func jpegAt(_ bytes: [UInt8], _ start: Int) -> (end: Int, width: Int, height: Int)? {
    var at = start + 2
    var width = 0
    var height = 0
    var scanning = false
    while at + 2 <= bytes.count {
        if scanning {
            // entropy-coded data: 0xFF 0x00 is a stuffed byte, 0xFF 0xD0 to 0xD7 a restart marker
            if bytes[at] != 0xFF { at += 1; continue }
            let next = bytes[at + 1]
            if next == 0x00 || (next >= 0xD0 && next <= 0xD7) || next == 0xFF { at += 1; continue }
            scanning = false
            continue
        }
        guard bytes[at] == 0xFF else { return nil }
        let marker = bytes[at + 1]
        if marker == 0xD9 {
            guard width > 0, height > 0 else { return nil }
            return (at + 2, width, height)
        }
        if marker == 0xFF { at += 1; continue }
        guard at + 4 <= bytes.count else { return nil }
        let length = Int(bytes[at + 2]) << 8 | Int(bytes[at + 3])
        guard length >= 2 else { return nil }
        // a start-of-frame (C0 to CF, not C4, C8 or CC) holds the picture's size
        if marker >= 0xC0, marker <= 0xCF, marker != 0xC4, marker != 0xC8, marker != 0xCC, at + 9 <= bytes.count {
            height = Int(bytes[at + 5]) << 8 | Int(bytes[at + 6])
            width = Int(bytes[at + 7]) << 8 | Int(bytes[at + 8])
        }
        at += 2 + length
        if marker == 0xDA { scanning = true }
    }
    return nil
}

/// The first PNG in `b`, cut at the end of its IEND chunk, with its IHDR size; nil when none is complete.
func pngInside(_ b: Data) -> (Data, Int, Int)? {
    let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    let bytes = [UInt8](b)
    guard bytes.count >= 8 else { return nil }
    var start = -1
    var i = 0
    while i + 8 <= bytes.count {
        if bytes[i] == 0x89 && Array(bytes[i..<i + 8]) == signature { start = i; break }
        i += 1
    }
    guard start >= 0 else { return nil }
    var at = start + 8
    var width = 0
    var height = 0
    while at + 12 <= bytes.count {
        let length = Int(be32(bytes, at))
        let type = String(bytes: bytes[(at + 4)..<(at + 8)], encoding: .ascii) ?? ""
        if type == "IHDR", at + 16 <= bytes.count {
            width = Int(be32(bytes, at + 8))
            height = Int(be32(bytes, at + 12))
        }
        at += 12 + length
        if type == "IEND" {
            guard at <= bytes.count, width > 0, height > 0 else { return nil }
            return (Data(bytes[start..<at]), width, height)
        }
        if at > bytes.count { return nil }
    }
    return nil
}

/// A big-endian u32 at `at`, or 0 past the end.
func be32(_ b: [UInt8], _ at: Int) -> UInt32 {
    guard at >= 0, at + 4 <= b.count else { return 0 }
    return UInt32(b[at]) << 24 | UInt32(b[at + 1]) << 16 | UInt32(b[at + 2]) << 8 | UInt32(b[at + 3])
}

/// A little-endian u32 at `at`, or 0 past the end.
func le32(_ b: [UInt8], _ at: Int) -> UInt32 {
    guard at >= 0, at + 4 <= b.count else { return 0 }
    return UInt32(b[at]) | UInt32(b[at + 1]) << 8 | UInt32(b[at + 2]) << 16 | UInt32(b[at + 3]) << 24
}

/// A little-endian u16 at `at`, or 0 past the end.
func le16(_ b: [UInt8], _ at: Int) -> UInt16 {
    guard at >= 0, at + 2 <= b.count else { return 0 }
    return UInt16(b[at]) | UInt16(b[at + 1]) << 8
}

// MARK: - Compound file (CFB, OLE2): just enough to read one named stream

/// A read-only Microsoft compound file: its FAT, its directory and its mini stream, read from the
/// file a sector at a time. Streams are found by a flat scan of the directory, which is enough for
/// a root-level stream name.
final class CompoundFile {
    private let handle: FileHandle
    private var sectorSize = 512
    private var miniSectorSize = 64
    private var miniCutoff: UInt64 = 4096
    private var fat: [UInt32] = []
    private var miniFat: [UInt32] = []
    private var miniStreamStart: UInt32 = 0xFFFF_FFFE
    private var directory: [Entry] = []
    private let fileSize: UInt64

    private struct Entry {
        let name: String
        let type: UInt8
        let start: UInt32
        let size: UInt64
    }

    private static let endOfChain: UInt32 = 0xFFFF_FFFE
    private static let freeSector: UInt32 = 0xFFFF_FFFF
    private static let difatSector: UInt32 = 0xFFFF_FFFC
    private static let fatSector: UInt32 = 0xFFFF_FFFD

    init(url: URL) throws {
        handle = try FileHandle(forReadingFrom: url)
        fileSize = UInt64(try handle.seekToEnd())
        let header = try read(at: 0, count: 512)
        let magic: [UInt8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]
        guard header.count == 512, Array(header[0..<8]) == magic else {
            throw EmbeddedPreviewError("not a compound file")
        }
        let shift = Int(le16(header, 30))
        let miniShift = Int(le16(header, 32))
        guard (9...12).contains(shift), (6...7).contains(miniShift) else {
            throw EmbeddedPreviewError("compound file has sector sizes it does not read")
        }
        sectorSize = 1 << shift
        miniSectorSize = 1 << miniShift
        miniCutoff = UInt64(le32(header, 56))
        let fatCount = Int(le32(header, 44))
        let dirStart = le32(header, 48)
        let miniFatStart = le32(header, 60)
        let miniFatCount = Int(le32(header, 64))
        let difatStart = le32(header, 68)
        let difatCount = Int(le32(header, 72))

        // The FAT's sector numbers: the 109 the header holds, then the DIFAT chain for more.
        var fatSectors: [UInt32] = []
        for k in 0..<109 where fatSectors.count < fatCount {
            let s = le32(header, 76 + 4 * k)
            if s == CompoundFile.freeSector { break }
            fatSectors.append(s)
        }
        var difat = difatStart
        var hops = 0
        while difatCount > 0, difat != CompoundFile.endOfChain, difat < CompoundFile.difatSector, fatSectors.count < fatCount {
            hops += 1
            guard hops < 100_000 else { throw EmbeddedPreviewError("DIFAT chain loops") }
            let block = try sector(difat)
            let perSector = sectorSize / 4 - 1
            for k in 0..<perSector where fatSectors.count < fatCount {
                let s = le32(block, 4 * k)
                if s == CompoundFile.freeSector { break }
                fatSectors.append(s)
            }
            difat = le32(block, 4 * perSector)
        }
        for s in fatSectors {
            let block = try sector(s)
            for k in 0..<(sectorSize / 4) { fat.append(le32(block, 4 * k)) }
        }

        // The mini FAT, then the directory (which names the mini stream's start).
        if miniFatCount > 0, miniFatStart != CompoundFile.endOfChain {
            for s in try chain(from: miniFatStart, limit: 1_000_000) {
                let block = try sector(s)
                for k in 0..<(sectorSize / 4) { miniFat.append(le32(block, 4 * k)) }
            }
        }
        let dirBytes = try readChain(from: dirStart, size: nil)
        var at = 0
        while at + 128 <= dirBytes.count {
            let nameLength = Int(le16(dirBytes, at + 64))
            let type = dirBytes[at + 66]
            var name = ""
            if nameLength >= 2, nameLength <= 64 {
                let units = (0..<((nameLength - 2) / 2)).map { UInt16(dirBytes[at + 2 * $0]) | UInt16(dirBytes[at + 2 * $0 + 1]) << 8 }
                name = String(decoding: units, as: UTF16.self)
            }
            let start = le32(dirBytes, at + 116)
            let size = UInt64(le32(dirBytes, at + 120)) | (UInt64(le32(dirBytes, at + 124)) << 32)
            if type == 5 { miniStreamStart = start }
            directory.append(Entry(name: name, type: type, start: start, size: size))
            at += 128
        }
    }

    deinit { try? handle.close() }

    /// The bytes of the root-level stream `name`, or nil when the file has no such stream.
    func stream(named name: String) throws -> Data? {
        guard let entry = directory.first(where: { $0.type == 2 && $0.name == name }) else { return nil }
        if entry.size == 0 { return Data() }
        guard entry.size < miniCutoff else {
            return Data(try readChain(from: entry.start, size: entry.size))
        }
        // a small stream lives in the mini stream, 64 bytes a sector, found through the mini FAT
        let mini = try readChain(from: miniStreamStart, size: nil)
        var out = Data()
        out.reserveCapacity(Int(entry.size))
        var s = entry.start
        var hops = 0
        while out.count < Int(entry.size) {
            guard s != CompoundFile.endOfChain, Int(s) < miniFat.count else { throw EmbeddedPreviewError("mini stream chain ends early") }
            hops += 1
            guard hops < 10_000_000 else { throw EmbeddedPreviewError("mini stream chain loops") }
            let off = Int(s) * miniSectorSize
            guard off + miniSectorSize <= mini.count else { throw EmbeddedPreviewError("mini sector past the mini stream") }
            out.append(contentsOf: mini[off..<(off + miniSectorSize)])
            s = miniFat[Int(s)]
        }
        return out.prefix(Int(entry.size))
    }

    private func sector(_ n: UInt32) throws -> [UInt8] {
        guard n < CompoundFile.difatSector else { throw EmbeddedPreviewError("sector number out of range") }
        return try read(at: UInt64(n + 1) * UInt64(sectorSize), count: sectorSize)
    }

    /// the sector numbers of a FAT chain, from `start`, up to `limit` sectors
    private func chain(from start: UInt32, limit: Int) throws -> [UInt32] {
        var out: [UInt32] = []
        var s = start
        while s != CompoundFile.endOfChain {
            guard Int(s) < fat.count else { throw EmbeddedPreviewError("FAT chain leaves the FAT") }
            out.append(s)
            guard out.count <= limit else { throw EmbeddedPreviewError("FAT chain loops") }
            s = fat[Int(s)]
        }
        return out
    }

    /// The bytes of a FAT chain: `size` of them when given, else the whole chain.
    private func readChain(from start: UInt32, size: UInt64?) throws -> [UInt8] {
        var out: [UInt8] = []
        for s in try chain(from: start, limit: 1_000_000) {
            out.append(contentsOf: try sector(s))
            if let size, UInt64(out.count) >= size { break }
        }
        if let size { return Array(out.prefix(Int(size))) }
        return out
    }

    private func read(at offset: UInt64, count: Int) throws -> [UInt8] {
        guard offset < fileSize else { return [] }
        try handle.seek(toOffset: offset)
        return [UInt8](try handle.read(upToCount: count) ?? Data())
    }
}

// MARK: - Vectorworks (.vwx, .sta)

/// The drawing's own picture: Vectorworks saves a JPEG of the drawing in its record stream, after
/// the header records, as web/packages/vwx (FORMAT.md, docs/formats/vwx-objects.md) notes. The
/// stream is the body of a 2018-and-later file: Snappy chunks after the settings block, each
/// [u32 little-endian size][raw Snappy block]. Only the first few megabytes are decoded, since the
/// picture lies near the start (in 402 of 452 private files, 389 of them in the first 64 KB,
/// tested with vwx-first.py); the first JPEG with a side of at least 512 pixels is taken.
/// Earlier files (uncompressed bodies) and files with no such JPEG say so.
private let vwxDecodeLimit = 4 << 20
private let vwxMinimumSide = 512

private func vectorworksPreview(of url: URL) throws -> EmbeddedResult {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    let head = [UInt8](try handle.read(upToCount: 0x100) ?? Data())
    guard head.count >= 0x94, Array(head[0x3a..<0x3a + 11]) == Array("VectorWorks".utf8) else {
        return .none(reason: "not a Vectorworks file")
    }
    let body = 0x94 + Int(le32(head, 0x94))
    try handle.seek(toOffset: UInt64(body))
    var stream: [UInt8] = []
    var chunks = 0
    while stream.count < vwxDecodeLimit {
        let sizeBytes = [UInt8](try handle.read(upToCount: 4) ?? Data())
        guard sizeBytes.count == 4 else { break }
        let size = Int(le32(sizeBytes, 0))
        if size == 0 { break }
        let block = [UInt8](try handle.read(upToCount: size) ?? Data())
        guard block.count == size else { break }
        guard let decoded = snappyDecode(block) else {
            if chunks == 0 { return .none(reason: "record stream is not Snappy chunks (a 2017-or-earlier body, not read here)") }
            break
        }
        stream += decoded
        chunks += 1
    }
    guard chunks > 0 else { return .none(reason: "no record stream after the settings block") }

    var i = 0
    var candidates = 0
    while i + 3 <= stream.count {
        if stream[i] == 0xFF, stream[i + 1] == 0xD8, stream[i + 2] == 0xFF, let jpeg = jpegAt(stream, i) {
            candidates += 1
            if max(jpeg.width, jpeg.height) >= vwxMinimumSide {
                return .picture(data: Data(stream[i..<jpeg.end]), kind: .jpeg,
                                note: "drawing picture at \(i) in \(chunks) chunks, \(jpeg.width)x\(jpeg.height)")
            }
            i = jpeg.end
            continue
        }
        i += 1
    }
    return .none(reason: "no JPEG of at least \(vwxMinimumSide) pixels in the first \(stream.count) bytes (\(candidates) small JPEGs)")
}

/// The output of one raw Snappy block (no framing), or nil when it is damaged.
func snappyDecode(_ src: [UInt8]) -> [UInt8]? {
    var pos = 0
    var expected = 0
    var shift = 0
    while true {
        guard pos < src.count, shift < 35 else { return nil }
        let c = Int(src[pos])
        pos += 1
        expected |= (c & 0x7f) << shift
        shift += 7
        if c < 0x80 { break }
    }
    var out: [UInt8] = []
    out.reserveCapacity(expected)
    while pos < src.count {
        let tag = Int(src[pos])
        pos += 1
        switch tag & 3 {
        case 0:
            var length = tag >> 2
            if length >= 60 {
                let extra = length - 59
                guard pos + extra <= src.count else { return nil }
                length = 0
                for k in 0..<extra { length |= Int(src[pos + k]) << (8 * k) }
                pos += extra
            }
            length += 1
            guard pos + length <= src.count else { return nil }
            out.append(contentsOf: src[pos..<(pos + length)])
            pos += length
        default:
            var length: Int
            var offset: Int
            switch tag & 3 {
            case 1:
                length = ((tag >> 2) & 7) + 4
                guard pos < src.count else { return nil }
                offset = ((tag >> 5) << 8) | Int(src[pos])
                pos += 1
            case 2:
                length = (tag >> 2) + 1
                guard pos + 2 <= src.count else { return nil }
                offset = Int(src[pos]) | Int(src[pos + 1]) << 8
                pos += 2
            default:
                length = (tag >> 2) + 1
                guard pos + 4 <= src.count else { return nil }
                offset = Int(src[pos]) | Int(src[pos + 1]) << 8 | Int(src[pos + 2]) << 16 | Int(src[pos + 3]) << 24
                pos += 4
            }
            guard offset > 0, offset <= out.count else { return nil }
            let start = out.count - offset
            for k in 0..<length { out.append(out[start + k]) }
        }
    }
    return out.count == expected ? out : nil
}

// MARK: - ZIP (FreeCAD .FCStd, SketchUp 2021+ VFF)

/// A picture member of a ZIP file, the first of `names` the file holds, read by its central
/// directory (so no member is inflated but the one wanted). Members are stored or deflated.
private func zipPicture(of url: URL, names: [String], reason: String, classicReason: String? = nil) throws -> EmbeddedResult {
    let head = try FileHandle(forReadingFrom: url).readData(ofLength: 4)
    if head.count < 4 || [UInt8](head) != [0x50, 0x4b, 0x03, 0x04] {
        // a SketchUp file before 2021 starts with the UTF-16 text "SketchUp Model" (FF FE FF 0E), not a ZIP
        return .none(reason: classicReason ?? "not a ZIP file")
    }
    let zip = try ZipFile(url: url)
    for name in names {
        guard let bytes = try zip.member(named: name) else { continue }
        guard let found = pictureInside(Data(bytes)) else {
            return .none(reason: "\(name) holds no complete PNG or JPEG")
        }
        return .picture(data: found.data, kind: found.kind, note: "\(name) \(found.width)x\(found.height)")
    }
    return .none(reason: reason)
}

/// A read-only ZIP file: its central directory is found at the end, and a member is read by its
/// local header. Members are either stored (method 0) or raw deflate (method 8).
final class ZipFile {
    private let handle: FileHandle
    private let fileSize: UInt64
    private struct Member {
        let method: UInt16
        let compressed: UInt32
        let uncompressed: UInt32
        let localOffset: UInt32
    }
    private var members: [String: Member] = [:]

    /// the largest member read: a thumbnail is a few hundred kilobytes, so anything past this is not one
    private static let memberLimit: UInt32 = 32 << 20

    init(url: URL) throws {
        handle = try FileHandle(forReadingFrom: url)
        fileSize = UInt64(try handle.seekToEnd())
        // the end-of-central-directory record is within the last 64 KB plus its 22 bytes
        let tailStart = fileSize > 65_557 ? fileSize - 65_557 : 0
        let tail = [UInt8](try ZipFile.bytes(handle, at: tailStart, count: Int(fileSize - tailStart)))
        guard let eocd = (0..<max(0, tail.count - 21)).reversed().first(where: { le32(tail, $0) == 0x0605_4b50 }) else {
            throw EmbeddedPreviewError("not a ZIP file")
        }
        let count = Int(le16(tail, eocd + 10))
        let dirSize = Int(le32(tail, eocd + 12))
        let dirOffset = UInt64(le32(tail, eocd + 16))
        guard dirOffset + UInt64(dirSize) <= fileSize else { throw EmbeddedPreviewError("ZIP central directory is past the end") }
        let dir = try ZipFile.bytes(handle, at: dirOffset, count: dirSize)
        var at = 0
        for _ in 0..<count {
            guard at + 46 <= dir.count, le32(dir, at) == 0x0201_4b50 else { throw EmbeddedPreviewError("ZIP central directory is damaged") }
            let method = le16(dir, at + 10)
            let compressed = le32(dir, at + 20)
            let uncompressed = le32(dir, at + 24)
            let nameLength = Int(le16(dir, at + 28))
            let extraLength = Int(le16(dir, at + 30))
            let commentLength = Int(le16(dir, at + 32))
            let localOffset = le32(dir, at + 42)
            guard at + 46 + nameLength <= dir.count else { throw EmbeddedPreviewError("ZIP name is past the directory") }
            let name = String(decoding: dir[(at + 46)..<(at + 46 + nameLength)], as: UTF8.self)
            members[name] = Member(method: method, compressed: compressed, uncompressed: uncompressed, localOffset: localOffset)
            at += 46 + nameLength + extraLength + commentLength
        }
    }

    deinit { try? handle.close() }

    /// The bytes of member `name`, or nil when the ZIP has no such member. Throws when it is too big or damaged.
    func member(named name: String) throws -> [UInt8]? {
        guard let m = members[name] else { return nil }
        guard m.uncompressed <= ZipFile.memberLimit, m.compressed <= ZipFile.memberLimit else {
            throw EmbeddedPreviewError("\(name) is too big to be a thumbnail")
        }
        let local = try ZipFile.bytes(handle, at: UInt64(m.localOffset), count: 30)
        guard local.count == 30, le32(local, 0) == 0x0403_4b50 else { throw EmbeddedPreviewError("ZIP local header is damaged") }
        let skip = UInt64(le16(local, 26)) + UInt64(le16(local, 28)) + 30
        let data = try ZipFile.bytes(handle, at: UInt64(m.localOffset) + skip, count: Int(m.compressed))
        guard data.count == Int(m.compressed) else { throw EmbeddedPreviewError("\(name) is cut short in the file") }
        switch m.method {
        case 0:
            return data
        case 8:
            var out = [UInt8](repeating: 0, count: Int(m.uncompressed))
            let n = compression_decode_buffer(&out, out.count, data, data.count, nil, COMPRESSION_ZLIB)
            guard n == out.count else { throw EmbeddedPreviewError("\(name) does not inflate to its size") }
            return out
        default:
            throw EmbeddedPreviewError("\(name) uses compression method \(m.method), which is not read")
        }
    }

    private static func bytes(_ h: FileHandle, at offset: UInt64, count: Int) throws -> [UInt8] {
        try h.seek(toOffset: offset)
        return [UInt8](try h.read(upToCount: count) ?? Data())
    }
}
