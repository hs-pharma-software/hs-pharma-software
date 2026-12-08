import 'api.dart';
import 'doc_id.dart';
import 'local_store.dart';
import 'send_queue.dart';

export 'send_queue.dart';

/// Distributor purchases: what is cached, what is being typed and what waits to
/// be sent. All figures and rules are the server's (src/server/appDist.ts).
double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;
String? _str(Object? v) => v == null || '$v'.isEmpty ? null : '$v';
/// A number as a person would type it: no trailing ".0", no floating-point tail.
String plain(num v) {
  final r = double.parse(v.toStringAsFixed(4));
  return r == r.roundToDouble() ? r.toInt().toString() : r.toString();
}

class DistProduct {
  DistProduct({required this.id, required this.code, required this.name, this.barcode, this.company = '', this.unit = '', this.cost = 0, this.stock = 0});
  factory DistProduct.fromJson(Map<String, dynamic> j) => DistProduct(
        id: '${j['id']}',
        code: '${j['code'] ?? ''}',
        name: '${j['name']}',
        barcode: _str(j['barcode']),
        company: '${j['company'] ?? ''}',
        unit: '${j['unit'] ?? ''}',
        cost: _num(j['cost']),
        stock: _num(j['stock']),
      );
  final String id, code, name, company, unit;
  final String? barcode;
  final double cost, stock;
}

class DistCompany {
  DistCompany(this.id, this.name);
  final String id, name;
}

class DistCatalog {
  DistCatalog({required this.companies, required this.products, required this.can});
  factory DistCatalog.fromJson(Map<String, dynamic> j) => DistCatalog(
        companies: [for (final c in (j['companies'] as List? ?? const [])) DistCompany('${(c as Map)['id']}', '${c['name']}')],
        products: [for (final p in (j['products'] as List? ?? const [])) DistProduct.fromJson(p as Map<String, dynamic>)],
        can: {for (final e in (j['can'] as Map? ?? const {}).entries) '${e.key}': e.value == true},
      );
  final List<DistCompany> companies;
  final List<DistProduct> products;
  final Map<String, bool> can;

  bool allows(String permission) => can[permission] == true;

  DistProduct? byCode(String code) => productByCode(products, code);
  List<DistProduct> search(String query, {int limit = 30}) => searchProducts(products, query, limit: limit);
}

/// The product with this barcode, else with this product code (as the website's picker matches).
P? productByCode<P extends DistProduct>(List<P> products, String code) {
  final c = code.trim().toUpperCase();
  if (c.isEmpty) return null;
  for (final p in products) {
    if (p.barcode?.toUpperCase() == c) return p;
  }
  for (final p in products) {
    if (p.code.toUpperCase() == c) return p;
  }
  return null;
}

/// Every typed word somewhere in the name, code, barcode or company.
List<P> searchProducts<P extends DistProduct>(List<P> products, String query, {int limit = 30}) {
  final words = query.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
  if (words.isEmpty) return const [];
  final out = <P>[];
  for (final p in products) {
    final all = '${p.name} ${p.code} ${p.barcode ?? ''} ${p.company}'.toLowerCase();
    if (words.every(all.contains)) {
      out.add(p);
      if (out.length == limit) break;
    }
  }
  return out;
}

/// A camera reports the same barcode many times a second. A code counts once,
/// and again only after it has been out of view for a moment.
class ScanGate {
  ScanGate({this.pause = const Duration(milliseconds: 1500)});
  final Duration pause;
  final Map<String, DateTime> _seen = {};

  bool accept(String code, DateTime now) {
    final last = _seen[code];
    _seen[code] = now;
    return last == null || now.difference(last) > pause;
  }
}

/// One purchase line as typed (text, so nothing changes under the person's fingers).
class DraftLine {
  DraftLine({required this.productId, required this.name, this.unit = '', this.qty = '1', this.bonus = '', this.cost = '', this.discPct = '', this.extraPct = '', this.discount = '', this.tax = '', this.batch = '', this.expiry = ''});
  factory DraftLine.of(DistProduct p) => DraftLine(productId: p.id, name: p.name, unit: p.unit, cost: p.cost > 0 ? plain(p.cost) : '');
  factory DraftLine.fromJson(Map<String, dynamic> j) {
    String s(String k) => '${j[k] ?? ''}';
    return DraftLine(
        productId: s('productId'), name: s('name'), unit: s('unit'), qty: s('qty'), bonus: s('bonus'), cost: s('cost'),
        discPct: s('discPct'), extraPct: s('extraPct'), discount: s('discount'), tax: s('tax'), batch: s('batch'), expiry: s('expiry'));
  }
  final String productId, name, unit;
  String qty, bonus, cost, discPct, extraPct, discount, tax, batch, expiry;

  Map<String, dynamic> toJson() => {
        'productId': productId, 'name': name, 'unit': unit, 'qty': qty, 'bonus': bonus, 'cost': cost,
        'discPct': discPct, 'extraPct': extraPct, 'discount': discount, 'tax': tax, 'batch': batch, 'expiry': expiry,
      };
}

class PurchaseDraft implements Sendable {
  PurchaseDraft({String? clientId, this.supplierId = '', this.supplierName = '', this.invoiceNo = '', this.paid = '', this.method = 'cash', List<DraftLine>? lines})
      : clientId = clientId ?? newDocId(),
        lines = lines ?? [];
  factory PurchaseDraft.fromJson(Map<String, dynamic> j) => PurchaseDraft(
        clientId: _str(j['clientId']),
        supplierId: '${j['supplierId'] ?? ''}',
        supplierName: '${j['supplierName'] ?? ''}',
        invoiceNo: '${j['invoiceNo'] ?? ''}',
        paid: '${j['paid'] ?? ''}',
        method: '${j['method'] ?? 'cash'}',
        lines: [for (final l in (j['lines'] as List? ?? const [])) DraftLine.fromJson(l as Map<String, dynamic>)],
      );

  @override
  final String clientId;
  @override
  Map<String, dynamic> get request => {'action': 'purchase', 'clientId': clientId, 'input': toInput()};
  String supplierId, supplierName, invoiceNo, paid, method;
  final List<DraftLine> lines;

  bool get isEmpty => lines.isEmpty && supplierId.isEmpty && invoiceNo.isEmpty;

  /// A scan: one more of a line already there without a batch, else a new line. Returns that line.
  DraftLine scanned(DistProduct p) {
    for (final l in lines) {
      if (l.productId == p.id && l.batch.isEmpty) {
        l.qty = plain((double.tryParse(l.qty) ?? 0) + 1);
        return l;
      }
    }
    final l = DraftLine.of(p);
    lines.add(l);
    return l;
  }

  /// Why it cannot be sent yet, in words, or null.
  String? get problem {
    if (supplierId.isEmpty) return 'Choose the company (supplier).';
    if (lines.isEmpty) return 'Add at least one product.';
    for (final l in lines) {
      if ((double.tryParse(l.qty) ?? 0) <= 0) return 'Enter a quantity for ${l.name}.';
      if (double.tryParse(l.cost) == null) return 'Enter the purchase rate of ${l.name}.';
    }
    return null;
  }

  Map<String, dynamic> toInput() {
    double n(String s) => double.tryParse(s.trim()) ?? 0;
    String? t(String s) => s.trim().isEmpty ? null : s.trim();
    return {
      'supplierId': supplierId,
      'supplierInvoiceNo': t(invoiceNo),
      'lines': [
        for (final l in lines)
          {
            'productId': l.productId, 'qty': n(l.qty), 'bonusQty': n(l.bonus), 'cost': n(l.cost), 'discPct': n(l.discPct),
            'extraDiscPct': n(l.extraPct), 'discount': n(l.discount), 'taxRate': n(l.tax), 'batchNo': t(l.batch), 'expiry': t(l.expiry),
          },
      ],
      if (n(paid) > 0) 'payments': [{'method': method, 'amount': n(paid)}],
    };
  }

  @override
  Map<String, dynamic> toJson() => {
        'clientId': clientId, 'supplierId': supplierId, 'supplierName': supplierName, 'invoiceNo': invoiceNo, 'paid': paid, 'method': method,
        'lines': [for (final l in lines) l.toJson()],
      };
}

typedef QueuedPurchase = Queued<PurchaseDraft>;

class PurchaseQueue extends SendQueue<PurchaseDraft> {
  PurchaseQueue(LocalStore store, Api api) : super(store, api, 'purchase_queue', PurchaseDraft.fromJson);
}
