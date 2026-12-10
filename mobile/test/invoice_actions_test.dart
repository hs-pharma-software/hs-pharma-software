import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/local_store.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/sales_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const allCan = ['markPaid', 'edit', 'clone', 'delete', 'challan', 'issueChallan', 'warranty', 'pdf', 'whatsapp'];

Map<String, dynamic> row(String id, int no, String customer, double payable, double paid) =>
    {'id': id, 'invoiceNo': no, 'date': '2026-12-08', 'customer': customer, 'payable': payable, 'paid': paid, 'balance': payable - paid};

/// MAVIN.pk with one unpaid and one paid invoice; [sent] keeps what the app posts.
MockClient server(List<Map<String, dynamic>> sent, {List<String> can = allCan, List<Uri>? asked}) {
  var paid = 100.0;
  return MockClient((req) async {
    http.Response ok(Object body) => http.Response(jsonEncode(body), 200);
    if (req.method == 'POST') {
      sent.add(jsonDecode(req.body) as Map<String, dynamic>);
      paid = 45000;
      return ok({'message': 'Marked paid.'});
    }
    asked?.add(req.url);
    if (req.url.path == '/api/app/invoices/') {
      if (req.url.queryParameters['id'] != null) {
        return ok({
          ...row('i1', 1042, 'Al-Noor Builders (Pvt) Limited', 45000, paid),
          'type': 'general',
          'challanDate': null,
          'can': {for (final c in can) c: c != 'markPaid' || paid < 45000},
          'phone': '03001234567',
          'total': 45000,
          'discount': 0,
          'charges': 0,
          'items': [
            {'productId': 'p1', 'product': 'Cable 7/29 copper, 90 metre coil', 'qty': 3, 'packing': 1, 'bonus': 0, 'price': 12000, 'discount': 0, 'tax': 0, 'total': 36000},
            {'productId': 'p2', 'product': 'Distribution board 12 way', 'qty': 2, 'packing': 1, 'bonus': 0, 'price': 4500, 'discount': 0, 'tax': 0, 'total': 9000},
          ],
        });
      }
      return ok({
        'rows': [row('i1', 1042, 'Al-Noor Builders (Pvt) Limited', 45000, paid), row('i2', 1041, 'Walk-in', 1250, 1250)],
        'nextOffset': null,
      });
    }
    return http.Response(jsonEncode({'error': 'not in this test'}), 404);
  });
}

Widget app(MockClient client, Widget home, {double textScale = 1}) {
  final state = AppState(api: Api(client: client)..token = 'tok', stores: (_) => MemoryStore())
    ..boot = Bootstrap.fromJson({
      'user': {'name': 'Owner', 'role': 'owner'},
      'business': {'name': 'Hadayat Electric Works', 'type': 'contractor', 'typeLabel': 'Contractor'},
      'sections': [
        {'key': 'invoices', 'label': 'Invoices', 'path': '/invoices', 'children': []},
      ],
    });
  return AppScope(
    state: state,
    child: MaterialApp(
      theme: mavinTheme(),
      debugShowCheckedModeBanner: false,
      builder: (c, child) => MediaQuery(data: MediaQuery.of(c).copyWith(textScaler: TextScaler.linear(textScale)), child: child!),
      home: home,
    ),
  );
}

void phone(WidgetTester t, [Size size = const Size(412, 915)]) {
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
}

void main() {
  testWidgets('an unpaid invoice is marked paid from the list', (t) async {
    phone(t);
    final sent = <Map<String, dynamic>>[];
    await t.pumpWidget(app(server(sent), const SalesScreen()));
    await t.pumpAndSettle();
    expect(find.text('Due Rs 44,900'), findsOneWidget);
    await t.tap(find.text('Mark paid'));
    await t.pumpAndSettle();
    expect(find.text('Recorded as received'), findsOneWidget);
    await t.tap(find.text('Mark paid').last);
    await t.pumpAndSettle();
    expect(sent.single['page'], '/invoices/actions');
    expect(sent.single['op'], 'markPaid');
    expect(sent.single['args'], {'id': 'i1'});
    expect(sent.single['clientId'], isNotNull);
    expect(find.text('Due Rs 44,900'), findsNothing);
    expect(find.text('Mark paid'), findsNothing);
  });

  testWidgets('Unpaid asks the server for unpaid invoices only', (t) async {
    phone(t);
    final asked = <Uri>[];
    await t.pumpWidget(app(server([], asked: asked), const SalesScreen()));
    await t.pumpAndSettle();
    await t.tap(find.text('Unpaid'));
    await t.pumpAndSettle();
    expect(asked.last.queryParameters['status'], 'due');
  });

  testWidgets('the invoice shows every action a contractor has', (t) async {
    phone(t);
    await t.pumpWidget(app(server([]), const InvoiceDetailScreen(id: 'i1', no: 1042)));
    await t.pumpAndSettle();
    for (final label in ['Mark paid · Rs 44,900', 'WhatsApp', 'PDF', 'Print', 'Edit', 'Clone', 'Delivery challan', 'Warranty']) {
      expect(find.text(label), findsOneWidget, reason: label);
    }
    await t.scrollUntilVisible(find.text('Delete invoice'), 300);
    await t.tap(find.text('Delete invoice'));
    await t.pumpAndSettle();
    expect(find.text('Delete invoice #1042?'), findsOneWidget);
  });

  testWidgets('a login without permissions sees no way to change the invoice', (t) async {
    phone(t);
    await t.pumpWidget(app(server([], can: const ['pdf']), const InvoiceDetailScreen(id: 'i1')));
    await t.pumpAndSettle();
    expect(find.text('PDF'), findsOneWidget);
    for (final label in ['Edit', 'Clone', 'Delivery challan', 'Warranty', 'WhatsApp', 'Delete invoice']) {
      expect(find.text(label), findsNothing, reason: label);
    }
    expect(find.textContaining('Mark paid'), findsNothing);
  });

  for (final size in const [Size(320, 568), Size(915, 412), Size(800, 1280)]) {
    testWidgets('list, actions and invoice fit ${size.width.toInt()}x${size.height.toInt()} with large text', (t) async {
      phone(t, size);
      await t.pumpWidget(app(server([]), const SalesScreen(), textScale: 1.5));
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('Actions').first);
      await t.pumpAndSettle();
      expect(find.text('View'), findsOneWidget);
      await t.tap(find.text('View'));
      await t.pumpAndSettle();
      await t.fling(find.byType(ListView).last, const Offset(0, -4000), 8000);
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    });
  }
}
