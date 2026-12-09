import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/local_store.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/core/pages.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/more_screen.dart';
import 'package:mavin_business/ui/page_form.dart';
import 'package:mavin_business/ui/page_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const _name = 'Muhammad Abdullah and Sons General Merchants, Main Bazaar';

const _form = {
  'label': 'Add customer', 'icon': 'add', 'op': 'add',
  'fields': [
    {'key': 'business_name', 'label': 'Business name', 'type': 'text', 'required': true, 'value': ''},
    {'key': 'tax_class', 'label': 'Withholding tax class', 'type': 'choice', 'value': 'retailer', 'options': [{'value': 'retailer', 'label': 'Retailer', 'detail': '236H'}, {'value': 'exempt', 'label': 'Exempt'}]},
    {'key': 'limit', 'label': 'Credit limit', 'type': 'number', 'value': 5000.0},
    {'key': 'companies', 'label': 'Companies', 'type': 'multi', 'value': ['c1'], 'options': [{'value': 'c1', 'label': 'One'}, {'value': 'c2', 'label': 'Two'}]},
    {'key': 'active', 'label': 'Active', 'type': 'switch', 'value': true},
    {'key': 'since', 'label': 'Since', 'type': 'date', 'value': '2026-12-01'},
    {'key': 'location', 'label': 'Business location', 'type': 'location', 'help': 'Capture while standing there.'},
    {'key': 'sizes', 'label': 'Sizes', 'type': 'rows', 'help': 'A size replaces the price.', 'value': [{'name': 'Half', 'price': 300.0}], 'columns': [{'key': 'name', 'label': 'Name', 'type': 'text'}, {'key': 'price', 'label': 'Price', 'type': 'number'}]},
  ],
};

const _list = {
  'title': 'Customers',
  'search': 'Name, owner, code, mobile, NTN',
  'filters': [
    {'key': 'status', 'label': 'Status', 'type': 'choice', 'value': 'active', 'options': [{'value': 'active', 'label': 'Active'}, {'value': '', 'label': 'All'}]},
    {'key': 'geo', 'label': 'Missing location only', 'type': 'switch', 'value': false},
    {'key': 'month', 'label': 'Month', 'type': 'month', 'value': '2026-12'},
  ],
  'actions': [_form],
  'sections': [
    {'title': 'Totals', 'figures': [{'label': 'Customers owe', 'value': 'Rs 123,456,789.50', 'strong': true}], 'actions': [{'label': 'Delete old points', 'op': 'purge', 'danger': true, 'confirm': 'Delete old points?'}]},
    {'note': 'Showing 150 of 400.', 'empty': 'No customers.', 'rows': [
      {'title': _name, 'detail': 'C-0001 · Abdullah · 03001234567 · no location', 'amount': 'Rs 12,345,678', 'pill': {'text': 'ATL unverified', 'tone': 'warn'}, 'open': {'page': '/dist/customers/view', 'params': {'id': 'c1'}},
        'actions': [{'label': 'Open map', 'icon': 'map', 'url': 'https://example.com'}, {'label': 'Mark unpaid', 'op': 'unpaid', 'args': {'id': 'c1'}}]},
    ]},
  ],
};

class Fake {
  bool down = false;
  int? refuse;
  final asked = <Map<String, String>>[];
  final sent = <Map<String, dynamic>>[];

  MockClient get client => MockClient((req) async {
        if (down) throw http.ClientException('no network');
        if (req.method == 'GET') {
          asked.add(req.url.queryParameters);
          return http.Response.bytes(utf8.encode(jsonEncode(req.url.queryParameters['page'] == '/dist/customers/view' ? {'title': 'One customer', 'sections': []} : _list)), 200);
        }
        sent.add(jsonDecode(req.body) as Map<String, dynamic>);
        if (refuse != null) return http.Response(jsonEncode({'error': 'Company code C1 is already used.'}), refuse!);
        return http.Response(jsonEncode({'message': 'Saved.'}), 200);
      });
}

Future<void> show(WidgetTester t, Fake fake, Widget page, {Size size = const Size(412, 915), double scale = 1, LocalStore? store}) async {
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final kept = store ?? MemoryStore();
  final state = AppState(api: Api(client: fake.client)..token = 't', stores: (_) => kept)
    ..boot = Bootstrap.fromJson({'user': {'id': 'u'}, 'business': {'id': 'b', 'type': 'distributor'}, 'sections': [], 'screens': ['/dist/customers']});
  await t.pumpWidget(AppScope(
    state: state,
    child: MaterialApp(
      theme: mavinTheme(),
      builder: (c, child) => MediaQuery(data: MediaQuery.of(c).copyWith(textScaler: TextScaler.linear(scale)), child: child!),
      home: page,
    ),
  ));
  await t.pumpAndSettle();
}

const page = PageScreen(page: '/dist/customers', title: 'Customers');

void main() {
  test('a page the server describes opens natively; the app\'s own screens come first', () {
    expect(nativePageFor('Customers', '/dist/customers/', const ['/dist/customers']), isA<PageScreen>());
    expect(nativePageFor('Customers', '/dist/customers', const []), isNull);
    expect(nativePageFor('Invoices', '/dist/invoices', const ['/dist/invoices']), isNot(isA<PageScreen>()));
  });

  test('an action with no answer is kept and sent again with the same id', () async {
    final fake = Fake()..down = true;
    final send = PageSend(MemoryStore(), Api(client: fake.client)..token = 't', '/dist/ledger/view', 'pay', const {'type': 'customer', 'id': 'c/1'});
    await expectLater(send.send({'amount': '5'}), throwsA(isA<ApiException>()));
    expect(await send.unfinished(), {'amount': '5'});
    fake.down = false;
    await send.send({'amount': '999'});
    expect(fake.sent.single['values'], {'amount': '5'});
    expect(await send.unfinished(), isNull);
    expect(send.name, isNot(contains('/')));
  });

  for (final (size, scale) in [(const Size(320, 568), 1.6), (const Size(800, 1280), 1.0)]) {
    testWidgets('a list page and its form fit ${size.width.toInt()} wide at text size $scale', (t) async {
      await show(t, Fake(), page, size: size, scale: scale);
      expect(t.takeException(), isNull);
      await t.fling(find.byType(ListView), const Offset(0, -4000), 8000);
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      await t.fling(find.byType(ListView), const Offset(0, 4000), 8000);
      await t.pumpAndSettle();
      await t.tap(find.text('Add customer'));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      await t.scrollUntilVisible(find.text('Save'), 150, scrollable: find.byType(Scrollable).first);
      expect(t.takeException(), isNull);
    });
  }

  testWidgets('search and filters ask the server again', (t) async {
    final fake = Fake();
    await show(t, fake, page);
    await t.enterText(find.byKey(const ValueKey('page-search')), 'abd');
    await t.pump(const Duration(milliseconds: 500));
    await t.pumpAndSettle();
    expect(fake.asked.last['q'], 'abd');
    await t.tap(find.text('Missing location only'));
    await t.pumpAndSettle();
    expect([fake.asked.last['geo'], fake.asked.last['q']], ['1', 'abd']);
  });

  testWidgets('a form checks required fields, then sends every value with an id', (t) async {
    final fake = Fake();
    phoneLocation = () async => {'lat': 30.1, 'lng': 71.4, 'accuracy': 8.0, 'source': 'device'};
    await show(t, fake, page);
    await t.tap(find.text('Add customer'));
    await t.pumpAndSettle();
    await t.tap(find.text('Save'));
    await t.pumpAndSettle();
    expect(fake.sent, isEmpty);
    expect(find.text('Enter the business name.'), findsWidgets);
    await t.enterText(find.byType(TextFormField).first, 'New Mart');
    await t.tap(find.textContaining('Capture business location'));
    await t.pumpAndSettle();
    await t.tap(find.text('Save'));
    await t.pumpAndSettle();
    final body = fake.sent.single;
    expect(body['op'], 'add');
    expect(body['clientId'], isNotEmpty);
    final v = body['values'] as Map;
    expect([v['business_name'], v['tax_class'], v['limit'], v['companies'], v['active'], v['since'], (v['location'] as Map)['lat']], ['New Mart', 'retailer', '5000', ['c1'], true, '2026-12-01', 30.1]);
    expect(find.text('Saved.'), findsOneWidget);
  });

  testWidgets('lines can be added, filled and removed', (t) async {
    final fake = Fake();
    await show(t, fake, page, size: const Size(412, 2400));
    await t.tap(find.text('Add customer'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField).first, 'New Mart');
    await t.tap(find.text('Add to sizes'));
    await t.pumpAndSettle();
    await t.enterText(find.widgetWithText(TextFormField, 'Name').last, 'Full');
    await t.enterText(find.widgetWithText(TextFormField, 'Price').last, '550');
    await t.tap(find.byTooltip('Remove line 1'));
    await t.pumpAndSettle();
    expect(find.text('Full'), findsOneWidget);
    await t.tap(find.text('Save'));
    await t.pumpAndSettle();
    expect((fake.sent.single['values'] as Map)['sizes'], [{'name': 'Full', 'price': '550'}]);
  });

  testWidgets('a refusal stays on the form with the reason', (t) async {
    final fake = Fake()..refuse = 409;
    await show(t, fake, page);
    await t.tap(find.text('Add customer'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField).first, 'New Mart');
    await t.tap(find.text('Save'));
    await t.pumpAndSettle();
    expect(find.text('Company code C1 is already used.'), findsOneWidget);
    expect(find.text('Save'), findsOneWidget);
  });

  testWidgets('a dangerous action asks first; a row opens its page', (t) async {
    final fake = Fake();
    await show(t, fake, page);
    await t.tap(find.text('Delete old points'));
    await t.pumpAndSettle();
    await t.tap(find.text('Back'));
    await t.pumpAndSettle();
    expect(fake.sent, isEmpty);
    await t.tap(find.text('Mark unpaid'));
    await t.pumpAndSettle();
    expect([fake.sent.single['op'], (fake.sent.single['args'] as Map)['id']], ['unpaid', 'c1']);
    await t.tap(find.text(_name));
    await t.pumpAndSettle();
    expect(find.text('One customer'), findsOneWidget);
  });

  testWidgets('without internet the page says so and can be asked again', (t) async {
    final fake = Fake()..down = true;
    await show(t, fake, page);
    expect(find.text('Try again'), findsOneWidget);
    fake.down = false;
    await t.tap(find.text('Try again'));
    await t.pumpAndSettle();
    expect(find.text(_name), findsOneWidget);
  });
}
