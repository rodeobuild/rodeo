// The Finder thumbnail for a CAD file: the picture its own program saved inside it (see
// EmbeddedPreview.swift), scaled to fit the size Finder asks for. A file with no usable picture
// gets no reply, so Finder shows its generic icon.

import CoreGraphics
import Foundation
import ImageIO
import QuickLookThumbnailing

@objc(RodeoThumbnailProvider)
final class ThumbnailProvider: QLThumbnailProvider {
    override func provideThumbnail(for request: QLFileThumbnailRequest, _ handler: @escaping (QLThumbnailReply?, Error?) -> Void) {
        do {
            guard let found = try embeddedPreview(of: request.fileURL),
                  let image = cgImage(from: found.data) else {
                handler(nil, nil)
                return
            }
            // a 1 by 1 picture is a blank placeholder some files hold: the icon is better than a dot
            guard image.width > 2, image.height > 2 else {
                handler(nil, nil)
                return
            }
            let aspect = CGFloat(image.width) / CGFloat(image.height)
            let box = request.maximumSize
            var size = box
            if aspect > box.width / box.height {
                size.height = box.width / aspect
            } else {
                size.width = box.height * aspect
            }
            let reply = QLThumbnailReply(contextSize: size) { context -> Bool in
                context.draw(image, in: CGRect(origin: .zero, size: size))
                return true
            }
            handler(reply, nil)
        } catch {
            handler(nil, error)
        }
    }
}
