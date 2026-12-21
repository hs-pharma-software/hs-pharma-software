import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';

import 'enhance.dart';
import 'marks.dart';
import 'photo.dart';
import 'words.dart';

/// A picture turned a quarter turn at a time. Slow: run it off the screen's thread.
Uint8List turnPicture((Uint8List, int) job) {
  final (bytes, quarters) = job;
  final photo = img.decodeImage(bytes)!;
  final turned = img.copyRotate(photo, angle: 90 * (quarters % 4));
  return img.encodeJpg(turned, quality: 92);
}

/// The part of a picture inside a box given as fractions of its width and height.
Uint8List cropPicture((Uint8List, double, double, double, double) job) {
  final (bytes, left, top, right, bottom) = job;
  final photo = img.decodeImage(bytes)!;
  final x = (left * photo.width).round().clamp(0, photo.width - 1);
  final y = (top * photo.height).round().clamp(0, photo.height - 1);
  final w = ((right - left) * photo.width).round().clamp(1, photo.width - x);
  final h = ((bottom - top) * photo.height).round().clamp(1, photo.height - y);
  return img.encodeJpg(img.copyCrop(photo, x: x, y: y, width: w, height: h), quality: 92);
}

/// Width over height of a picture.
double pictureRatio(Uint8List bytes) {
  final photo = img.decodeImage(bytes)!;
  return photo.width / photo.height;
}

/// The pages of an edit the person wants kept as a new file, not over the one they opened.
class EditedCopy {
  EditedCopy(this.pages);
  final List<Uint8List> pages;
}

/// One page while it is being edited.
class EditPage {
  EditPage(this.full, this.preview);

  /// The page as it will be saved, and a lighter copy to show while editing.
  Uint8List full;
  Uint8List preview;
  double ratio = 1;
  PictureFilter filter = PictureFilter.original;
  double brightness = 0;
  double contrast = 0;

  /// How strongly the filter is put on (0 to 1).
  double intensity = 1;

  /// The preview with the filter applied.
  Uint8List? shown;

  bool get plain => (filter == PictureFilter.original || intensity == 0) && brightness == 0 && contrast == 0;
  PictureEdit get edit => PictureEdit(filter: filter, brightness: brightness, contrast: contrast, intensity: intensity);
}

enum _Tool { none, crop, filters, adjust, erase, brush, text, title, sign, watermark }

const _inkColors = [Color(0xFF111111), Color(0xFF1D4ED8), Color(0xFFDC2626), Color(0xFF16A34A), Color(0xFFF59E0B), Color(0xFFFFFFFF)];

/// Full view of the pages of a scan, with the editing tools of a scanner app:
/// crop, turn, filters, brightness and contrast, retake, delete and reorder.
class PageEditorScreen extends StatefulWidget {
  const PageEditorScreen({super.key, required this.pages, this.start = 0, this.retake, this.offerCopy = false, this.enhance = false});
  final List<Uint8List> pages;
  final int start;

  /// Scans one page again to replace the one being edited.
  final Future<Uint8List?> Function(BuildContext)? retake;

  /// Editing a saved file: Save changes it, and a menu offers Save as a new copy (the result is then an [EditedCopy]).
  final bool offerCopy;

  /// Fresh from the camera: opens on the intensity bar, with the enhancement ready but not yet put on.
  final bool enhance;

  @override
  State<PageEditorScreen> createState() => _PageEditorScreenState();
}

class _PageEditorScreenState extends State<PageEditorScreen> {
  final List<EditPage> _pages = [];
  late int _at = widget.start;
  late _Tool _tool = widget.enhance ? _Tool.filters : _Tool.none;
  bool _ready = false;
  bool _working = false;
  bool _saving = false;
  int _drawNo = 0;

  // The crop box, as fractions of the picture.
  double _l = 0, _t = 0, _r = 1, _b = 1;

  // What is being drawn or typed before it is put on the page.
  final List<List<Offset>> _lines = [];
  final _textCtl = TextEditingController();
  Color _ink = _inkColors.first;
  double _brushW = 0.012, _eraseW = 0.045;
  Offset _textAt = const Offset(0.5, 0.5);
  double _textSize = 0.06;
  List<List<Offset>> _sigLines = [];
  double _sigAspect = 2;
  Offset _sigAt = const Offset(0.7, 0.85);
  double _sigW = 0.35;
  final _markCtl = TextEditingController(text: 'CONFIDENTIAL');
  double _markOpacity = 0.25, _markSize = 0.12;
  bool _markRepeat = false;

  bool get _marking => const {_Tool.erase, _Tool.brush, _Tool.text, _Tool.title, _Tool.sign, _Tool.watermark}.contains(_tool);

  EditPage get _page => _pages[_at];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _textCtl.dispose();
    _markCtl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    for (final bytes in widget.pages) {
      final page = EditPage(bytes, await compute(shrinkPicture, (bytes, 1100)));
      page.ratio = await compute(pictureRatio, page.preview);
      if (widget.enhance) {
        page.filter = PictureFilter.auto;
        page.intensity = 0;
      }
      _pages.add(page);
    }
    if (mounted) setState(() => _ready = true);
  }

  void _say(String text) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t(text))));
  }

  /// Shows the page with its filter. A slower, older redraw is ignored.
  Future<void> _redraw() async {
    final mine = ++_drawNo;
    final page = _page;
    if (page.plain) {
      setState(() {
        page.shown = null;
        _working = false;
      });
      return;
    }
    setState(() => _working = true);
    try {
      final drawn = await compute(renderPicture, (page.preview, page.edit));
      if (mine != _drawNo || !mounted) return;
      page.shown = drawn;
    } catch (_) {
      if (mine == _drawNo) _say('That did not work. Please try again.');
    }
    if (mine == _drawNo && mounted) setState(() => _working = false);
  }

  void _go(int to) {
    if (to < 0 || to >= _pages.length || to == _at) return;
    setState(() {
      _at = to;
      _tool = _Tool.none;
      _working = false;
      _lines.clear();
    });
    _drawNo++;
  }

  /// Rotating and cropping change the picture itself, so the filter is put on after them.
  Future<void> _reshape(Future<(Uint8List, Uint8List)> Function(EditPage) change) async {
    setState(() => _working = true);
    try {
      final page = _page;
      final (full, preview) = await change(page);
      page.full = full;
      page.preview = preview;
      page.ratio = await compute(pictureRatio, preview);
    } catch (_) {
      _say('That did not work. Please try again.');
    }
    if (!mounted) return;
    setState(() => _working = false);
    await _redraw();
  }

  Future<void> _turn(int quarters) => _reshape((page) async {
        final full = await compute(turnPicture, (page.full, quarters));
        return (full, await compute(shrinkPicture, (full, 1100)));
      });

  Future<void> _applyCrop() async {
    final box = (_l, _t, _r, _b);
    setState(() => _tool = _Tool.none);
    _l = _t = 0;
    _r = _b = 1;
    await _reshape((page) async {
      final full = await compute(cropPicture, (page.full, box.$1, box.$2, box.$3, box.$4));
      return (full, await compute(shrinkPicture, (full, 1100)));
    });
  }

  void _pick(_Tool tool) {
    setState(() {
      _tool = _tool == tool ? _Tool.none : tool;
      _l = _t = 0;
      _r = _b = 1;
      _lines.clear();
      if (_tool == _Tool.text) {
        _textCtl.text = '';
        _textAt = const Offset(0.5, 0.5);
        _textSize = 0.06;
      } else if (_tool == _Tool.title) {
        _textCtl.text = '';
        _textAt = const Offset(0.5, 0.07);
        _textSize = 0.07;
      }
    });
  }

  Future<void> _retake() async {
    final scan = widget.retake;
    if (scan == null) return;
    final bytes = await scan(context);
    if (bytes == null || !mounted) return;
    final page = EditPage(bytes, await compute(shrinkPicture, (bytes, 1100)));
    page.ratio = await compute(pictureRatio, page.preview);
    if (mounted) setState(() => _pages[_at] = page);
  }

  void _delete() {
    if (_pages.length == 1) {
      _say('A file needs at least one page.');
      return;
    }
    setState(() {
      _pages.removeAt(_at);
      _at = min(_at, _pages.length - 1);
      _tool = _Tool.none;
    });
    _drawNo++;
  }

  void _move(int by) {
    final to = _at + by;
    if (to < 0 || to >= _pages.length) return;
    setState(() {
      _pages.insert(to, _pages.removeAt(_at));
      _at = to;
    });
  }

  /// The same look for every page; each thumbnail shows it when the page is opened.
  Future<void> _forAll() async {
    setState(() {
      for (final p in _pages) {
        p.filter = _page.filter;
        p.intensity = _page.intensity;
        p.brightness = _page.brightness;
        p.contrast = _page.contrast;
        p.shown = null;
      }
    });
    await _redraw();
    _say('Applied to all pages. It is put on each page when you tap Done or Save.');
  }


  /// Marks go on the page as it looks now, so a filter put on earlier is made part of the page first.
  Future<void> _flatten(EditPage page) async {
    if (page.plain) return;
    page.full = await compute(renderPicture, (page.full, page.edit));
    page.filter = PictureFilter.original;
    page.intensity = 1;
    page.brightness = 0;
    page.contrast = 0;
    page.shown = null;
  }

  Future<void> _refresh(EditPage page) async {
    page.preview = await compute(shrinkPicture, (page.full, 1100));
    page.ratio = await compute(pictureRatio, page.preview);
  }

  /// What is drawn on the page but not yet put on it.
  List<Mark> _pending() {
    switch (_tool) {
      case _Tool.erase:
        return [for (final line in _lines) StrokeMark(line, const Color(0x99E11D48), _eraseW)];
      case _Tool.brush:
        return [for (final line in _lines) StrokeMark(line, _ink, _brushW)];
      case _Tool.text:
      case _Tool.title:
        return [TextMark(_textCtl.text.isEmpty ? (_tool == _Tool.title ? t('Title') : t('Your text')) : _textCtl.text, _textAt, _textSize, _ink.withValues(alpha: _textCtl.text.isEmpty ? 0.45 : 1), bold: _tool == _Tool.title)];
      case _Tool.sign:
        return _sigLines.isEmpty ? const [] : [SignMark(_sigLines, _sigAspect, _sigAt, _sigW, _ink)];
      case _Tool.watermark:
        return [WatermarkMark(_markCtl.text, _markOpacity, _markSize, repeat: _markRepeat)];
      default:
        return const [];
    }
  }

  void _finishMarking() {
    _tool = _Tool.none;
    _lines.clear();
  }

  /// Puts the marks on this page, or on every page.
  Future<void> _stamp({required bool all}) async {
    final marks = _pending();
    final typed = _tool != _Tool.text && _tool != _Tool.title || _textCtl.text.trim().isNotEmpty;
    if (marks.isEmpty || !typed || (_tool == _Tool.brush || _tool == _Tool.erase) && _lines.isEmpty) {
      _say('Nothing to put on the page yet.');
      return;
    }
    setState(() => _working = true);
    try {
      for (final page in all ? [..._pages] : [_page]) {
        await _flatten(page);
        if (_tool == _Tool.erase) {
          page.full = await compute(eraseMarks, (page.full, _lines.map((l) => [...l]).toList(), _eraseW));
        } else {
          page.full = await stampMarks(page.full, marks);
        }
        await _refresh(page);
      }
    } catch (_) {
      _say('That did not work. Please try again.');
    }
    if (!mounted) return;
    setState(() {
      _working = false;
      _finishMarking();
    });
    await _redraw();
  }

  /// A finger on the page while drawing, or dragging a text or signature.
  void _touch(Offset at, {bool start = false}) {
    setState(() {
      switch (_tool) {
        case _Tool.erase:
        case _Tool.brush:
          if (start || _lines.isEmpty) {
            _lines.add([at]);
          } else {
            _lines.last.add(at);
          }
        case _Tool.text:
        case _Tool.title:
          _textAt = at;
        case _Tool.sign:
          _sigAt = at;
        default:
          break;
      }
    });
  }

  Future<void> _drawSignature() async {
    final lines = await showDialog<List<List<Offset>>>(context: context, builder: (_) => const _SignaturePad());
    if (lines == null || lines.isEmpty || !mounted) return;
    // Trim the empty space around the signature.
    var minX = 1.0, minY = 1.0, maxX = 0.0, maxY = 0.0;
    for (final line in lines) {
      for (final p in line) {
        minX = min(minX, p.dx);
        maxX = max(maxX, p.dx);
        minY = min(minY, p.dy);
        maxY = max(maxY, p.dy);
      }
    }
    const padX = 0.02, padY = 0.04;
    minX = max(0, minX - padX);
    maxX = min(1, maxX + padX);
    minY = max(0, minY - padY);
    maxY = min(1, maxY + padY);
    final bw = max(maxX - minX, 0.05), bh = max(maxY - minY, 0.05);
    setState(() {
      _sigLines = [
        for (final line in lines) [for (final p in line) Offset((p.dx - minX) / bw, (p.dy - minY) / bh)],
      ];
      // The pad is 3 : 1.6, so a fraction of its width is not the same length as the same fraction of its height.
      _sigAspect = (bw * 3) / (bh * 1.6);
    });
  }

  /// Opens the page list, where pages can be dragged into a new order or taken out.
  Future<void> _reorder() async {
    final current = _page;
    final order = await Navigator.of(context).push<List<int>>(MaterialPageRoute(builder: (_) => _ReorderScreen(thumbs: [for (final p in _pages) p.shown ?? p.preview])));
    if (order == null || !mounted) return;
    setState(() {
      final old = [..._pages];
      _pages
        ..clear()
        ..addAll([for (final i in order) old[i]]);
      final now = _pages.indexOf(current);
      _at = now < 0 ? min(_at, _pages.length - 1) : now;
      _tool = _Tool.none;
    });
    _drawNo++;
  }

  Widget _inks() => Wrap(spacing: 8, children: [
        for (final c in _inkColors)
          GestureDetector(
            onTap: () => setState(() => _ink = c),
            child: Container(
              width: 28,
              height: 28,
              decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(width: _ink == c ? 3 : 1, color: _ink == c ? Theme.of(context).colorScheme.primary : Colors.black26)),
            ),
          ),
      ]);

  Widget _size(String label, double value, double low, double high, ValueChanged<double> move) => Row(children: [
        SizedBox(width: 96, child: Text(t(label))),
        Expanded(child: Slider(value: value.clamp(low, high), min: low, max: high, onChanged: (v) => setState(() => move(v)))),
      ]);

  /// Cancel, and put it on this page or on all of them.
  Widget _stampButtons({bool undo = false}) => Wrap(alignment: WrapAlignment.end, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
        if (undo) TextButton(onPressed: _lines.isEmpty ? null : () => setState(_lines.removeLast), child: Text(t('Undo'))),
        TextButton(onPressed: () => setState(_finishMarking), child: Text(t('Cancel'))),
        if (_pages.length > 1 && !undo) OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: _working ? null : () => _stamp(all: true), child: Text(t('All pages'))),
        FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: _working ? null : () => _stamp(all: false), child: Text(t(_pages.length > 1 && !undo ? 'This page' : 'Apply'))),
      ]);

  /// Puts the filters on the full-size pages and hands them back.
  Future<void> _done({bool copy = false}) async {
    setState(() => _saving = true);
    try {
      final out = [for (final p in _pages) p.plain ? p.full : await compute(renderPicture, (p.full, p.edit))];
      if (mounted) Navigator.pop(context, copy ? EditedCopy(out) : out);
    } catch (_) {
      _say('That did not work. Please try again.');
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<bool> _leave() async {
    if (!_changed) return true;
    final sure = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(t('Leave without saving?')),
        content: Text(t('Your changes to these pages will be lost.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(t('Keep editing'))),
          TextButton(onPressed: () => Navigator.pop(c, true), child: Text(t('Leave'))),
        ],
      ),
    );
    return sure ?? false;
  }

  bool get _changed {
    if (_pages.length != widget.pages.length) return true;
    for (var i = 0; i < _pages.length; i++) {
      if (!_pages[i].plain || !identical(_pages[i].full, widget.pages[i])) return true;
    }
    return false;
  }

  Widget _picture() {
    final page = _page;
    final bytes = page.shown ?? page.preview;
    return LayoutBuilder(builder: (context, box) {
      final image = Image.memory(bytes, fit: BoxFit.contain, gaplessPlayback: true);
      if (_marking) return _markLayer(image, box.biggest);
      if (_tool != _Tool.crop) return InteractiveViewer(maxScale: 5, child: SizedBox.expand(child: image));
      return _CropBox(
        image: image,
        size: box.biggest,
        ratio: page.ratio,
        left: _l,
        top: _t,
        right: _r,
        bottom: _b,
        onChange: (l, tp, r, b) => setState(() {
          _l = l;
          _t = tp;
          _r = r;
          _b = b;
        }),
      );
    });
  }


  /// The page with what is being drawn on it, and a finger to draw or drag with.
  Widget _markLayer(Widget image, Size area) {
    var w = area.width, h = area.width / _page.ratio;
    if (h > area.height) {
      h = area.height;
      w = h * _page.ratio;
    }
    Offset frac(Offset p) => Offset((p.dx / w).clamp(0.0, 1.0), (p.dy / h).clamp(0.0, 1.0));
    final drags = _tool != _Tool.watermark;
    return Stack(children: [
      Positioned.fill(child: image),
      Positioned(
        left: (area.width - w) / 2,
        top: (area.height - h) / 2,
        width: w,
        height: h,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onPanStart: drags ? (d) => _touch(frac(d.localPosition), start: true) : null,
          onPanUpdate: drags ? (d) => _touch(frac(d.localPosition)) : null,
          onTapDown: drags && (_tool == _Tool.text || _tool == _Tool.title || _tool == _Tool.sign) ? (d) => _touch(frac(d.localPosition)) : null,
          child: CustomPaint(size: Size(w, h), painter: _MarksPainter(_pending())),
        ),
      ),
    ]);
  }

  Widget _action(IconData icon, String label, VoidCallback? tap, {bool on = false}) => InkWell(
        onTap: _working || _saving ? null : tap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, color: on ? Theme.of(context).colorScheme.primary : null),
            const SizedBox(height: 2),
            Text(t(label), style: TextStyle(fontSize: 12, color: on ? Theme.of(context).colorScheme.primary : null)),
          ]),
        ),
      );

  Widget _slider(String label, double value, ValueChanged<double> move) => Row(children: [
        SizedBox(width: 96, child: Text(t(label))),
        Expanded(child: Slider(value: value, min: -1, max: 1, divisions: 20, label: '${(value * 100).round()}', onChanged: (v) => setState(() => move(v)), onChangeEnd: (_) => _redraw())),
      ]);

  Widget _toolPanel() {
    switch (_tool) {
      case _Tool.crop:
        return Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          TextButton(onPressed: () => setState(() => _tool = _Tool.none), child: Text(t('Cancel'))),
          const SizedBox(width: 12),
          FilledButton(onPressed: _applyCrop, child: Text(t('Crop'))),
        ]);
      case _Tool.filters:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          SizedBox(
            height: 44,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final f in PictureFilter.values)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: ChoiceChip(
                    label: Text(t(f.label)),
                    selected: _page.filter == f,
                    onSelected: (_) {
                      setState(() {
                        _page.filter = f;
                        // Choosing a filter shows it, even after the bar was pulled down to nothing.
                        if (f != PictureFilter.original && _page.intensity == 0) _page.intensity = 1;
                      });
                      _redraw();
                    },
                  ),
                ),
            ]),
          ),
          // How strongly the filter is put on. Always here; it wakes up when a filter is chosen.
          Row(children: [
            SizedBox(width: 96, child: Text(t('Intensity'), style: TextStyle(color: _page.filter == PictureFilter.original ? Theme.of(context).disabledColor : null))),
            Expanded(
              child: Slider(
                value: _page.intensity,
                min: 0,
                max: 1,
                divisions: 20,
                label: '${(_page.intensity * 100).round()}%',
                onChanged: _page.filter == PictureFilter.original ? null : (v) => setState(() => _page.intensity = v),
                onChangeEnd: (_) => _redraw(),
              ),
            ),
            SizedBox(width: 44, child: Text('${(_page.intensity * 100).round()}%', textDirection: TextDirection.ltr, style: TextStyle(color: _page.filter == PictureFilter.original ? Theme.of(context).disabledColor : null))),
          ]),
          if (_pages.length > 1)
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: FilledButton.tonalIcon(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: _working || _saving ? null : _forAll, icon: const Icon(Icons.library_add_check_rounded), label: Text(t('Apply to all'))),
            ),
        ]);
      case _Tool.erase:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          Text(t('Paint over what you want to remove. It is cleaned to the colour of the paper.'), style: Theme.of(context).textTheme.bodySmall),
          _size('Brush size', _eraseW, 0.01, 0.12, (v) => _eraseW = v),
          _stampButtons(undo: true),
        ]);
      case _Tool.brush:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          _inks(),
          _size('Brush size', _brushW, 0.003, 0.05, (v) => _brushW = v),
          _stampButtons(undo: true),
        ]);
      case _Tool.text:
      case _Tool.title:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: _textCtl, maxLines: 2, minLines: 1, onChanged: (_) => setState(() {}), decoration: InputDecoration(isDense: true, border: const OutlineInputBorder(), hintText: t(_tool == _Tool.title ? 'Page title' : 'Type your text'))),
          const SizedBox(height: 6),
          _inks(),
          _size('Text size', _textSize, 0.02, 0.2, (v) => _textSize = v),
          Text(t('Drag on the page to move it.'), style: Theme.of(context).textTheme.bodySmall),
          _stampButtons(),
        ]);
      case _Tool.sign:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          if (_sigLines.isEmpty)
            FilledButton.icon(onPressed: _drawSignature, icon: const Icon(Icons.draw_rounded), label: Text(t('Draw your signature')))
          else ...[
            _inks(),
            _size('Signature size', _sigW, 0.1, 0.8, (v) => _sigW = v),
            Row(children: [
              Expanded(child: Text(t('Drag on the page to place it.'), style: Theme.of(context).textTheme.bodySmall)),
              TextButton(onPressed: _drawSignature, child: Text(t('Draw again'))),
            ]),
          ],
          if (_sigLines.isNotEmpty) _stampButtons() else TextButton(onPressed: () => setState(_finishMarking), child: Text(t('Cancel'))),
        ]);
      case _Tool.watermark:
        return Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: _markCtl, onChanged: (_) => setState(() {}), decoration: InputDecoration(isDense: true, border: const OutlineInputBorder(), hintText: t('Watermark text'))),
          _size('Faintness', 1 - _markOpacity, 0.3, 0.95, (v) => _markOpacity = 1 - v),
          _size('Text size', _markSize, 0.04, 0.3, (v) => _markSize = v),
          Row(children: [
            for (final (repeat, label) in const [(false, 'One across'), (true, 'Repeated')])
              Padding(padding: const EdgeInsetsDirectional.only(end: 8), child: ChoiceChip(label: Text(t(label)), selected: _markRepeat == repeat, onSelected: (_) => setState(() => _markRepeat = repeat))),
          ]),
          _stampButtons(),
        ]);
      case _Tool.adjust:
        // Brightness, contrast and the filter's strength together, so a face or a small print on a CNIC can be brought out in one place.
        return Column(mainAxisSize: MainAxisSize.min, children: [
          _slider('Brightness', _page.brightness, (v) => _page.brightness = v),
          _slider('Contrast', _page.contrast, (v) => _page.contrast = v),
          Row(children: [
            SizedBox(width: 96, child: Text(t('Intensity'), style: TextStyle(color: _page.filter == PictureFilter.original ? Theme.of(context).disabledColor : null))),
            Expanded(
              child: Slider(
                value: _page.intensity,
                min: 0,
                max: 1,
                divisions: 20,
                label: '${(_page.intensity * 100).round()}%',
                // Nothing to strengthen until a filter is chosen.
                onChanged: _page.filter == PictureFilter.original ? null : (v) => setState(() => _page.intensity = v),
                onChangeEnd: (_) => _redraw(),
              ),
            ),
          ]),
          Row(mainAxisAlignment: MainAxisAlignment.end, children: [
            if (_pages.length > 1) TextButton(onPressed: _forAll, child: Text(t('Apply to all'))),
            TextButton(
              onPressed: _page.brightness == 0 && _page.contrast == 0 && _page.intensity == (widget.enhance ? 0 : 1)
                  ? null
                  : () {
                      setState(() {
                        _page.brightness = 0;
                        _page.contrast = 0;
                        _page.intensity = widget.enhance ? 0 : 1;
                      });
                      _redraw();
                    },
              child: Text(t('Reset')),
            ),
          ]),
        ]);
      case _Tool.none:
        return const SizedBox.shrink();
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) async {
          if (didPop || _saving) return;
          if (await _leave() && context.mounted) Navigator.pop(context);
        },
        child: Scaffold(
          appBar: AppBar(
            title: Text(_ready ? '${t('Page')} ${_at + 1} / ${_pages.length}' : t('Edit pages')),
            actions: [
              TextButton(onPressed: _ready && !_saving && !_working ? _done : null, child: Text(t(widget.offerCopy ? 'Save' : 'Done'))),
              if (widget.offerCopy)
                PopupMenuButton<String>(
                  tooltip: t('More'),
                  enabled: _ready && !_saving && !_working,
                  onSelected: (_) => _done(copy: true),
                  itemBuilder: (_) => [PopupMenuItem(value: 'copy', child: Text(t('Save as a new copy')))],
                ),
            ],
          ),
          body: !_ready
              ? const Center(child: CircularProgressIndicator())
              : Column(children: [
                  Expanded(
                    child: Stack(fit: StackFit.expand, children: [
                      Container(color: Colors.black12, child: _picture()),
                      if (_working || _saving) const Center(child: CircularProgressIndicator()),
                    ]),
                  ),
                  SizedBox(
                    height: 64,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      itemCount: _pages.length,
                      separatorBuilder: (_, _) => const SizedBox(width: 6),
                      itemBuilder: (_, i) => GestureDetector(
                        onTap: () => _go(i),
                        child: Container(
                          decoration: BoxDecoration(border: Border.all(width: 2, color: i == _at ? Theme.of(context).colorScheme.primary : Colors.transparent)),
                          child: Image.memory(_pages[i].shown ?? _pages[i].preview, height: 56, cacheHeight: 168, semanticLabel: '${t('Page')} ${i + 1}'),
                        ),
                      ),
                    ),
                  ),
                  Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: SingleChildScrollView(child: _toolPanel())),
                  SafeArea(
                    top: false,
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(children: [
                        _action(Icons.crop_rounded, 'Crop', () => _pick(_Tool.crop), on: _tool == _Tool.crop),
                        _action(Icons.rotate_left_rounded, 'Turn left', () => _turn(3)),
                        _action(Icons.rotate_right_rounded, 'Turn right', () => _turn(1)),
                        _action(Icons.auto_fix_high_rounded, 'Filters', () => _pick(_Tool.filters), on: _tool == _Tool.filters),
                        _action(Icons.tune_rounded, 'Adjust', () => _pick(_Tool.adjust), on: _tool == _Tool.adjust),
                        _action(Icons.auto_fix_normal_rounded, 'Smart eraser', () => _pick(_Tool.erase), on: _tool == _Tool.erase),
                        _action(Icons.draw_rounded, 'Sign', () => _pick(_Tool.sign), on: _tool == _Tool.sign),
                        _action(Icons.water_drop_rounded, 'Watermark', () => _pick(_Tool.watermark), on: _tool == _Tool.watermark),
                        _action(Icons.brush_rounded, 'Brush', () => _pick(_Tool.brush), on: _tool == _Tool.brush),
                        _action(Icons.text_fields_rounded, 'Add text', () => _pick(_Tool.text), on: _tool == _Tool.text),
                        _action(Icons.title_rounded, 'Page title', () => _pick(_Tool.title), on: _tool == _Tool.title),
                        if (_pages.length > 1) _action(Icons.reorder_rounded, 'Reorder pages', _reorder),
                        if (widget.retake != null) _action(Icons.replay_rounded, 'Retake', _retake),
                        _action(Icons.arrow_back_rounded, 'Move earlier', _at > 0 ? () => _move(-1) : null),
                        _action(Icons.arrow_forward_rounded, 'Move later', _at < _pages.length - 1 ? () => _move(1) : null),
                        _action(Icons.delete_outline_rounded, 'Delete', _delete),
                      ]),
                    ),
                  ),
                ]),
        ),
      );
}

/// The picture with a box on it whose corners and edges can be dragged.
class _CropBox extends StatelessWidget {
  const _CropBox({required this.image, required this.size, required this.ratio, required this.left, required this.top, required this.right, required this.bottom, required this.onChange});
  final Widget image;
  final Size size;
  final double ratio;
  final double left, top, right, bottom;
  final void Function(double l, double t, double r, double b) onChange;

  @override
  Widget build(BuildContext context) {
    // Where the picture sits inside the area, as it is drawn with BoxFit.contain.
    var w = size.width, h = size.width / ratio;
    if (h > size.height) {
      h = size.height;
      w = h * ratio;
    }
    final ox = (size.width - w) / 2, oy = (size.height - h) / 2;
    const handle = 28.0, least = 0.1;

    Widget grip(double fx, double fy, void Function(double dx, double dy) drag) => Positioned(
          left: ox + fx * w - handle / 2,
          top: oy + fy * h - handle / 2,
          width: handle,
          height: handle,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onPanUpdate: (d) => drag(d.delta.dx / w, d.delta.dy / h),
            child: Center(child: Container(width: 16, height: 16, decoration: BoxDecoration(color: Colors.white, border: Border.all(color: Colors.blue, width: 2), shape: BoxShape.circle))),
          ),
        );

    double lo(double v, double hi) => v.clamp(0.0, hi - least);
    double hi(double v, double lo) => v.clamp(lo + least, 1.0);

    return Stack(children: [
      Positioned.fill(child: image),
      Positioned(
        left: ox + left * w,
        top: oy + top * h,
        width: (right - left) * w,
        height: (bottom - top) * h,
        child: IgnorePointer(child: Container(decoration: BoxDecoration(border: Border.all(color: Colors.blue, width: 2)))),
      ),
      grip(left, top, (dx, dy) => onChange(lo(left + dx, right), lo(top + dy, bottom), right, bottom)),
      grip(right, top, (dx, dy) => onChange(left, lo(top + dy, bottom), hi(right + dx, left), bottom)),
      grip(left, bottom, (dx, dy) => onChange(lo(left + dx, right), top, right, hi(bottom + dy, top))),
      grip(right, bottom, (dx, dy) => onChange(left, top, hi(right + dx, left), hi(bottom + dy, top))),
      grip((left + right) / 2, top, (dx, dy) => onChange(left, lo(top + dy, bottom), right, bottom)),
      grip((left + right) / 2, bottom, (dx, dy) => onChange(left, top, right, hi(bottom + dy, top))),
      grip(left, (top + bottom) / 2, (dx, dy) => onChange(lo(left + dx, right), top, right, bottom)),
      grip(right, (top + bottom) / 2, (dx, dy) => onChange(left, top, hi(right + dx, left), bottom)),
    ]);
  }
}

/// Draws what has not been put on the page yet, over the picture.
class _MarksPainter extends CustomPainter {
  _MarksPainter(this.marks);
  final List<Mark> marks;

  @override
  void paint(Canvas canvas, Size size) {
    for (final mark in marks) {
      mark.paint(canvas, size);
    }
  }

  @override
  bool shouldRepaint(_MarksPainter old) => true;
}

/// A white pad to sign on with a finger.
class _SignaturePad extends StatefulWidget {
  const _SignaturePad();

  @override
  State<_SignaturePad> createState() => _SignaturePadState();
}

class _SignaturePadState extends State<_SignaturePad> {
  static const _w = 300.0, _h = 160.0;
  final List<List<Offset>> _lines = [];

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(t('Sign here')),
        contentPadding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        content: SizedBox(
          width: _w,
          height: _h,
          child: GestureDetector(
            onPanStart: (d) => setState(() => _lines.add([Offset(d.localPosition.dx / _w, d.localPosition.dy / _h)])),
            onPanUpdate: (d) => setState(() => _lines.last.add(Offset((d.localPosition.dx / _w).clamp(0.0, 1.0), (d.localPosition.dy / _h).clamp(0.0, 1.0)))),
            child: Container(
              decoration: BoxDecoration(color: Colors.white, border: Border.all(color: Colors.black26), borderRadius: BorderRadius.circular(8)),
              child: CustomPaint(painter: _MarksPainter([SignMark(_lines, _w / _h, const Offset(0.5, 0.5), 1, const Color(0xFF111111))])),
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: _lines.isEmpty ? null : () => setState(_lines.clear), child: Text(t('Clear'))),
          TextButton(onPressed: () => Navigator.pop(context), child: Text(t('Cancel'))),
          FilledButton(onPressed: _lines.isEmpty ? null : () => Navigator.pop(context, _lines), child: Text(t('OK'))),
        ],
      );
}

/// The pages as a list to drag into a new order. Returns the old positions in the new order.
class _ReorderScreen extends StatefulWidget {
  const _ReorderScreen({required this.thumbs});
  final List<Uint8List> thumbs;

  @override
  State<_ReorderScreen> createState() => _ReorderScreenState();
}

class _ReorderScreenState extends State<_ReorderScreen> {
  late final List<int> _order = List.generate(widget.thumbs.length, (i) => i);

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(t('Reorder pages')), actions: [TextButton(onPressed: () => Navigator.pop(context, _order), child: Text(t('Done')))]),
        body: Column(children: [
          Padding(padding: const EdgeInsets.all(12), child: Text(t('Hold a page and drag it to move it.'), style: Theme.of(context).textTheme.bodySmall)),
          Expanded(
            child: ReorderableListView.builder(
              itemCount: _order.length,
              onReorderItem: (from, to) => setState(() => _order.insert(to, _order.removeAt(from))),
              itemBuilder: (_, n) => Card(
                key: ValueKey(_order[n]),
                child: ListTile(
                  leading: SizedBox(width: 48, child: Image.memory(widget.thumbs[_order[n]], fit: BoxFit.cover, alignment: Alignment.topCenter, cacheWidth: 120, gaplessPlayback: true)),
                  title: Text('${t('Page')} ${n + 1}'),
                  trailing: IconButton(
                    tooltip: t('Remove page'),
                    icon: const Icon(Icons.close_rounded),
                    onPressed: _order.length > 1 ? () => setState(() => _order.removeAt(n)) : null,
                  ),
                ),
              ),
            ),
          ),
        ]),
      );
}
