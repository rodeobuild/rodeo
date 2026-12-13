// The Space-bar preview for a CAD file: the picture its own program saved inside it, shown at its
// own pixel size. Data-based, so no web view and no temporary file. The thumbnail provider covers
// the same picture, so a file the thumbnail skips gets no preview either.

import Foundation
import QuickLookUI
import UniformTypeIdentifiers

@objc(RodeoPreviewProvider)
final class PreviewProvider: QLPreviewProvider {
    func providePreview(for request: QLFilePreviewRequest) async throws -> QLPreviewReply {
        guard let found = try embeddedPreview(of: request.fileURL),
              let image = cgImage(from: found.data) else {
            throw NSError(domain: "build.rodeo.quicklook", code: 1, userInfo: [NSLocalizedDescriptionKey: "No picture saved in this file"])
        }
        let size = CGSize(width: image.width, height: image.height)
        let type: UTType = found.kind == .png ? .png : .jpeg
        return QLPreviewReply(dataOfContentType: type, contentSize: size) { _ in
            found.data
        }
    }
}
