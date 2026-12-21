/// Things drawn on a page: brush strokes, typed text, a signature and a watermark.
/// Positions and sizes are fractions of the page, so the same mark looks the same
/// on the small copy shown while editing and on the full-size page that is saved.
library;

import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:image/image.dart' as img;

/// One thing drawn on a page.
abstract class Mark {
  const Mark();
  void paint(ui.Canvas canvas, ui.Size page);
}

/// A freehand line. Points are fractions of the page's width and height; [width] is a fraction of the page's width.
class StrokeMark extends Mark {
  const StrokeMark(this.points, this.color, this.width);
  final List<ui.Offset> points;
  final ui.Color color;
  final double width;

  @override
  void paint(ui.Canvas canvas, ui.Size page) {
    if (points.isEmpty) return;
    final paint = ui.Paint()
      ..color = color
      ..strokeWidth = width * page.width
      ..strokeCap = ui.StrokeCap.round
      ..strokeJoin = ui.StrokeJoin.round
      ..style = ui.PaintingStyle.stroke;
    ui.Offset at(ui.Offset p) => ui.Offset(p.dx * page.width, p.dy * page.height);
    if (points.length == 1) {
      canvas.drawCircle(at(points.first), width * page.width / 2, paint..style = ui.PaintingStyle.fill);
      return;
    }
    final path = ui.Path()..moveTo(at(points.first).dx, at(points.first).dy);
    for (var i = 1; i < points.length; i++) {
      final a = at(points[i - 1]), b = at(points[i]);
      path.quadraticBezierTo(a.dx, a.dy, (a.dx + b.dx) / 2, (a.dy + b.dy) / 2);
    }
    path.lineTo(at(points.last).dx, at(points.last).dy);
    canvas.drawPath(path, paint);
  }
}

bool _rtl(String text) => RegExp(r'[\u0590-\u08FF]').hasMatch(text);

TextPainter _writer(String text, double size, ui.Color color, {bool bold = false, double? maxWidth}) {
  final painter = TextPainter(
    text: TextSpan(text: text, style: TextStyle(fontSize: size, color: color, fontWeight: bold ? FontWeight.w700 : FontWeight.w500, height: 1.15)),
    textDirection: _rtl(text) ? ui.TextDirection.rtl : ui.TextDirection.ltr,
    textAlign: ui.TextAlign.center,
  );
  painter.layout(maxWidth: maxWidth ?? double.infinity);
  return painter;
}

/// Typed text. [center] is the middle of the text as fractions of the page; [size] is the letter height as a fraction of the page's width.
class TextMark extends Mark {
  const TextMark(this.text, this.center, this.size, this.color, {this.bold = false});
  final String text;
  final ui.Offset center;
  final double size;
  final ui.Color color;
  final bool bold;

  @override
  void paint(ui.Canvas canvas, ui.Size page) {
    if (text.trim().isEmpty) return;
    final painter = _writer(text, size * page.width, color, bold: bold, maxWidth: page.width * 0.94);
    painter.paint(canvas, ui.Offset(center.dx * page.width - painter.width / 2, center.dy * page.height - painter.height / 2));
  }
}

/// A signature kept as lines, so it stays sharp at any size. [strokes] are drawn in a box of [aspect] (width over height); every point is a fraction of that box.
class SignMark extends Mark {
  const SignMark(this.strokes, this.aspect, this.center, this.width, this.color);
  final List<List<ui.Offset>> strokes;
  final double aspect;
  final ui.Offset center;

  /// Width of the signature as a fraction of the page's width.
  final double width;
  final ui.Color color;

  ui.Size boxOn(ui.Size page) => ui.Size(width * page.width, width * page.width / aspect);

  @override
  void paint(ui.Canvas canvas, ui.Size page) {
    final box = boxOn(page);
    final origin = ui.Offset(center.dx * page.width - box.width / 2, center.dy * page.height - box.height / 2);
    final paint = ui.Paint()
      ..color = color
      ..strokeWidth = box.width * 0.012
      ..strokeCap = ui.StrokeCap.round
      ..strokeJoin = ui.StrokeJoin.round
      ..style = ui.PaintingStyle.stroke;
    ui.Offset at(ui.Offset p) => origin + ui.Offset(p.dx * box.width, p.dy * box.height);
    for (final line in strokes) {
      if (line.isEmpty) continue;
      if (line.length == 1) {
        canvas.drawCircle(at(line.first), paint.strokeWidth / 2, paint..style = ui.PaintingStyle.fill);
        paint.style = ui.PaintingStyle.stroke;
        continue;
      }
      final path = ui.Path()..moveTo(at(line.first).dx, at(line.first).dy);
      for (var i = 1; i < line.length; i++) {
        final a = at(line[i - 1]), b = at(line[i]);
        path.quadraticBezierTo(a.dx, a.dy, (a.dx + b.dx) / 2, (a.dy + b.dy) / 2);
      }
      path.lineTo(at(line.last).dx, at(line.last).dy);
      canvas.drawPath(path, paint);
    }
  }
}

/// Faint text across the page: once on the diagonal, or repeated all over it.
class WatermarkMark extends Mark {
  const WatermarkMark(this.text, this.opacity, this.size, {this.repeat = false});
  final String text;

  /// 0 to 1.
  final double opacity;

  /// Letter height as a fraction of the page's width.
  final double size;
  final bool repeat;

  @override
  void paint(ui.Canvas canvas, ui.Size page) {
    if (text.trim().isEmpty) return;
    final painter = _writer(text, size * page.width, const ui.Color(0xFF444444).withValues(alpha: opacity), bold: true);
    canvas.save();
    canvas.clipRect(ui.Offset.zero & page);
    if (!repeat) {
      canvas.translate(page.width / 2, page.height / 2);
      canvas.rotate(-0.6);
      painter.paint(canvas, ui.Offset(-painter.width / 2, -painter.height / 2));
    } else {
      canvas.translate(page.width / 2, page.height / 2);
      canvas.rotate(-0.5);
      final stepX = painter.width * 1.5, stepY = painter.height * 3.2;
      final reach = page.longestSide;
      var row = 0;
      for (var y = -reach; y < reach; y += stepY, row++) {
        for (var x = -reach + (row.isEven ? 0 : stepX / 2); x < reach; x += stepX) {
          painter.paint(canvas, ui.Offset(x, y));
        }
      }
    }
    canvas.restore();
  }
}

/// A page with marks put on it, at its own size, as a JPEG.
Future<Uint8List> stampMarks(Uint8List page, List<Mark> marks) async {
  if (marks.isEmpty) return page;
  final codec = await ui.instantiateImageCodec(page);
  final base = (await codec.getNextFrame()).image;
  final size = ui.Size(base.width.toDouble(), base.height.toDouble());
  final recorder = ui.PictureRecorder();
  final canvas = ui.Canvas(recorder);
  canvas.drawImage(base, ui.Offset.zero, ui.Paint());
  for (final mark in marks) {
    mark.paint(canvas, size);
  }
  final drawn = await recorder.endRecording().toImage(base.width, base.height);
  final raw = (await drawn.toByteData(format: ui.ImageByteFormat.rawRgba))!;
  base.dispose();
  drawn.dispose();
  return compute(_jpeg, (raw.buffer.asUint8List(), base.width, base.height));
}

Uint8List _jpeg((Uint8List, int, int) job) {
  final (rgba, w, h) = job;
  final photo = img.Image.fromBytes(width: w, height: h, bytes: rgba.buffer, numChannels: 4, order: img.ChannelOrder.rgba);
  return img.encodeJpg(photo.convert(numChannels: 3), quality: 92);
}

/// Paints over marks with the colour of the paper beside them. [strokes] are the places to clean: points as fractions of the page, width as a fraction of the page's width.
Uint8List eraseMarks((Uint8List, List<List<ui.Offset>>, double) job) {
  final (bytes, strokes, width) = job;
  final photo = img.decodeImage(bytes)!.convert(format: img.Format.uint8, numChannels: 3);
  final w = photo.width, h = photo.height;
  final radius = (width * w / 2).clamp(3.0, w / 3.0);

  // Where to paint: every point of every stroke, joined by steps no bigger than half the brush.
  final mask = Uint8List(w * h);
  void dot(double cx, double cy) {
    final r = radius.ceil();
    for (var y = (cy - r).floor().clamp(0, h - 1); y <= (cy + r).ceil().clamp(0, h - 1); y++) {
      for (var x = (cx - r).floor().clamp(0, w - 1); x <= (cx + r).ceil().clamp(0, w - 1); x++) {
        final dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= radius * radius) mask[y * w + x] = 1;
      }
    }
  }

  for (final line in strokes) {
    for (var i = 0; i < line.length; i++) {
      final a = ui.Offset(line[i].dx * w, line[i].dy * h);
      if (i == 0) {
        dot(a.dx, a.dy);
        continue;
      }
      final from = ui.Offset(line[i - 1].dx * w, line[i - 1].dy * h);
      final steps = ((a - from).distance / (radius / 2)).ceil().clamp(1, 4000);
      for (var s = 1; s <= steps; s++) {
        final p = ui.Offset.lerp(from, a, s / steps)!;
        dot(p.dx, p.dy);
      }
    }
  }

  // The paper colour near each painted point: the lightest, smoothed value of the pixels just outside the painted area.
  const cell = 16;
  final gw = (w / cell).ceil(), gh = (h / cell).ceil();
  final sums = List<double>.filled(gw * gh * 4, 0);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      if (mask[y * w + x] == 1) continue;
      final p = photo.getPixel(x, y);
      final i = ((y ~/ cell) * gw + (x ~/ cell)) * 4;
      // Writing is darker than paper, so only the light half of what is nearby counts.
      final light = p.r + p.g + p.b;
      if (light < sums[i + 3] * 0.9) continue;
      if (light > sums[i + 3]) {
        sums[i] = p.r.toDouble();
        sums[i + 1] = p.g.toDouble();
        sums[i + 2] = p.b.toDouble();
        sums[i + 3] = light.toDouble();
      }
    }
  }
  List<double> paperAt(int x, int y) {
    final cx = x ~/ cell, cy = y ~/ cell;
    var best = [0.0, 0.0, 0.0], bestLight = -1.0, bestDist = 1 << 30;
    for (var reach = 1; reach <= 6 && bestLight < 0; reach++) {
      for (var j = cy - reach; j <= cy + reach; j++) {
        for (var i = cx - reach; i <= cx + reach; i++) {
          if (j < 0 || i < 0 || j >= gh || i >= gw) continue;
          final k = (j * gw + i) * 4;
          if (sums[k + 3] <= 0) continue;
          final d = (j - cy) * (j - cy) + (i - cx) * (i - cx);
          if (d < bestDist) {
            bestDist = d;
            bestLight = sums[k + 3];
            best = [sums[k], sums[k + 1], sums[k + 2]];
          }
        }
      }
    }
    return bestLight < 0 ? [255, 255, 255] : best;
  }

  // Soft edge: pixels near the border of the painted area are mixed with what was there.
  final soft = Float32List(w * h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      if (mask[y * w + x] == 1) soft[y * w + x] = 1;
    }
  }
  for (var round = 0; round < 2; round++) {
    final next = Float32List.fromList(soft);
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        final i = y * w + x;
        next[i] = (soft[i] * 4 + soft[i - 1] + soft[i + 1] + soft[i - w] + soft[i + w]) / 8;
      }
    }
    soft.setAll(0, next);
  }
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      final k = soft[y * w + x];
      if (k <= 0.01) continue;
      final paper = paperAt(x, y);
      final p = photo.getPixel(x, y);
      p
        ..r = (p.r + (paper[0] - p.r) * k).round().clamp(0, 255)
        ..g = (p.g + (paper[1] - p.g) * k).round().clamp(0, 255)
        ..b = (p.b + (paper[2] - p.b) * k).round().clamp(0, 255);
    }
  }
  return img.encodeJpg(photo, quality: 92);
}
