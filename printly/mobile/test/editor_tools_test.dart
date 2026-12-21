import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:printly/editor.dart';
import 'package:printly/enhance.dart';
import 'package:printly/marks.dart';
import 'package:printly/view.dart';
import 'package:printly/words.dart';

/// A page of grey-white "paper" with a dark mark in the middle.
Uint8List paperWithBlot({int w = 240, int h = 320}) {
  final photo = img.Image(width: w, height: h, numChannels: 3);
  for (final p in photo) {
    p
      ..r = 236
      ..g = 232
      ..b = 224;
  }
  img.fillCircle(photo, x: w ~/ 2, y: h ~/ 2, radius: 20, color: img.ColorRgb8(20, 20, 20));
  return img.encodeJpg(photo, quality: 95);
}

int lightAt(Uint8List bytes, int x, int y) {
  final p = img.decodeImage(bytes)!.getPixel(x, y);
  return ((p.r + p.g + p.b) / 3).round();
}

void main() {
  test('every filter changes a page, and a lower intensity changes it less', () {
    final page = paperWithBlot();
    final plain = lightAt(page, 120, 160);
    for (final filter in PictureFilter.values.where((f) => f != PictureFilter.original)) {
      final full = renderPicture((page, PictureEdit(filter: filter)));
      final half = renderPicture((page, PictureEdit(filter: filter, intensity: 0.5)));
      final none = renderPicture((page, PictureEdit(filter: filter, intensity: 0)));
      expect(img.decodeImage(full), isNotNull, reason: filter.name);
      expect(lightAt(none, 30, 30), closeTo(lightAt(page, 30, 30), 3), reason: '${filter.name} at 0 leaves the page as it was');
      expect(plain, lessThan(60));
      expect((lightAt(half, 30, 30) - lightAt(page, 30, 30)).abs(), lessThanOrEqualTo((lightAt(full, 30, 30) - lightAt(page, 30, 30)).abs() + 3), reason: filter.name);
    }
    expect(PictureFilter.values.length, greaterThanOrEqualTo(12));
    // Black and white leaves only black and white.
    final bw = renderPicture((page, const PictureEdit(filter: PictureFilter.blackWhite)));
    expect(lightAt(bw, 30, 30), greaterThan(240));
    expect(lightAt(bw, 120, 160), lessThan(20));
  });

  test('the smart eraser paints a mark over with the colour of the paper', () {
    final page = paperWithBlot();
    expect(lightAt(page, 120, 160), lessThan(60));
    final cleaned = eraseMarks((page, [
      [const ui.Offset(0.5, 0.5), const ui.Offset(0.52, 0.5)],
    ], 0.2));
    expect(lightAt(cleaned, 120, 160), greaterThan(200));
    // Far from the stroke the page is untouched.
    expect(lightAt(cleaned, 20, 20), closeTo(lightAt(page, 20, 20), 3));
  });

  testWidgets('text, brush, signature and watermark are drawn on the page at its own size', (tester) async {
    final page = paperWithBlot();
    final marked = await tester.runAsync(() => stampMarks(page, [
          const StrokeMark([ui.Offset(0.1, 0.1), ui.Offset(0.4, 0.1)], ui.Color(0xFFDC2626), 0.04),
          const TextMark('Hello', ui.Offset(0.5, 0.8), 0.1, ui.Color(0xFF000000)),
          const SignMark([
            [ui.Offset(0, 0), ui.Offset(1, 1)],
          ], 2, ui.Offset(0.7, 0.2), 0.3, ui.Color(0xFF1D4ED8)),
          const WatermarkMark('COPY', 0.4, 0.15),
        ]));
    final out = img.decodeImage(marked!)!;
    expect((out.width, out.height), (240, 320));
    // The red line is on the page.
    final red = out.getPixel(60, 32);
    expect(red.r, greaterThan(red.b + 40));
    // Text and watermark darkened some of the paper.
    var dark = 0;
    for (final p in out) {
      if (p.y > 230 && p.r < 120) dark++;
    }
    expect(dark, greaterThan(20));
    // No marks: the same bytes come back.
    expect(await tester.runAsync(() => stampMarks(page, const [])), page);
  });

  testWidgets('the editor offers the new tools, more filters with an intensity bar, and Apply to all', (tester) async {
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    language.value = Lang.en;
    final pages = [paperWithBlot(), paperWithBlot()];
    await tester.pumpWidget(MaterialApp(home: PageEditorScreen(pages: pages, offerCopy: true)));
    // The pages are prepared on another isolate: give it real time, then draw.
    for (var i = 0; i < 40 && find.text('Filters', skipOffstage: false).evaluate().isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 250)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    for (final label in ['Smart eraser', 'Sign', 'Watermark', 'Brush', 'Add text', 'Page title', 'Reorder pages', 'Filters']) {
      expect(find.text(label, skipOffstage: false), findsOneWidget, reason: label);
    }
    await tester.tap(find.text('Filters'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Apply to all'), findsOneWidget);
    expect(find.text('Intensity'), findsOneWidget);
    expect(find.byType(Slider), findsOneWidget);
    expect(tester.widget<Slider>(find.byType(Slider)).onChanged, isNull, reason: 'wakes up when a filter is chosen');
    await tester.tap(find.text('Auto enhance'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.widget<Slider>(find.byType(Slider)).onChanged, isNotNull);
    // The filter is drawn on another isolate; the tools wake up when it is done.
    for (var i = 0; i < 20 && find.byType(CircularProgressIndicator).evaluate().isNotEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 250)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    // The other panels open without breaking the screen.
    for (final label in ['Smart eraser', 'Brush', 'Add text', 'Page title', 'Watermark', 'Sign']) {
      await tester.ensureVisible(find.text(label, skipOffstage: false));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tap(find.text(label));
      await tester.pump(const Duration(milliseconds: 300));
      expect(tester.takeException(), isNull, reason: label);
    }
    expect(find.text('Draw your signature'), findsOneWidget);
  });

  testWidgets('a page opens full size with Edit, Save to gallery and Share', (tester) async {
    language.value = Lang.en;
    await tester.pumpWidget(MaterialApp(home: PageViewerScreen(pages: [paperWithBlot(), paperWithBlot()], start: 1, name: 'Notes')));
    await tester.pump();
    expect(find.text('2 / 2'), findsOneWidget);
    for (final label in ['Edit', 'Save to gallery', 'Share']) {
      expect(find.text(label), findsOneWidget);
    }
    expect(find.byType(InteractiveViewer), findsWidgets);
  });

  testWidgets('a watermark put on all pages, and the smart eraser, are saved into the pages', (tester) async {
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    language.value = Lang.en;
    Object? result;
    final pages = [paperWithBlot(), paperWithBlot()];
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () async => result = await Navigator.of(context).push<Object>(MaterialPageRoute(builder: (_) => PageEditorScreen(pages: pages))),
          child: const Text('open'),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pump(const Duration(milliseconds: 400));

    Future<void> settle() async {
      for (var i = 0; i < 40; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
        await tester.pump(const Duration(milliseconds: 50));
        if (find.byType(CircularProgressIndicator).evaluate().isEmpty && find.text('Filters', skipOffstage: false).evaluate().isNotEmpty) break;
      }
    }

    await settle();
    await tester.ensureVisible(find.text('Watermark'));
    await tester.tap(find.text('Watermark'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('All pages'));
    await settle();
    expect(find.text('All pages'), findsNothing, reason: 'the panel closes once it is on');
    await tester.tap(find.text('Done'));
    for (var i = 0; i < 40 && result == null; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
      await tester.pump(const Duration(milliseconds: 50));
    }
    final out = result as List<Uint8List>;
    expect(out.length, 2);
    for (final page in out) {
      var darker = 0;
      final photo = img.decodeImage(page)!;
      for (final p in photo) {
        if ((p.x - 120).abs() > 40 && p.r < 215) darker++;
      }
      expect(darker, greaterThan(50), reason: 'the watermark is on both pages');
    }
  });
}
