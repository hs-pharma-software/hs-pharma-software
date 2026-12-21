import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';

import 'enhance.dart';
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

enum _Tool { none, crop, filters, adjust }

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
  late _Tool _tool = widget.enhance ? _Tool.adjust : _Tool.none;
  bool _ready = false;
  bool _working = false;
  bool _saving = false;
  int _drawNo = 0;

  // The crop box, as fractions of the picture.
  double _l = 0, _t = 0, _r = 1, _b = 1;

  EditPage get _page => _pages[_at];

  @override
  void initState() {
    super.initState();
    _load();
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
    _say('Used on all pages. It is put on each page when you tap Done or Save.');
  }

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
          // How strongly the filter is put on. Not needed for Original.
          if (_page.filter != PictureFilter.original)
            Row(children: [
              SizedBox(width: 96, child: Text(t('Strength'))),
              Expanded(child: Slider(value: _page.intensity, min: 0, max: 1, divisions: 20, label: '${(_page.intensity * 100).round()}%', onChanged: (v) => setState(() => _page.intensity = v), onChangeEnd: (_) => _redraw())),
            ]),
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
                    setState(() => _page.filter = f);
                    _redraw();
                  },
                ),
              ),
          ]),
          ),
        ]);
      case _Tool.adjust:
        // Brightness, contrast and the filter's strength together, so a face or a small print on a CNIC can be brought out in one place.
        return Column(mainAxisSize: MainAxisSize.min, children: [
          _slider('Brightness', _page.brightness, (v) => _page.brightness = v),
          _slider('Contrast', _page.contrast, (v) => _page.contrast = v),
          Row(children: [
            SizedBox(width: 96, child: Text(t(widget.enhance ? 'Intensity' : 'Filter strength'), style: TextStyle(color: _page.filter == PictureFilter.original ? Theme.of(context).disabledColor : null))),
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
            if (_pages.length > 1) TextButton(onPressed: _forAll, child: Text(t('Use on all pages'))),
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
                  Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: _toolPanel()),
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
