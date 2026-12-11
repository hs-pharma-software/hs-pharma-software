import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:printly/account.dart';
import 'package:printly/api.dart';
import 'package:printly/main.dart';
import 'package:printly/words.dart';

import 'features_test.dart' show EmptyShelf, MemoryStore;

class SignedIn extends MemoryStore {
  @override
  Future<String?> read(String key) async => key == 'customer' ? 'tok' : null;
}

const account = {
  'userId': 'PL-7KQ2MX',
  'name': 'Ayesha Khan',
  'phone': '03001234567',
  'balancePaisa': 24000,
  'walletOn': true,
  'accounts': {'jazzcash': 'PrintLey 0300 0000000', 'easypaisa': '', 'bank': 'Demo Bank PK00'},
  'invite': {'code': 'PL-7KQ2MX', 'rewardPaisa': 1000, 'joined': 2, 'rewarded': 1},
  'follow': [
    {'key': 'facebook', 'url': 'https://facebook.com/x', 'rewardPaisa': 1000, 'claimed': true},
    {'key': 'instagram', 'url': 'https://instagram.com/x', 'rewardPaisa': 1000, 'claimed': false},
  ],
};

Api walletApi() => Api(
      base: 'http://printley.test',
      client: MockClient((request) async {
        final body = switch (request.url.path) {
          '/api/customer/me' => account,
          '/api/customer/history' => {
              'entries': [
                {'kind': 'topup', 'amount_paisa': 30000, 'created_at': '2026-12-11T09:00:00Z'},
                {'kind': 'print', 'amount_paisa': -6000, 'created_at': '2026-12-11T10:00:00Z'},
              ],
              'topups': [
                {'method': 'jazzcash', 'amount_paisa': 20000, 'status': 'pending'},
              ],
            },
          _ => <String, Object>{},
        };
        return http.Response.bytes(utf8.encode(jsonEncode(body)), 200);
      }),
    );

void small(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 740);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  tearDown(() => language.value = Lang.en);

  for (final lang in Lang.values) {
    testWidgets('settings shows the account on top with invite and follow, in ${lang.name}', (tester) async {
      small(tester);
      language.value = lang;
      await tester.pumpWidget(PrintlyApp(api: walletApi(), store: SignedIn(), shelf: EmptyShelf()));
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(t('Settings'))));
      await tester.pumpAndSettle();
      expect(find.text('Ayesha Khan'), findsOneWidget);
      expect(find.textContaining('PL-7KQ2MX'), findsOneWidget);
      expect(find.text(t('Invite & Earn')), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Instagram'), 200, scrollable: find.byType(Scrollable).first);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('the wallet shows the balance, history and a waiting top-up', (tester) async {
    small(tester);
    await tester.pumpWidget(MaterialApp(home: WalletScreen(api: walletApi(), store: SignedIn())));
    await tester.pumpAndSettle();
    expect(find.text('Rs 240'), findsOneWidget);
    expect(find.text('Being checked'), findsOneWidget);
    expect(find.text('Add money'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('− Rs 60'), 200);
    expect(tester.takeException(), isNull);
  });

  testWidgets('add money offers only the accounts PrintLey has', (tester) async {
    small(tester);
    await tester.pumpWidget(MaterialApp(home: TopUpScreen(api: walletApi(), store: SignedIn(), accounts: account['accounts'] as Map)));
    expect(find.text('JazzCash'), findsOneWidget);
    expect(find.text('Bank'), findsOneWidget);
    expect(find.text('Easypaisa'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('signed out, settings asks to sign in', (tester) async {
    small(tester);
    await tester.pumpWidget(PrintlyApp(api: walletApi(), store: MemoryStore(), shelf: EmptyShelf()));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Settings')));
    await tester.pumpAndSettle();
    expect(find.text('Sign in or create account'), findsOneWidget);
    await tester.tap(find.text('Sign in or create account'));
    await tester.pumpAndSettle();
    expect(find.text('Invite code (if you have one)'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
