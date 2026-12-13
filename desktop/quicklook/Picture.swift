// Decodes the picture the extractor found (PNG or JPEG bytes) with ImageIO, for both extensions.

import Foundation
import ImageIO

/// The picture as a CGImage, decoded by ImageIO (PNG or JPEG bytes from the extractor).
func cgImage(from data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}
