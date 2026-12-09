import 'api.dart';
import 'dist.dart';
import 'doc_id.dart';
import 'local_store.dart';

export 'dist.dart' show DistProduct, Queued, SendState, plain;

/// Distributor sales invoices and bookings: what is cached for selling, what is
/// being typed and what waits to be sent. Prices, schemes, tax, stock and every
/// permission are decided by the server (src/server/appDistSales.ts).
double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;
String? _str(Object? v) => v == null || '$v'.isEmpty ? null : '$v';
List<Map<String, dynamic>> _maps(Object? v) => (v as List? ?? const []).cast<Map<String, dynamic>>();

class SellProduct extends DistProduct {
  SellProduct({required super.id, required super.code, required super.name, super.barcode, super.company, super.unit, super.stock, this.price = 0, this.companyId = ''});
  factory SellProduct.fromJson(Map<String, dynamic> j) => SellProduct(
        id: '${j['id']}',
        code: '${j['code'] ?? ''}',
        name: '${j['name']}',
        barcode: _str(j['barcode']),
        company: '${j['company'] ?? ''}',
        unit: '${j['unit'] ?? ''}',
        stock: _num(j['stock']),
        price: _num(j['price']),
        companyId: '${j['companyId'] ?? ''}',
      );
  final double price;
  final String companyId;
}

class SellCustomer {
  SellCustomer.fromJson(Map<String, dynamic> j)
      : id = '${j['id']}',
        code = '${j['code'] ?? ''}',
        name = '${j['name']}',
        mobile = '${j['mobile'] ?? ''}',
        address = '${j['address'] ?? ''}';
  final String id, code, name, mobile, address;
}

class SellCatalog {
  SellCatalog.fromJson(Map<String, dynamic> j)
      : can = {for (final e in (j['can'] as Map? ?? const {}).entries) '${e.key}': e.value == true},
        salesmanId = _str((j['salesman'] as Map?)?['id']),
        locationRequired = (j['location'] as Map?)?['requiredForBooking'] == true || (j['location'] as Map?)?['atCustomer'] == true,
        customers = [for (final c in _maps(j['customers'])) SellCustomer.fromJson(c)],
        schemes = _maps(j['schemes']),
        products = _allowed([for (final p in _maps(j['products'])) SellProduct.fromJson(p)], ((j['salesman'] as Map?)?['companyIds'] as List? ?? const []));

  /// A salesman assigned to some companies sells only their products.
  static List<SellProduct> _allowed(List<SellProduct> all, List<dynamic> companies) =>
      companies.isEmpty ? all : all.where((p) => companies.contains(p.companyId)).toList();

  final Map<String, bool> can;
  final String? salesmanId;
  final bool locationRequired;
  final List<SellCustomer> customers;
  final List<SellProduct> products;
  final List<Map<String, dynamic>> schemes;

  bool allows(String permission) => can[permission] == true;
  SellProduct? byCode(String code) => productByCode(products, code);
  List<SellProduct> search(String query) => searchProducts(products, query);
  SellProduct? product(String id) => products.where((p) => p.id == id).firstOrNull;

  /// The company's offers on a product, in words, or null. The server applies them.
  String? offer(String productId) {
    final parts = <String>[
      for (final s in schemes)
        if (s['productId'] == productId)
          [
            if (_num(s['bonusQty']) > 0) '${plain(_num(s['minQty']))}+${plain(_num(s['bonusQty']))} free',
            if (_num(s['extraPct']) > 0) '${plain(_num(s['extraPct']))}% extra on ${plain(_num(s['minQty']))}+',
          ].join(', '),
    ].where((x) => x.isNotEmpty);
    return parts.isEmpty ? null : parts.join(' · ');
  }
}

/// One line as typed. Blank bonus and extra % are left to the company's scheme,
/// and a blank price to the trade price.
class OrderLine {
  OrderLine({required this.productId, required this.name, this.unit = '', this.qty = '1', this.bonus = '', this.price = '', this.discPct = '', this.extraPct = '', this.discount = '', this.batch = '', this.expiry = ''});
  factory OrderLine.of(SellProduct p) => OrderLine(productId: p.id, name: p.name, unit: p.unit);
  factory OrderLine.fromJson(Map<String, dynamic> j) {
    String s(String k) => '${j[k] ?? ''}';
    return OrderLine(
        productId: s('productId'), name: s('name'), unit: s('unit'), qty: s('qty'), bonus: s('bonus'), price: s('price'),
        discPct: s('discPct'), extraPct: s('extraPct'), discount: s('discount'), batch: s('batch'), expiry: s('expiry'));
  }
  final String productId, name, unit;
  String qty, bonus, price, discPct, extraPct, discount, batch, expiry;

  Map<String, dynamic> toJson() => {
        'productId': productId, 'name': name, 'unit': unit, 'qty': qty, 'bonus': bonus, 'price': price,
        'discPct': discPct, 'extraPct': extraPct, 'discount': discount, 'batch': batch, 'expiry': expiry,
      };

  Map<String, dynamic> toInput() {
    double? n(String s) => double.tryParse(s.trim());
    return {
      'productId': productId,
      'qty': n(qty) ?? 0,
      'bonusQty': ?n(bonus),
      'price': ?n(price),
      'discPct': ?n(discPct),
      'extraDiscPct': ?n(extraPct),
      'discount': ?n(discount),
      if (batch.isNotEmpty) 'batchNo': batch,
      if (expiry.isNotEmpty) 'expiry': expiry,
    };
  }
}

enum OrderKind { sale, booking }

class OrderDraft implements Sendable {
  OrderDraft({required this.kind, String? clientId, this.customerId = '', this.customerName = '', this.billDiscount = '', this.paid = '', this.method = 'cash', this.notes = '', this.whtRate = '', this.whtReason = '', this.submit = false, List<OrderLine>? lines})
      : clientId = clientId ?? newDocId(),
        lines = lines ?? [];
  factory OrderDraft.fromJson(Map<String, dynamic> j) {
    String s(String k) => '${j[k] ?? ''}';
    return OrderDraft(
        kind: OrderKind.values.asNameMap()[s('kind')] ?? OrderKind.booking,
        clientId: _str(j['clientId']),
        customerId: s('customerId'), customerName: s('customerName'), billDiscount: s('billDiscount'), paid: s('paid'),
        method: _str(j['method']) ?? 'cash', notes: s('notes'), whtRate: s('whtRate'), whtReason: s('whtReason'),
        submit: j['submit'] == true,
        lines: [for (final l in _maps(j['lines'])) OrderLine.fromJson(l)]);
  }

  final OrderKind kind;
  @override
  final String clientId;
  String customerId, customerName, billDiscount, paid, method, notes, whtRate, whtReason;

  /// A booking: send it to the store keeper, not only keep it as a draft.
  bool submit;
  final List<OrderLine> lines;

  bool get isEmpty => lines.isEmpty && customerId.isEmpty;

  /// A scan: one more of a line already there, else a new line. Returns that line.
  OrderLine scanned(SellProduct p) {
    for (final l in lines) {
      if (l.productId == p.id && l.batch.isEmpty) {
        l.qty = plain((double.tryParse(l.qty) ?? 0) + 1);
        return l;
      }
    }
    final l = OrderLine.of(p);
    lines.add(l);
    return l;
  }

  /// Why it cannot be sent yet, in words, or null.
  String? get problem {
    if (customerId.isEmpty) return 'Choose the customer.';
    if (lines.isEmpty) return 'Add at least one product.';
    for (final l in lines) {
      if ((double.tryParse(l.qty) ?? 0) <= 0) return 'Enter a quantity for ${l.name}.';
    }
    if (whtRate.trim().isNotEmpty && whtReason.trim().isEmpty) return 'Give the reason for changing the withholding rate.';
    return null;
  }

  Map<String, dynamic> toInput() {
    double n(String s) => double.tryParse(s.trim()) ?? 0;
    String? t(String s) => s.trim().isEmpty ? null : s.trim();
    final input = <String, dynamic>{'customerId': customerId, 'lines': [for (final l in lines) l.toInput()]};
    if (kind == OrderKind.booking) return input..['notes'] = t(notes);
    return input
      ..['description'] = t(notes)
      ..['billDiscount'] = n(billDiscount)
      ..addAll({
        if (whtRate.trim().isNotEmpty) 'wht': {'rate': n(whtRate), 'reason': whtReason.trim()},
        if (n(paid) > 0) 'payments': [{'method': method, 'amount': n(paid)}],
      });
  }

  @override
  Map<String, dynamic> get request => {'action': kind.name, 'clientId': clientId, 'input': toInput(), if (kind == OrderKind.booking) 'submit': submit};

  @override
  Map<String, dynamic> toJson() => {
        'kind': kind.name, 'clientId': clientId, 'customerId': customerId, 'customerName': customerName, 'billDiscount': billDiscount,
        'paid': paid, 'method': method, 'notes': notes, 'whtRate': whtRate, 'whtReason': whtReason, 'submit': submit,
        'lines': [for (final l in lines) l.toJson()],
      };
}

typedef QueuedOrder = Queued<OrderDraft>;

/// Invoices and bookings waiting on this phone.
class OrderQueue extends SendQueue<OrderDraft> {
  OrderQueue(LocalStore store, Api api) : super(store, api, 'order_queue', OrderDraft.fromJson);
}

/// A payment or a return that may or may not have reached MAVIN.pk is kept with
/// its id; sending that same one again can never record it twice.
class OneSend {
  OneSend(this.store, this.api, this.name, {this.path = '/api/app/dist/'});
  final LocalStore store;
  final Api api;
  final String name;
  final String path;

  Future<Map<String, dynamic>?> unfinished() => store.read(name);

  /// Throws [ApiException]. When the outcome is unknown the request is kept; a
  /// refusal drops it, so the next one is new.
  Future<Map<String, dynamic>> send(String action, Map<String, dynamic> input) async {
    final kept = await store.read(name);
    final body = kept ?? {'action': action, 'clientId': newDocId(), 'input': input};
    await store.write(name, body);
    try {
      final r = await api.post(path, body);
      await store.delete(name);
      return r;
    } on ApiException catch (e) {
      final status = e.status;
      if (!e.offline && status != null && status != 401 && status < 500) await store.delete(name);
      rethrow;
    }
  }

  Future<void> forget() => store.delete(name);
}
