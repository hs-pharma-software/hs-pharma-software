/// Passport photo editing, all on the phone: a new background and a few
/// enhancements. The photo is never sent anywhere to be edited.
library;

import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:google_mlkit_selfie_segmentation/google_mlkit_selfie_segmentation.dart';
import 'package:image/image.dart' as img;
import 'package:path_provider/path_provider.dart';

/// How sure the model is, for every point of a grid laid over the photo, that
/// the point is the person.
class PersonMask {
  const PersonMask(this.width, this.height, this.values);
  final int width;
  final int height;
  final List<double> values;

  /// The value at a place given as fractions of the width and height, blended
  /// from the four nearest grid points so the edge stays smooth.
  double at(double x, double y) {
    final px = (x * width - 0.5).clamp(0.0, width - 1.0);
    final py = (y * height - 0.5).clamp(0.0, height - 1.0);
    final x0 = px.floor(), y0 = py.floor();
    final x1 = x0 + 1 < width ? x0 + 1 : x0, y1 = y0 + 1 < height ? y0 + 1 : y0;
    final fx = px - x0, fy = py - y0;
    final top = values[y0 * width + x0] * (1 - fx) + values[y0 * width + x1] * fx;
    final bottom = values[y1 * width + x0] * (1 - fx) + values[y1 * width + x1] * fx;
    return top * (1 - fy) + bottom * fy;
  }
}

class PhotoEdit {
  const PhotoEdit({this.background, this.auto = false, this.sharpen = false, this.brightness = 0, this.contrast = 0});

  /// 0xRRGGBB to put behind the person, or null to keep the photo's own.
  final int? background;

  /// Stretches a flat or dim photo to use the full range of light.
  final bool auto;
  final bool sharpen;

  /// Both run from -1 to 1.
  final double brightness;
  final double contrast;

  bool get changesNothing => background == null && !auto && !sharpen && brightness == 0 && contrast == 0;
}

/// Turns the picture upright and no larger than a print needs.
Uint8List preparePhoto(Uint8List bytes) => shrinkPicture((bytes, 1200));

/// The picture upright, as a JPEG with its longer side at most this many dots.
Uint8List shrinkPicture((Uint8List, int) job) {
  final (bytes, most) = job;
  final decoded = img.decodeImage(bytes);
  if (decoded == null) throw const FormatException('Not a picture');
  var photo = img.bakeOrientation(decoded);
  if (photo.width > most || photo.height > most) {
    photo = img.copyResize(photo, width: photo.width >= photo.height ? most : null, height: photo.height > photo.width ? most : null, interpolation: img.Interpolation.average);
  }
  return img.encodeJpg(photo, quality: 94);
}

/// Finds the person in a prepared photo, with Google's on-device model.
Future<PersonMask?> findPerson(Uint8List prepared) async {
  final file = File('${(await getTemporaryDirectory()).path}/printley-person.jpg');
  await file.writeAsBytes(prepared, flush: true);
  final segmenter = SelfieSegmenter(mode: SegmenterMode.single, enableRawSizeMask: true);
  try {
    final mask = await segmenter.processImage(InputImage.fromFilePath(file.path));
    return mask == null ? null : PersonMask(mask.width, mask.height, mask.confidences);
  } finally {
    await segmenter.close();
    if (await file.exists()) await file.delete();
  }
}

/// The edited photo as a JPEG. Slow enough to run off the screen's thread.
Future<Uint8List> editPhoto(Uint8List prepared, PersonMask? mask, PhotoEdit edit) =>
    edit.changesNothing ? Future.value(prepared) : compute(renderPhoto, (prepared, mask, edit));

Uint8List renderPhoto((Uint8List, PersonMask?, PhotoEdit) job) {
  final (bytes, mask, edit) = job;
  final photo = img.decodeImage(bytes)!.convert(format: img.Format.uint8, numChannels: 3);
  return img.encodeJpg(adjustPhoto(photo, mask, edit), quality: 94);
}

/// Applies the changes to an 8-bit colour picture.
img.Image adjustPhoto(img.Image photo, PersonMask? mask, PhotoEdit edit) {
  if (edit.sharpen) photo = img.convolution(photo, filter: [0, -0.35, 0, -0.35, 2.4, -0.35, 0, -0.35, 0]);

  var low = 0.0, high = 255.0;
  if (edit.auto) {
    // The darkest and lightest half percent are ignored, so one glint or
    // shadow doesn't decide the whole picture.
    final counts = List.filled(256, 0);
    for (final p in photo) {
      counts[(0.299 * p.r + 0.587 * p.g + 0.114 * p.b).round().clamp(0, 255)]++;
    }
    final skip = photo.width * photo.height ~/ 200;
    var seen = 0, i = 0;
    while (i < 255 && seen + counts[i] <= skip) {
      seen += counts[i++];
    }
    low = i.toDouble();
    seen = 0;
    i = 255;
    while (i > 0 && seen + counts[i] <= skip) {
      seen += counts[i--];
    }
    // A picture that is nearly one shade is left alone rather than blown out.
    if (i - low >= 60) {
      high = i.toDouble();
    } else {
      low = 0;
    }
  }

  final gain = 1 + edit.contrast * 0.5;
  final lift = edit.brightness * 70;
  final tone = List<int>.generate(256, (v) {
    var out = (v - low) * 255 / (high - low);
    out = (out - 128) * gain + 128 + lift;
    return out.round().clamp(0, 255);
  });

  final colour = edit.background;
  final red = ((colour ?? 0) >> 16) & 255, green = ((colour ?? 0) >> 8) & 255, blue = (colour ?? 0) & 255;
  for (final p in photo) {
    var r = tone[p.r.toInt()].toDouble(), g = tone[p.g.toInt()].toDouble(), b = tone[p.b.toInt()].toDouble();
    if (colour != null && mask != null) {
      // Below 0.35 is background, above 0.75 is person, between is the soft edge.
      final sure = ((mask.at((p.x + 0.5) / photo.width, (p.y + 0.5) / photo.height) - 0.35) / 0.4).clamp(0.0, 1.0);
      final keep = sure * sure * (3 - 2 * sure);
      r = r * keep + red * (1 - keep);
      g = g * keep + green * (1 - keep);
      b = b * keep + blue * (1 - keep);
    }
    p
      ..r = r.round()
      ..g = g.round()
      ..b = b.round();
  }
  return photo;
}
