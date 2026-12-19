import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:printly/account.dart';
import 'package:printly/api.dart';
import 'package:printly/crown.dart';
import 'package:printly/customer.dart';
import 'package:printly/editor.dart';
import 'package:printly/enhance.dart';
import 'package:printly/main.dart';
import 'package:printly/owner.dart';
import 'package:printly/pages.dart';
import 'package:printly/photo.dart';
import 'package:printly/share.dart';
import 'package:printly/shelf.dart';
import 'package:printly/shops.dart';
import 'package:printly/store.dart';
import 'package:printly/tools.dart';
import 'package:printly/words.dart';

class MemoryStore extends Store {
  @override
  Future<String?> ownerToken() async => null;
  @override
  Future<List<Map<String, dynamic>>> orders() async => [
        {'shop': 'Campus Copy', 'code': 'AB23', 'token': 't', 'at': '2026-12-11T10:00:00'},
      ];
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
}

class EmptyShelf extends Shelf {
  @override
  Future<List<File>> list() async => [];
}

Api shopsApi() => Api(
      base: 'http://printly.test',
      client: MockClient((request) async => http.Response(
            jsonEncode([
              {'slug': 'campus-copy', 'name': 'Campus Copy Centre', 'city': 'Lahore', 'address': 'Main Boulevard, Gulberg', 'open': true, 'fromPaisa': 1000},
            ]),
            200,
          )),
    );

final onePixel = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');

/// How many pages a PDF made by the app has.
int pagesIn(List<int> pdf) => RegExp(r'/Type\s*/Page[^s]').allMatches(String.fromCharCodes(pdf)).length;

void main() {
  photoSheetTests();
  tearDown(() {
    language.value = Lang.en;
    darkMode.value = false;
  });

  testWidgets('a premium customer gets a gold card with a crown and the campaign line', (tester) async {
    final me = {'name': 'Hina', 'phone': '0300', 'userId': 'PL-ABC123', 'walletOn': false, 'premium': true, 'crown': true, 'campaign': {'name': 'Invite 10', 'next': null, 'done': 10, 'left': 0, 'line': 'Target reached!'}};
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ProfileCard(me: me, onWallet: () {}, onSignIn: () {}))));
    expect(find.byType(CrownIcon), findsOneWidget);
    expect(find.textContaining('Target reached!'), findsOneWidget);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ProfileCard(me: {...me, 'premium': false, 'crown': false}, onWallet: () {}, onSignIn: () {}))));
    expect(find.byType(CrownIcon), findsNothing);
  });

  testWidgets('more pages can be scanned into a file that is ready to print', (tester) async {
    final folder = Directory.systemTemp.createTempSync('printly_scan');
    addTearDown(() => folder.deleteSync(recursive: true));
    final file = File('${folder.path}/Scan.pdf')..writeAsBytesSync([1]);
    await tester.pumpWidget(MaterialApp(
      home: ReadyScreen(api: shopsApi(), store: MemoryStore(), file: file, pages: [onePixel], scan: (_) async => [onePixel, onePixel]),
    ));
    expect(find.text('Pages: 1'), findsOneWidget);
    await tester.runAsync(() async {
      await tester.tap(find.text('Add more pages'));
      await Future<void>.delayed(const Duration(milliseconds: 500));
    });
    await tester.pumpAndSettle();
    expect(find.text('Pages: 3'), findsOneWidget);
    expect(pagesIn(file.readAsBytesSync()), 3);
  });

  testWidgets('a file that is not a scan has no button to add pages', (tester) async {
    await tester.pumpWidget(MaterialApp(home: ReadyScreen(api: shopsApi(), store: MemoryStore(), file: File('merged.pdf'))));
    expect(find.text('Add more pages'), findsNothing);
  });

  test('card copies and photo sheets come out as PDFs', () async {
    final card = await cardCopyPdf(onePixel, onePixel, purpose: 'SIM card');
    expect(String.fromCharCodes(card.take(4)), '%PDF');
    expect(pagesIn(card), 1);
    expect(pagesIn(await cardCopyPdf(onePixel, onePixel, doubleSided: true)), 2);
    // An Urdu purpose must not crash the built-in Latin font.
    expect(await cardCopyPdf(onePixel, null, purpose: 'سم کارڈ'), isNotEmpty);
    for (final size in PhotoSize.values) {
      expect(await passportPdf(onePixel, size, photosPerPage(size)), isNotEmpty);
    }
    expect(photosPerPage(PhotoSize.passport), 25);
    expect(photosPerPage(PhotoSize.twoInch), 15);
    expect(photoCounts(PhotoSize.passport), [4, 8, 16, 25]);
    expect(photoCounts(PhotoSize.twoInch), [4, 8, 15]);
  });

  test('a sheet holds one to four copies on one side, two to eight on both', () async {
    expect(cardCopyCounts(false), [1, 2, 3, 4]);
    expect(cardCopyCounts(true), [2, 4, 6, 8]);
    for (final both in [false, true]) {
      for (final copies in cardCopyCounts(both)) {
        // Everything stays on one sheet of paper.
        expect(pagesIn(await cardCopyPdf(onePixel, onePixel, doubleSided: both, copies: copies)), both ? 2 : 1);
      }
    }
  });

  test('several different CNICs share one sheet, up to the sheet limit', () async {
    final two = [CardSet(onePixel, onePixel, 2), CardSet(onePixel, onePixel, 1)];
    expect(pagesIn(await cardSheetPdf(two)), 1);
    expect(pagesIn(await cardSheetPdf(two, doubleSided: true)), 2);
    // Past the limit the extra copies are left off, never spilling onto another sheet.
    expect(pagesIn(await cardSheetPdf([CardSet(onePixel, onePixel, 4), CardSet(onePixel, onePixel, 4)])), 1);
    expect(cardCopyMax(false), 4);
    expect(cardCopyMax(true), 8);
  });

  test('pages are joined into one long picture', () {
    final page = Uint8List.fromList(img.encodeJpg(img.Image(width: 100, height: 150)));
    final long = img.decodeJpg(stitchLong([page, page, page]))!;
    expect(long.width, 100);
    expect(long.height, 450);
  });

  test('a picture is cleaned up, turned and made into a PDF', () async {
    // Dull grey paper, darker on the right, with a black stripe of writing.
    final page = img.Image(width: 200, height: 100);
    for (final p in page) {
      final paper = p.x < 100 ? 200 : 130;
      final v = p.y >= 48 && p.y < 52 ? 20 : paper;
      p
        ..r = v
        ..g = v
        ..b = v;
    }
    final bytes = img.encodeJpg(page, quality: 98);
    final clear = img.decodeImage(renderPicture((bytes, const PictureEdit(filter: PictureFilter.clearText))))!;
    expect(clear.getPixel(20, 15).r, greaterThan(235), reason: 'paper turns white');
    expect(clear.getPixel(180, 15).r, greaterThan(215), reason: 'shaded paper too');
    expect(clear.getPixel(20, 50).r, lessThan(60), reason: 'writing stays dark');
    final turned = img.decodeImage(renderPicture((bytes, const PictureEdit(filter: PictureFilter.original, turns: 1))))!;
    expect((turned.width, turned.height), (100, 200));
    for (final filter in PictureFilter.values) {
      expect(renderPicture((bytes, PictureEdit(filter: filter))), isNotEmpty);
    }
    expect(pagesIn(await picturesPdf([bytes, bytes])), 2);
  });

  test('a page can be turned and cropped before it is saved', () {
    final bytes = img.encodeJpg(img.Image(width: 200, height: 100), quality: 90);
    final turned = img.decodeImage(turnPicture((bytes, 1)))!;
    expect((turned.width, turned.height), (100, 200));
    final back = img.decodeImage(turnPicture((bytes, 3)))!;
    expect((back.width, back.height), (100, 200));
    final cut = img.decodeImage(cropPicture((bytes, 0.25, 0.1, 0.75, 0.6)))!;
    expect((cut.width, cut.height), (100, 50));
    expect(pictureRatio(bytes), 2);
    // A box dragged past the edge stays inside the picture.
    final edge = img.decodeImage(cropPicture((bytes, 0.9, 0.9, 1.5, 1.5)))!;
    expect(edge.width, 20);
  });

  test('the PrintLey logo goes at the bottom centre of a page and nowhere else', () {
    final page = img.Image(width: 800, height: 1100);
    img.fill(page, color: img.ColorRgb8(20, 20, 20));
    final logo = File('assets/wordmark.png').readAsBytesSync();
    final out = img.decodeImage(stampLogo((img.encodeJpg(page, quality: 95), logo)))!;
    expect((out.width, out.height), (800, 1100));
    expect(out.getPixel(400, 50).r, lessThan(40), reason: 'the top of the page is untouched');
    expect(out.getPixel(30, 1090).r, lessThan(40), reason: 'so are the corners');
    // The strip behind the logo is light, and the letters are on it.
    var light = 0;
    for (var x = 330; x < 470; x++) {
      for (var y = 1040; y < 1085; y++) {
        if (out.getPixel(x, y).r > 200) light++;
      }
    }
    expect(light, greaterThan(500), reason: 'the white strip is there');
  });

  test('the shop can tell a card copy and a photo sheet from the file name', () {
    expect(productTag('${stamp(cardCopyName)}.pdf'), 'cnic');
    expect(productTag('${stamp(cardCopyTwoSidedName)} (2).pdf'), 'cnic');
    expect(productTag('${stamp(photoSheetName(16))}.pdf'), 'photos:16');
    expect(productTag('CNIC.pdf'), '');
    expect(productTag('${stamp(cardCopyFileName(false, 3))}.pdf'), 'cnic:3');
    expect(productTag('${stamp(cardCopyFileName(true, 8))} (2).pdf'), 'cnic:8');
    expect(productTag('${stamp(cardCopyFileName(false, 1))}.pdf'), 'cnic');
    expect(productTag('Photos 11-12 1030.pdf'), '');
  });

  test('print choices follow what the shop offers', () {
    final services = {
      'colour': false,
      'duplex': true,
      'paper': ['A4'],
      'photoPaper': {'colour': true, 'duplex': false, 'paper': ['A4']},
      'highQuality': {'plain': false, 'photo': true},
    };
    final sheet = PrintFile('1', 'Photos', 1, 'ready', '')..product = 'photos';
    sheet.suggest(services, 'Photos x8 11-12 1030.pdf');
    expect((sheet.media, sheet.colour), ('photo', true));
    sheet.quality = 'high';
    expect(sheet.item(services)['options'], containsPair('quality', 'high'));
    // Back on plain paper this shop prints neither colour nor high quality.
    sheet.media = 'plain';
    sheet.fit(services);
    expect((sheet.colour, sheet.quality), (false, 'normal'));

    final card = PrintFile('2', 'CNIC', 2, 'ready', '')..product = 'cnic';
    card.suggest(services, 'CNIC 2-sided 11-12 1030.pdf');
    expect((card.item(services)['options'] as Map)['duplex'], 'long');
    // A shop on the older server offers neither photo paper nor high quality.
    final old = PrintFile('3', 'Photos', 1, 'ready', '')..product = 'photos';
    old.suggest({'colour': true, 'duplex': false, 'paper': ['A4']}, 'Photos x4 11-12 1030.pdf');
    expect((old.media, old.quality, old.colour), ('plain', 'normal', true));
  });

  test('a new background replaces only what is not the person', () {
    final picture = img.Image(width: 40, height: 20)..clear(img.ColorRgb8(30, 90, 40));
    // The left half is the person.
    const mask = PersonMask(4, 1, [1, 1, 0, 0]);
    final out = img.decodeJpg(renderPhoto((img.encodeJpg(picture, quality: 100), mask, const PhotoEdit(background: 0xFFFFFF))))!;
    expect(out.getPixel(4, 10).g, closeTo(90, 6));
    expect(out.getPixel(36, 10).r, greaterThan(245));
    final brighter = img.decodeJpg(renderPhoto((img.encodeJpg(picture, quality: 100), null, const PhotoEdit(brightness: 0.5))))!;
    expect(brighter.getPixel(4, 10).g, closeTo(125, 6));
  });

  testWidgets('the shop can change how a waiting file prints', (tester) async {
    Map<String, dynamic>? saved;
    final job = {
      'printed_pages': 4,
      'options': {'paper': 'A4', 'media': 'plain', 'quality': 'normal', 'colour': false, 'duplex': 'none', 'copies': 1},
      'state': 'held',
    };
    expect(jobSummary(job), '4 pages · A4 · Single side · Black & white · Plain paper · held');
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () async => saved = await showModalBottomSheet<Map<String, dynamic>>(
            context: context,
            isScrollControlled: true,
            builder: (_) => JobSettingsSheet(job: job, presets: const {'photo_normal': 'p1'}),
          ),
          child: const Text('open'),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('High'), findsNothing);
    for (final choice in ['Double sided', 'Colour', 'Photo paper']) {
      await tester.tap(find.widgetWithText(ChoiceChip, choice));
      await tester.pump();
    }
    await tester.tap(find.text('Save settings'));
    await tester.pumpAndSettle();
    expect(saved, {'colour': true, 'media': 'photo', 'quality': 'normal', 'copies': 1, 'duplex': 'long'});
  });

  test('the shelf keeps files inside its own folder and never overwrites', () async {
    final root = await Directory.systemTemp.createTemp('printly-shelf');
    addTearDown(() => root.delete(recursive: true));
    final shelf = Shelf(() async => root);
    final first = await shelf.add('../../etc/notes.pdf', [1]);
    final second = await shelf.add('notes.pdf', [2, 2]);
    expect(fileName(first), 'notes.pdf');
    expect(fileName(second), 'notes (2).pdf');
    expect(first.parent.path.replaceAll('\\', '/'), endsWith('/shelf'));
    expect(await first.readAsBytes(), [1]);
    expect((await shelf.list()).length, 2);
    await shelf.clear();
    expect(await shelf.list(), isEmpty);
    expect(safeName('..'), 'file');
  });

  test('every translated line has both Roman Urdu and Urdu', () {
    for (final entry in words.entries) {
      expect(entry.value.$1.trim(), isNotEmpty, reason: entry.key);
      expect(entry.value.$2.trim(), isNotEmpty, reason: entry.key);
    }
  });

  for (final lang in Lang.values) {
    testWidgets('every tab fits a small phone in ${lang.name}', (tester) async {
      tester.view.physicalSize = const Size(360, 740);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      language.value = lang;
      darkMode.value = lang == Lang.roman;
      await tester.pumpWidget(PrintlyApp(api: shopsApi(), store: MemoryStore(), shelf: EmptyShelf()));
      await tester.pumpAndSettle();
      expect(find.text(t('Scan, Pay, Print')), findsOneWidget);
      for (final tab in ['Files', 'My prints', 'Settings', 'Home']) {
        await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(t(tab))));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: tab);
      }
    });
  }

  test('Save replaces the file it came from; a photo made into a PDF swaps its name and never takes another file\'s', () async {
    final root = await Directory.systemTemp.createTemp('printly-save');
    addTearDown(() => root.delete(recursive: true));
    final shelf = Shelf(() async => root);
    final doc = await shelf.add('Notes.pdf', [1]);
    final other = await shelf.add('Other.pdf', [9]);
    final saved = await shelf.replace(doc, [2, 2, 2]);
    expect(saved.path, doc.path);
    expect(await doc.readAsBytes(), [2, 2, 2]);
    expect((await shelf.list()).map(fileName).toSet(), {'Notes.pdf', 'Other.pdf'}, reason: 'no copy, no leftover temp file');
    expect(await other.readAsBytes(), [9]);
    // A photo turned into a PDF: same name, new ending, the photo is gone.
    final photo = await shelf.add('Photo.jpg', [5]);
    final pdf = await shelf.replace(photo, [6], ext: '.pdf');
    expect(fileName(pdf), 'Photo.pdf');
    expect(await photo.exists(), isFalse);
    // When Photo.pdf is already taken by another file, that file is left alone.
    final photo2 = await shelf.add('Photo.png', [7]);
    final next = await shelf.replace(photo2, [8], ext: '.pdf');
    expect(fileName(next), 'Photo (2).pdf');
    expect(await pdf.readAsBytes(), [6]);
  });

  testWidgets('find shops shows the shop, its price and a way to print there', (tester) async {
    await tester.pumpWidget(MaterialApp(home: ShopsScreen(api: shopsApi(), store: MemoryStore())));
    await tester.pumpAndSettle();
    expect(find.text('Campus Copy Centre'), findsOneWidget);
    expect(find.text('From Rs 10 per page'), findsOneWidget);
    expect(find.text('Print here'), findsOneWidget);
  });
}

void photoSheetTests() {
  test('the PrintLey logo is put on the sheets unless the customer is premium', () async {
    final logo = Uint8List.fromList(img.encodePng(img.Image(width: 120, height: 30)..clear(img.ColorRgb8(116, 5, 188))));
    final photo = Uint8List.fromList(img.encodeJpg(img.Image(width: 40, height: 50)));
    addTearDown(() => printLogo = null);
    printLogo = null;
    final plain = (await passportPdf(photo, PhotoSize.passport, 4)).length;
    final plainScan = (await scanPdf([photo])).length;
    printLogo = logo;
    expect((await passportPdf(photo, PhotoSize.passport, 4)).length, greaterThan(plain));
    expect((await scanPdf([photo])).length, greaterThan(plainScan));
    // Pages that already carry it (sharing, re-saving) are not stamped twice.
    expect((await scanPdf([photo], brand: false)).length, plainScan);
    // A sheet with no room under the pictures leaves the logo off rather than cover a photo.
    expect(photoSheet(PhotoPaper.p4x6, PhotoSize.passport, 8).rows, 2);
  });

  test('photos on a 4 x 6 inch sheet go in rows and columns', () {
    // Four passport photos sit two by two; eight sit in two rows of four, with the paper turned.
    final four = photoSheet(PhotoPaper.p4x6, PhotoSize.passport, 4);
    expect((four.rows, four.cols), (2, 2));
    final eight = photoSheet(PhotoPaper.p4x6, PhotoSize.passport, 8);
    expect((eight.rows, eight.cols, eight.landscape), (2, 4, true));
    expect(photosPerPage(PhotoSize.passport, PhotoPaper.p4x6), 8);
    expect(photoCounts(PhotoSize.passport, PhotoPaper.p4x6), [2, 4, 6, 8]);
    // Never more than fit.
    expect(photoSheet(PhotoPaper.p4x6, PhotoSize.passport, 25).count, 8);
  });

  test('a sheet of photos on 4 x 6 comes out as one PDF page', () async {
    final bytes = await passportPdf(onePixel, PhotoSize.passport, 8, paper: PhotoPaper.p4x6);
    expect(pagesIn(bytes), 1);
  });
}
