import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:printly/api.dart';
import 'package:printly/main.dart';
import 'package:printly/pages.dart';
import 'package:printly/shelf.dart';
import 'package:printly/shops.dart';
import 'package:printly/store.dart';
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

void main() {
  tearDown(() {
    language.value = Lang.en;
    darkMode.value = false;
  });

  test('card copies and photo sheets come out as PDFs', () async {
    final card = await cardCopyPdf(onePixel, onePixel, purpose: 'SIM card', sets: 4);
    expect(String.fromCharCodes(card.take(4)), '%PDF');
    // An Urdu purpose must not crash the built-in Latin font.
    expect(await cardCopyPdf(onePixel, null, purpose: 'سم کارڈ'), isNotEmpty);
    for (final size in PhotoSize.values) {
      expect(await passportPdf(onePixel, size, photosPerPage(size)), isNotEmpty);
    }
    expect(photosPerPage(PhotoSize.passport), 25);
    expect(photosPerPage(PhotoSize.twoInch), 15);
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

  testWidgets('find shops shows the shop, its price and a way to print there', (tester) async {
    await tester.pumpWidget(MaterialApp(home: ShopsScreen(api: shopsApi(), store: MemoryStore())));
    await tester.pumpAndSettle();
    expect(find.text('Campus Copy Centre'), findsOneWidget);
    expect(find.text('From Rs 10 per page'), findsOneWidget);
    expect(find.text('Print here'), findsOneWidget);
  });
}
