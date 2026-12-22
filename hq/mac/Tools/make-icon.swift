// Draws the HQ icon into an .iconset folder: a dark rounded square (#12141A)
// holding a periwinkle (#8EA2FF) rounded tile with a dark "H".
// Usage: make-icon <path/HQ.iconset>
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func color(_ hex: UInt32) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}

func drawIcon(pixels: Int) -> CGImage? {
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    let unit = CGFloat(pixels) / 1024 // drawn on a 1024 grid
    context.scaleBy(x: unit, y: unit)
    let dark = color(0x12141A)

    // Outer square on Apple's icon grid: 824 wide, centred, with a soft shadow.
    let outer = CGRect(x: 100, y: 100, width: 824, height: 824)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -10), blur: 28, color: CGColor(gray: 0, alpha: 0.35))
    context.addPath(CGPath(roundedRect: outer, cornerWidth: 185, cornerHeight: 185, transform: nil))
    context.setFillColor(dark)
    context.fillPath()
    context.restoreGState()

    // Periwinkle tile.
    let tile = CGRect(x: 262, y: 262, width: 500, height: 500)
    context.addPath(CGPath(roundedRect: tile, cornerWidth: 112, cornerHeight: 112, transform: nil))
    context.setFillColor(color(0x8EA2FF))
    context.fillPath()

    // "H": two uprights and a bar.
    context.setFillColor(dark)
    let stem: CGFloat = 76, height: CGFloat = 280, gap: CGFloat = 132
    let left = tile.midX - gap / 2 - stem
    let bottom = tile.midY - height / 2
    for x in [left, tile.midX + gap / 2] {
        context.addPath(CGPath(roundedRect: CGRect(x: x, y: bottom, width: stem, height: height),
                               cornerWidth: 14, cornerHeight: 14, transform: nil))
    }
    context.addRect(CGRect(x: left + stem - 1, y: tile.midY - 33, width: gap + 2, height: 66))
    context.fillPath()
    return context.makeImage()
}

func writePNG(_ image: CGImage, to url: URL) -> Bool {
    guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { return false }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination)
}

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("usage: make-icon <path/HQ.iconset>\n".utf8))
    exit(2)
}
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let name = scale == 1 ? "icon_\(points)x\(points).png" : "icon_\(points)x\(points)@2x.png"
        guard let image = drawIcon(pixels: points * scale), writePNG(image, to: folder.appendingPathComponent(name)) else {
            FileHandle.standardError.write(Data("make-icon: could not write \(name)\n".utf8))
            exit(1)
        }
    }
}
