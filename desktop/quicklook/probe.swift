// probe: prints, for each path given, the kind, pixel size and byte count of the picture the file
// saved inside itself (EmbeddedPreview.swift), or "none" and why. Built from the same extractor as
// the Quick Look extensions, so it is how the extractor is tested without a Mac app.
//
//   probe [-o folder] file...
//
// With -o, each picture is also written to that folder as n-kind.png or n-kind.jpg, where n is the
// file's position in the argument list (names of the files are never written). Built by
// desktop/scripts/quicklook.sh.

import Foundation
import ImageIO

/// The pixel size of PNG or JPEG bytes, by ImageIO; nil when it cannot read them.
func pixelSize(of data: Data) -> (Int, Int)? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = props[kCGImagePropertyPixelWidth] as? Int,
          let h = props[kCGImagePropertyPixelHeight] as? Int else { return nil }
    return (w, h)
}

@main
enum Probe {
    static func main() {
        var outFolder: URL?
        var paths: [String] = []
        var args = CommandLine.arguments.dropFirst()
        while let arg = args.first {
            args = args.dropFirst()
            if arg == "-o", let folder = args.first {
                args = args.dropFirst()
                outFolder = URL(fileURLWithPath: folder, isDirectory: true)
            } else {
                paths.append(arg)
            }
        }
        if paths.isEmpty {
            FileHandle.standardError.write("usage: probe [-o folder] file...\n".data(using: .utf8)!)
            exit(2)
        }
        if let outFolder {
            try? FileManager.default.createDirectory(at: outFolder, withIntermediateDirectories: true)
        }

        var failures = 0
        for (n, path) in paths.enumerated() {
            let url = URL(fileURLWithPath: path)
            do {
                switch try findEmbeddedPreview(of: url) {
                case .picture(let data, let kind, let note):
                    let size = pixelSize(of: data).map { "\($0.0)x\($0.1)" } ?? "size unknown"
                    print("\(n + 1)\t\(kind.rawValue)\t\(size)\t\(data.count) bytes\t\(note)")
                    if let outFolder {
                        let ext = kind == .png ? "png" : "jpg"
                        try data.write(to: outFolder.appending(path: "\(n + 1)-\(kind.rawValue).\(ext)"))
                    }
                case .none(let reason):
                    print("\(n + 1)\tnone\t\(reason)")
                }
            } catch {
                failures += 1
                print("\(n + 1)\terror\t\(error)")
            }
        }
        exit(failures == 0 ? 0 : 1)
    }
}
