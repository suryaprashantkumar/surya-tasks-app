import AppKit

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a)
}

let outline = rgb(58, 34, 74)
let skin = rgb(255, 222, 196)
let hair = rgb(242, 116, 196)
let hairShade = rgb(214, 86, 170)
let shirt = rgb(77, 139, 255)
let joy = rgb(255, 212, 59)
let disgust = rgb(91, 209, 106)
let anger = rgb(255, 75, 62)

func oval(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> NSBezierPath {
    NSBezierPath(ovalIn: NSRect(x: x, y: y, width: w, height: h))
}

func fillStroke(_ path: NSBezierPath, _ fill: NSColor, line: CGFloat = 9) {
    fill.setFill()
    path.fill()
    outline.setStroke()
    path.lineWidth = line
    path.lineJoinStyle = .round
    path.lineCapStyle = .round
    path.stroke()
}

func draw(in size: CGFloat) {
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.scaleBy(x: size / 512, y: size / 512)

    // Background: app "headquarters" gradient with a warm glow.
    NSGradient(starting: rgb(46, 36, 104), ending: rgb(16, 12, 38))!
        .draw(in: NSRect(x: 0, y: 0, width: 512, height: 512), angle: -90)
    NSGradient(colors: [joy.withAlphaComponent(0.55), joy.withAlphaComponent(0)])!
        .draw(in: oval(66, 86, 380, 380), relativeCenterPosition: .zero)

    // Little glowing memory orbs.
    for (x, y, r, c) in [(70.0, 420.0, 16.0, shirt), (440.0, 440.0, 12.0, disgust), (448.0, 300.0, 10.0, anger), (60.0, 250.0, 9.0, rgb(176, 124, 255))] {
        NSGradient(colors: [NSColor.white, c, c.withAlphaComponent(0.2)])!
            .draw(in: oval(CGFloat(x) - CGFloat(r), CGFloat(y) - CGFloat(r), CGFloat(r) * 2, CGFloat(r) * 2), relativeCenterPosition: NSPoint(x: -0.3, y: 0.3))
    }

    // Body / shirt.
    let body = NSBezierPath()
    body.move(to: NSPoint(x: 150, y: -10))
    body.curve(to: NSPoint(x: 256, y: 168), controlPoint1: NSPoint(x: 150, y: 110), controlPoint2: NSPoint(x: 190, y: 168))
    body.curve(to: NSPoint(x: 362, y: -10), controlPoint1: NSPoint(x: 322, y: 168), controlPoint2: NSPoint(x: 362, y: 110))
    body.close()
    fillStroke(body, shirt)

    // Hair back (bob).
    let hairBack = NSBezierPath(roundedRect: NSRect(x: 128, y: 150, width: 256, height: 230), xRadius: 118, yRadius: 118)
    fillStroke(hairBack, hairShade)

    // Face.
    let face = oval(150, 168, 212, 200)
    fillStroke(face, skin)

    // Bangs.
    let bangs = NSBezierPath()
    bangs.move(to: NSPoint(x: 140, y: 290))
    bangs.curve(to: NSPoint(x: 256, y: 404), controlPoint1: NSPoint(x: 130, y: 370), controlPoint2: NSPoint(x: 190, y: 404))
    bangs.curve(to: NSPoint(x: 372, y: 290), controlPoint1: NSPoint(x: 322, y: 404), controlPoint2: NSPoint(x: 382, y: 370))
    bangs.curve(to: NSPoint(x: 296, y: 328), controlPoint1: NSPoint(x: 350, y: 316), controlPoint2: NSPoint(x: 322, y: 312))
    bangs.curve(to: NSPoint(x: 236, y: 318), controlPoint1: NSPoint(x: 276, y: 342), controlPoint2: NSPoint(x: 256, y: 318))
    bangs.curve(to: NSPoint(x: 140, y: 290), controlPoint1: NSPoint(x: 204, y: 318), controlPoint2: NSPoint(x: 166, y: 292))
    bangs.close()
    fillStroke(bangs, hair)

    // Hair shine.
    let shine = NSBezierPath()
    shine.move(to: NSPoint(x: 196, y: 372))
    shine.curve(to: NSPoint(x: 236, y: 388), controlPoint1: NSPoint(x: 206, y: 382), controlPoint2: NSPoint(x: 220, y: 388))
    NSColor.white.withAlphaComponent(0.7).setStroke()
    shine.lineWidth = 9
    shine.lineCapStyle = .round
    shine.stroke()

    // Hair clip (a little star in joy yellow).
    let star = NSBezierPath()
    let sc = NSPoint(x: 338, y: 352)
    for i in 0..<10 {
        let r: CGFloat = i % 2 == 0 ? 22 : 10
        let a = CGFloat(i) * .pi / 5 + .pi / 2
        let p = NSPoint(x: sc.x + r * cos(a), y: sc.y + r * sin(a))
        i == 0 ? star.move(to: p) : star.line(to: p)
    }
    star.close()
    fillStroke(star, joy, line: 6)

    // Eyes.
    for x in [206.0, 286.0] {
        let eye = oval(CGFloat(x), 234, 28, 36)
        outline.setFill()
        eye.fill()
        NSColor.white.setFill()
        oval(CGFloat(x) + 14, 254, 10, 10).fill()
        oval(CGFloat(x) + 6, 242, 5, 5).fill()
    }

    // Blush.
    rgb(255, 140, 160, 0.55).setFill()
    oval(180, 214, 34, 18).fill()
    oval(298, 214, 34, 18).fill()

    // Smile.
    let smile = NSBezierPath()
    smile.move(to: NSPoint(x: 240, y: 222))
    smile.curve(to: NSPoint(x: 272, y: 222), controlPoint1: NSPoint(x: 248, y: 206), controlPoint2: NSPoint(x: 264, y: 206))
    outline.setStroke()
    smile.lineWidth = 7
    smile.lineCapStyle = .round
    smile.stroke()

    // Checklist card, held up in front.
    let card = NSBezierPath(roundedRect: NSRect(x: 286, y: 40, width: 176, height: 196), xRadius: 22, yRadius: 22)
    var tilt = AffineTransform(translationByX: 374, byY: 138)
    tilt.rotate(byDegrees: -8)
    tilt.translate(x: -374, y: -138)
    card.transform(using: tilt)
    fillStroke(card, rgb(255, 252, 245))

    ctx.saveGState()
    let t = NSAffineTransform()
    t.translateX(by: 374, yBy: 138)
    t.rotate(byDegrees: -8)
    t.translateX(by: -374, yBy: -138)
    t.concat()
    let rows: [(CGFloat, NSColor?, Bool)] = [(186, disgust, true), (136, joy, true), (86, nil, false)]
    for (y, color, checked) in rows {
        let box = NSBezierPath(roundedRect: NSRect(x: 308, y: y - 16, width: 32, height: 32), xRadius: 8, yRadius: 8)
        fillStroke(box, color ?? .white, line: 6)
        if checked {
            let tick = NSBezierPath()
            tick.move(to: NSPoint(x: 315, y: y))
            tick.line(to: NSPoint(x: 323, y: y - 8))
            tick.line(to: NSPoint(x: 336, y: y + 9))
            outline.setStroke()
            tick.lineWidth = 6
            tick.lineCapStyle = .round
            tick.lineJoinStyle = .round
            tick.stroke()
        }
        let lineBar = NSBezierPath(roundedRect: NSRect(x: 352, y: y - 6, width: checked ? 88 : 70, height: 12), xRadius: 6, yRadius: 6)
        rgb(205, 198, 225).setFill()
        lineBar.fill()
    }
    ctx.restoreGState()

    // Pencil in hand, drawn over the card.
    ctx.saveGState()
    let p = NSAffineTransform()
    p.translateX(by: 196, yBy: 4)
    p.rotate(byDegrees: 36)
    p.concat()
    let pencilBody = NSBezierPath(roundedRect: NSRect(x: 0, y: -13, width: 120, height: 26), xRadius: 5, yRadius: 5)
    fillStroke(pencilBody, joy, line: 7)
    let eraser = NSBezierPath(roundedRect: NSRect(x: -26, y: -13, width: 30, height: 26), xRadius: 9, yRadius: 9)
    fillStroke(eraser, rgb(255, 150, 190), line: 7)
    let tip = NSBezierPath()
    tip.move(to: NSPoint(x: 120, y: -13))
    tip.line(to: NSPoint(x: 152, y: 0))
    tip.line(to: NSPoint(x: 120, y: 13))
    tip.close()
    fillStroke(tip, rgb(255, 226, 180), line: 7)
    outline.setFill()
    let lead = NSBezierPath()
    lead.move(to: NSPoint(x: 140, y: -5))
    lead.line(to: NSPoint(x: 152, y: 0))
    lead.line(to: NSPoint(x: 140, y: 5))
    lead.close()
    lead.fill()
    ctx.restoreGState()

    // Hand gripping the pencil.
    fillStroke(oval(226, 26, 54, 50), skin)
}

let outDir = CommandLine.arguments[1]
for size in [180, 192, 512] {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                               bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    draw(in: CGFloat(size))
    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(outDir)/icon-\(size).png"))
}
