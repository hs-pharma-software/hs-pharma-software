/// Makes any picture clearer to print, and turns pictures into a PDF. All on the
/// phone: nothing is sent anywhere.
library;

import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'main.dart';
import 'pages.dart';
import 'photo.dart';
import 'shelf.dart';
import 'store.dart';
import 'tools.dart';
import 'words.dart';

enum PictureFilter {
  original('Original'),
  auto('Auto enhance'),
  cleanPaper('White paper'),
  clearText('Clear text'),
  magic('Magic colour'),
  sharpen('Sharpen'),
  grey('Grey'),
  blackWhite('Black & white'),
  lighten('Lighten'),
  vivid('Vivid colour'),
  warm('Warm'),
  cool('Cool'),
  sepia('Sepia'),
  receipt('Receipt');

  const PictureFilter(this.label);
  final String label;
}

class PictureEdit {
  const PictureEdit({this.filter = PictureFilter.auto, this.turns = 0, this.brightness = 0, this.contrast = 0, this.intensity = 1});
  final PictureFilter filter;

  /// How strongly the filter is put on: 0 leaves the picture as it was, 1 is the full filter.
  final double intensity;

  /// Quarter turns to the right.
  final int turns;

  /// Both run from -1 to 1.
  final double brightness;
  final double contrast;
}

/// The colour of the bare paper in each part of the picture (red, green, blue),
/// so that shadows and tints can be evened out. Read from a small copy, taking
/// the lightest point nearby so that writing doesn't count as shadow.
List<PersonMask> _paper(img.Image photo) {
  final small = img.copyResize(photo, width: max(8, photo.width ~/ 24), interpolation: img.Interpolation.average);
  final w = small.width, h = small.height;
  List<double> around(List<double> from, int reach, double Function(Iterable<double>) pick) => [
        for (var y = 0; y < h; y++)
          for (var x = 0; x < w; x++)
            pick([
              for (var j = max(0, y - reach); j <= min(h - 1, y + reach); j++)
                for (var i = max(0, x - reach); i <= min(w - 1, x + reach); i++) from[j * w + i],
            ]),
      ];
  PersonMask channel(List<double> values) {
    final lightest = around(values, 1, (v) => v.reduce(max));
    final smooth = around(lightest, 1, (v) => v.reduce((a, b) => a + b) / v.length);
    return PersonMask(w, h, [for (final v in smooth) max(v, 40)]);
  }

  return [
    channel([for (final p in small) p.r.toDouble()]),
    channel([for (final p in small) p.g.toDouble()]),
    channel([for (final p in small) p.b.toDouble()]),
  ];
}

/// The edited picture as a JPEG. Slow enough to run off the screen's thread.
Uint8List renderPicture((Uint8List, PictureEdit) job) {
  final (bytes, edit) = job;
  var photo = img.decodeImage(bytes)!.convert(format: img.Format.uint8, numChannels: 3);
  if (edit.turns % 4 != 0) photo = img.copyRotate(photo, angle: 90 * (edit.turns % 4));

  final filter = edit.filter;
  if (filter == PictureFilter.cleanPaper || filter == PictureFilter.clearText || filter == PictureFilter.magic || filter == PictureFilter.blackWhite || filter == PictureFilter.receipt) {
    final paper = _paper(photo);
    for (final p in photo) {
      final x = (p.x + 0.5) / photo.width, y = (p.y + 0.5) / photo.height;
      var r = p.r * 255 / paper[0].at(x, y), g = p.g * 255 / paper[1].at(x, y), b = p.b * 255 / paper[2].at(x, y);
      if (filter == PictureFilter.clearText) {
        // Writing goes to black and nearly-white goes to white.
        r = g = b = (0.299 * r + 0.587 * g + 0.114 * b - 100) * 255 / 105;
      } else if (filter == PictureFilter.blackWhite) {
        // Only black and white, with a short soft edge so letters are not jagged.
        r = g = b = (0.299 * r + 0.587 * g + 0.114 * b - 150) * 255 / 40;
      } else if (filter == PictureFilter.receipt) {
        // Thin or faded print (a till receipt): darker than Clear text, so the grey print turns black.
        r = g = b = (0.299 * r + 0.587 * g + 0.114 * b - 175) * 255 / 55;
      } else {
        // A touch of contrast, so faint print stands out from the paper.
        final low = filter == PictureFilter.magic ? 55 : 35, span = filter == PictureFilter.magic ? 165 : 195;
        r = (r - low) * 255 / span;
        g = (g - low) * 255 / span;
        b = (b - low) * 255 / span;
      }
      p
        ..r = r.round().clamp(0, 255)
        ..g = g.round().clamp(0, 255)
        ..b = b.round().clamp(0, 255);
    }
  } else if (filter == PictureFilter.grey) {
    photo = img.grayscale(photo);
  } else if (filter == PictureFilter.lighten || filter == PictureFilter.vivid || filter == PictureFilter.warm || filter == PictureFilter.cool || filter == PictureFilter.sepia) {
    for (final p in photo) {
      var r = p.r.toDouble(), g = p.g.toDouble(), b = p.b.toDouble();
      switch (filter) {
        case PictureFilter.lighten:
          // Lifts shadows most and leaves the lightest parts alone.
          r = 255 * pow(r / 255, 0.62).toDouble();
          g = 255 * pow(g / 255, 0.62).toDouble();
          b = 255 * pow(b / 255, 0.62).toDouble();
        case PictureFilter.vivid:
          final l = 0.299 * r + 0.587 * g + 0.114 * b;
          r = (l + (r - l) * 1.55 - 128) * 1.08 + 128;
          g = (l + (g - l) * 1.55 - 128) * 1.08 + 128;
          b = (l + (b - l) * 1.55 - 128) * 1.08 + 128;
        case PictureFilter.warm:
          r *= 1.1;
          g *= 1.02;
          b *= 0.88;
        case PictureFilter.cool:
          r *= 0.9;
          g *= 1.0;
          b *= 1.1;
        default:
          final nr = 0.393 * r + 0.769 * g + 0.189 * b, ng = 0.349 * r + 0.686 * g + 0.168 * b, nb = 0.272 * r + 0.534 * g + 0.131 * b;
          r = nr;
          g = ng;
          b = nb;
      }
      p
        ..r = r.round().clamp(0, 255)
        ..g = g.round().clamp(0, 255)
        ..b = b.round().clamp(0, 255);
    }
  }

  final adjust = PhotoEdit(auto: filter == PictureFilter.auto || filter == PictureFilter.grey, sharpen: filter == PictureFilter.auto || filter == PictureFilter.clearText || filter == PictureFilter.magic || filter == PictureFilter.sharpen || filter == PictureFilter.receipt, brightness: edit.brightness, contrast: edit.contrast);
  photo = adjustPhoto(photo, null, adjust);
  // A lighter filter: mix the filtered picture with the same picture before the filter (brightness and contrast stay as set).
  final amount = edit.intensity.clamp(0.0, 1.0);
  if (amount < 1 && filter != PictureFilter.original) {
    var plain = img.decodeImage(bytes)!.convert(format: img.Format.uint8, numChannels: 3);
    if (edit.turns % 4 != 0) plain = img.copyRotate(plain, angle: 90 * (edit.turns % 4));
    plain = adjustPhoto(plain, null, PhotoEdit(brightness: edit.brightness, contrast: edit.contrast));
    for (final p in photo) {
      final q = plain.getPixel(p.x, p.y);
      p
        ..r = (q.r + (p.r - q.r) * amount).round().clamp(0, 255)
        ..g = (q.g + (p.g - q.g) * amount).round().clamp(0, 255)
        ..b = (q.b + (p.b - q.b) * amount).round().clamp(0, 255);
    }
  }
  return img.encodeJpg(photo, quality: 90);
}

class _Picture {
  _Picture(this.full, this.small);

  /// For the PDF, and a lighter copy to show while choosing.
  final Uint8List full;
  final Uint8List small;
  int turns = 0;
}

const _most = 20;

/// Pick pictures, choose how they should look, and get one PDF.
class EnhanceScreen extends StatefulWidget {
  const EnhanceScreen({super.key, required this.api, required this.store, required this.shelf, this.shop = false});
  final Api api;
  final Store store;
  final Shelf shelf;
  final bool shop;

  @override
  State<EnhanceScreen> createState() => _EnhanceScreenState();
}

class _EnhanceScreenState extends State<EnhanceScreen> {
  final _pictures = <_Picture>[];
  int _at = 0;
  PictureFilter _filter = PictureFilter.auto;
  double _brightness = 0;
  double _contrast = 0;
  double _intensity = 1;
  Uint8List? _shown;
  bool _editing = false;
  bool _busy = false;
  int _editNo = 0;

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t(message))));
  }

  PictureEdit _edit(_Picture p) => PictureEdit(filter: _filter, turns: p.turns, brightness: _brightness, contrast: _contrast, intensity: _intensity);

  Future<void> _add(ImageSource source) async {
    try {
      final picker = ImagePicker();
      final picked = source == ImageSource.camera
          ? [await picker.pickImage(source: source, maxWidth: 2000, maxHeight: 2000, imageQuality: 92)].nonNulls.toList()
          : await picker.pickMultiImage(maxWidth: 2000, maxHeight: 2000, imageQuality: 92);
      if (picked.isEmpty || !mounted) return;
      if (_pictures.length + picked.length > _most) _say('Up to 20 pictures in one PDF.');
      setState(() => _editing = true);
      final first = _pictures.length;
      for (final file in picked.take(_most - _pictures.length)) {
        final full = await compute(shrinkPicture, (await file.readAsBytes(), 2000));
        final small = await compute(shrinkPicture, (full, 800));
        if (!mounted) return;
        _pictures.add(_Picture(full, small));
      }
      if (first < _pictures.length) _at = first;
    } catch (_) {
      _say('That did not work. Please try again.');
    }
    if (mounted) await _redraw();
  }

  /// Redraws the picture on screen. A slower, older redraw is ignored.
  Future<void> _redraw() async {
    final mine = ++_editNo;
    if (_pictures.isEmpty) {
      setState(() {
        _shown = null;
        _editing = false;
      });
      return;
    }
    setState(() => _editing = true);
    final picture = _pictures[_at];
    try {
      final drawn = await compute(renderPicture, (picture.small, _edit(picture)));
      if (mine != _editNo || !mounted) return;
      _shown = drawn;
    } catch (_) {
      if (mine == _editNo) _say('That did not work. Please try again.');
    }
    if (mine == _editNo && mounted) setState(() => _editing = false);
  }

  void _change(VoidCallback change) {
    setState(change);
    _redraw();
  }

  Future<void> _make() async {
    setState(() => _busy = true);
    try {
      final done = [for (final p in _pictures) await compute(renderPicture, (p.full, _edit(p)))];
      final bytes = await picturesPdf(done);
      if (!mounted) return;
      setState(() => _busy = false);
      await finishFile(context, widget.api, widget.store, widget.shelf, '${stamp('Pictures')}.pdf', bytes, shop: widget.shop);
    } catch (_) {
      _say('That did not work. Please try again.');
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _slider(String label, double value, ValueChanged<double> move) => Row(children: [
        SizedBox(width: 96, child: Text(t(label))),
        Expanded(child: Slider(value: value, min: -1, max: 1, divisions: 20, label: '${(value * 100).round()}', onChanged: (v) => setState(() => move(v)), onChangeEnd: (_) => _redraw())),
      ]);

  /// How strongly the filter is put on.
  Widget _strength() => Row(children: [
        SizedBox(width: 96, child: Text(t('Intensity'), style: TextStyle(color: _filter == PictureFilter.original ? Theme.of(context).disabledColor : null))),
        Expanded(child: Slider(value: _intensity, min: 0, max: 1, divisions: 20, label: '${(_intensity * 100).round()}%', onChanged: _filter == PictureFilter.original ? null : (v) => setState(() => _intensity = v), onChangeEnd: (_) => _redraw())),
      ]);

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Enhance & make PDF'))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Card(
            child: SizedBox(
              height: 320,
              child: Stack(fit: StackFit.expand, children: [
                _shown == null
                    ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                        const IconChip(Icons.auto_fix_high_rounded, size: 72),
                        const SizedBox(height: 12),
                        Padding(padding: const EdgeInsets.symmetric(horizontal: 24), child: Text(t('Add a photo of a page, a bill or any picture.'), textAlign: TextAlign.center)),
                      ])
                    : Padding(padding: const EdgeInsets.all(8), child: Image.memory(_shown!, fit: BoxFit.contain, gaplessPlayback: true)),
                if (_editing) const Center(child: CircularProgressIndicator()),
              ]),
            ),
          ),
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _add(ImageSource.camera), icon: const Icon(Icons.photo_camera_rounded), label: Text(t('Take photo')))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => _add(ImageSource.gallery), icon: const Icon(Icons.photo_library_rounded), label: Text(t('From gallery')))),
          ]),
          if (_pictures.isNotEmpty) ...[
            Row(children: [
              IconButton(tooltip: t('Previous'), onPressed: _at > 0 ? () => _change(() => _at--) : null, icon: const Icon(Icons.chevron_left_rounded)),
              Text('${_at + 1} / ${_pictures.length}', textDirection: TextDirection.ltr),
              IconButton(tooltip: t('Next'), onPressed: _at < _pictures.length - 1 ? () => _change(() => _at++) : null, icon: const Icon(Icons.chevron_right_rounded)),
              const Spacer(),
              IconButton(tooltip: t('Turn'), onPressed: () => _change(() => _pictures[_at].turns++), icon: const Icon(Icons.rotate_90_degrees_cw_rounded)),
              IconButton(
                tooltip: t('Remove'),
                onPressed: () => _change(() {
                  _pictures.removeAt(_at);
                  _at = max(0, min(_at, _pictures.length - 1));
                }),
                icon: const Icon(Icons.delete_outline_rounded),
              ),
            ]),
            Text(t('Filter (applied to all pictures)'), style: const TextStyle(fontWeight: FontWeight.w700)),
            Wrap(spacing: 8, children: [
              for (final f in PictureFilter.values) ChoiceChip(label: Text(t(f.label)), selected: _filter == f, onSelected: (_) => _change(() => _filter = f)),
            ]),
            _strength(),
            _slider('Brightness', _brightness, (v) => _brightness = v),
            _slider('Contrast', _contrast, (v) => _contrast = v),
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: _busy || _editing ? null : _make,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check_rounded),
              label: Text(t('Make PDF')),
            ),
          ],
        ]),
      );
}
