/// What the app reads from MAVIN.pk (src/server/appReads.ts on the server).
library;

double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
String? _str(Object? v) => v == null || v == '' ? null : '$v';

class Section {
  Section({required this.key, required this.label, required this.path, required this.native, required this.children});
  factory Section.fromJson(Map<String, dynamic> j) => Section(
        key: '${j['key']}',
        label: '${j['label']}',
        path: '${j['path']}',
        native: j['native'] == true,
        children: [
          for (final c in (j['children'] as List? ?? const []))
            SectionChild(key: _str((c as Map)['key']), label: '${c['label']}', path: '${c['path']}'),
        ],
      );
  final String key;
  final String label;
  final String path;
  final bool native;
  final List<SectionChild> children;
}

class SectionChild {
  SectionChild({required this.key, required this.label, required this.path});
  final String? key;
  final String label;
  final String path;
}

class Branch {
  Branch({required this.id, required this.name, required this.isMain, required this.status});
  final String id;
  final String name;
  final bool isMain;
  final String status;
}

class Bootstrap {
  Bootstrap({
    this.userId = '',
    this.businessId = '',
    required this.userName,
    required this.role,
    required this.businessName,
    required this.businessType,
    required this.businessTypeLabel,
    required this.logo,
    required this.sections,
    required this.deniedActions,
    required this.costHidden,
    required this.branches,
    required this.activeBranch,
    required this.canSwitchBranch,
    required this.billoriEnabled,
    this.screens = const [],
  });

  factory Bootstrap.fromJson(Map<String, dynamic> j) {
    final b = j['business'] as Map<String, dynamic>? ?? const {};
    final u = j['user'] as Map<String, dynamic>? ?? const {};
    final br = j['branches'] as Map<String, dynamic>? ?? const {};
    final s = j['settings'] as Map<String, dynamic>? ?? const {};
    return Bootstrap(
      userId: '${u['id'] ?? ''}',
      businessId: '${b['id'] ?? ''}',
      userName: '${u['name'] ?? ''}',
      role: '${u['role'] ?? ''}',
      businessName: '${b['name'] ?? ''}',
      businessType: '${b['type'] ?? ''}',
      businessTypeLabel: '${b['typeLabel'] ?? ''}',
      logo: _str(b['logo']),
      sections: [for (final x in (j['sections'] as List? ?? const [])) Section.fromJson(x as Map<String, dynamic>)],
      deniedActions: [for (final x in (j['deniedActions'] as List? ?? const [])) '$x'],
      costHidden: j['costHidden'] == true,
      branches: [
        for (final x in (br['list'] as List? ?? const []))
          Branch(id: '${(x as Map)['id']}', name: '${x['name']}', isMain: x['isMain'] == true, status: '${x['status']}'),
      ],
      activeBranch: _str(br['active']),
      canSwitchBranch: br['canSwitch'] == true,
      billoriEnabled: s['billoriEnabled'] == true,
      screens: [for (final x in (j['screens'] as List? ?? const [])) '$x'],
    );
  }

  final String userId;
  final String businessId;
  final String userName;
  final String role;
  final String businessName;
  final String businessType;
  final String businessTypeLabel;
  final String? logo;
  final List<Section> sections;
  final List<String> deniedActions;
  final bool costHidden;
  final List<Branch> branches;
  final String? activeBranch;
  final bool canSwitchBranch;
  final bool billoriEnabled;

  /// Website pages the app draws from MAVIN.pk's description of them.
  final List<String> screens;

  Section? section(String key) {
    for (final s in sections) {
      if (s.key == key) return s;
    }
    return null;
  }

  /// A distributor's menu has the page (its sections have their own keys).
  bool hasPage(String path) => sections.any((s) => s.path == path || s.path == '$path/' || s.children.any((c) => c.path == path || c.path == '$path/'));

  /// Has a sales page: Create Invoice, or a distributor's New invoice.
  bool get canSell => section('invoices') != null || section('dist_sales') != null;

  bool get canBuy => section('purchase') != null || (businessType == 'distributor' && hasPage('/dist/purchases'));

  String get branchName {
    for (final b in branches) {
      if (b.id == activeBranch) return b.name;
    }
    return branches.isEmpty ? '' : branches.first.name;
  }
}

class ProductRow {
  ProductRow({required this.id, required this.name, required this.qty, required this.salePrice, this.unit, this.packing = 1, this.barcode});
  factory ProductRow.fromJson(Map<String, dynamic> j) => ProductRow(
        id: '${j['id']}',
        name: '${j['name']}',
        qty: _num(j['qty']),
        salePrice: _num(j['salePrice']),
        unit: _str(j['unit']),
        packing: _num(j['packing']) > 0 ? _num(j['packing']) : 1,
        barcode: _str(j['barcode']),
      );
  final String id;
  final String name;
  final String? barcode;
  final double qty;
  final double salePrice;
  final String? unit;

  /// Units in one pack (1 when sold whole).
  final double packing;
}

class Party {
  Party({required this.id, required this.name, this.phone, this.detail, this.extraDiscount = false});
  factory Party.fromJson(Map<String, dynamic> j) => Party(id: '${j['id']}', name: '${j['name']}', phone: _str(j['phone']), detail: _str(j['detail']), extraDiscount: j['extraDiscount'] == true);
  final String id;
  final String name;
  final String? phone;
  final String? detail;

  /// A customer the owner allowed an Extra Discount: the invoice shows Extra Disc % for them.
  final bool extraDiscount;
}

/// A sale or purchase as the server works it out (preview) before saving.
class DocTotals {
  DocTotals({required this.subtotal, required this.discount, required this.tax, required this.payable, required this.lines, this.details = const []});
  factory DocTotals.fromJson(Map<String, dynamic> j) => DocTotals(
        subtotal: _num(j['subtotal']),
        discount: _num(j['discount']),
        tax: _num(j['tax']),
        payable: _num(j['payable']),
        lines: [for (final x in (j['lines'] as List? ?? const [])) _num((x as Map)['total'])],
        details: [
          for (final x in (j['lines'] as List? ?? const []))
            LineInfo(
              price: (x as Map)['price'] == null ? null : _num(x['price']),
              taxPct: x['taxPct'] == null ? null : _num(x['taxPct']),
              discountPct: x['discountPct'] == null ? null : _num(x['discountPct']),
              extraPct: x['extraPct'] == null ? null : _num(x['extraPct']),
              batch: _str(x['batch']),
              avail: x['avail'] == null ? null : _num(x['avail']),
            ),
        ],
      );
  final double subtotal;
  final double discount;
  final double tax;
  final double payable;
  final List<double> lines;

  /// Sale preview: each line's price, Tax %, Disc %, batch and Avail (in the line's unit).
  final List<LineInfo> details;
}

class LineInfo {
  const LineInfo({this.price, this.taxPct, this.discountPct, this.extraPct, this.batch, this.avail});
  final double? price;
  final double? taxPct;
  final double? discountPct;
  final double? extraPct;
  final String? batch;
  final double? avail;
}

class ProductPage {
  ProductPage({required this.rows, required this.nextOffset});
  factory ProductPage.fromJson(Map<String, dynamic> j) => ProductPage(
        rows: [for (final x in (j['rows'] as List? ?? const [])) ProductRow.fromJson(x as Map<String, dynamic>)],
        nextOffset: j['nextOffset'] is num ? (j['nextOffset'] as num).toInt() : null,
      );
  final List<ProductRow> rows;
  final int? nextOffset;
}

class Batch {
  Batch({required this.batchNo, required this.expiry, required this.qty, required this.purchasePrice});
  final String? batchNo;
  final String? expiry;
  final double qty;

  /// Null: hidden from this login.
  final double? purchasePrice;
}

class ProductDetail {
  ProductDetail({
    required this.id,
    required this.name,
    required this.barcode,
    required this.company,
    required this.category,
    required this.packing,
    required this.unit,
    required this.salePrice,
    required this.mrp,
    required this.qty,
    required this.batches,
  });
  factory ProductDetail.fromJson(Map<String, dynamic> j) => ProductDetail(
        id: '${j['id']}',
        name: '${j['name']}',
        barcode: _str(j['barcode']),
        company: _str(j['company']),
        category: _str(j['category']),
        packing: _num(j['packing']),
        unit: _str(j['unit']),
        salePrice: _num(j['salePrice']),
        mrp: _num(j['mrp']),
        qty: _num(j['qty']),
        batches: [
          for (final x in (j['batches'] as List? ?? const []))
            Batch(
              batchNo: _str((x as Map)['batchNo']),
              expiry: _str(x['expiry']),
              qty: _num(x['qty']),
              purchasePrice: x['purchasePrice'] == null ? null : _num(x['purchasePrice']),
            ),
        ],
      );
  final String id;
  final String name;
  final String? barcode;
  final String? company;
  final String? category;
  final double packing;
  final String? unit;
  final double salePrice;
  final double mrp;
  final double qty;
  final List<Batch> batches;
}

class Dashboard {
  Dashboard({
    required this.sales,
    required this.invoiceCount,
    required this.expenses,
    required this.cashIn,
    required this.cashOut,
    required this.lowStock,
    required this.expiring,
    required this.recent,
    this.receivable = 0,
    this.payable = 0,
    this.products = 0,
    this.customers = 0,
    this.suppliers = 0,
    this.topSelling = const [],
    this.today = '',
  });
  factory Dashboard.fromJson(Map<String, dynamic> j) {
    final s = j['summary'] as Map<String, dynamic>? ?? const {};
    final t = j['totals'] as Map<String, dynamic>? ?? const {};
    return Dashboard(
      today: '${j['today'] ?? ''}',
      receivable: _num(t['receivable']),
      payable: _num(t['payable']),
      products: _num(t['products']).toInt(),
      customers: _num(t['customers']).toInt(),
      suppliers: _num(t['suppliers']).toInt(),
      topSelling: [
        for (final x in (j['topSelling'] as List? ?? const [])) (id: '${(x as Map)['id']}', name: '${x['name']}', qty: _num(x['qty']), sales: _num(x['sales'])),
      ],
      sales: _num(s['sales']),
      invoiceCount: _num(s['invoiceCount']).toInt(),
      expenses: _num(s['expenses']),
      cashIn: _num(s['cashIn']),
      cashOut: _num(s['cashOut']),
      lowStock: [for (final x in (j['lowStock'] as List? ?? const [])) (id: '${(x as Map)['id']}', name: '${x['name']}', qty: _num(x['qty']))],
      expiring: [
        for (final x in (j['expiring'] as List? ?? const []))
          (product: '${(x as Map)['product']}', batchNo: _str(x['batchNo']), expiry: '${x['expiry']}', qty: _num(x['qty'])),
      ],
      recent: [
        for (final x in (j['recentInvoices'] as List? ?? const []))
          (id: '${(x as Map)['id']}', no: x['invoiceNo'] is num ? (x['invoiceNo'] as num).toInt() : null, customer: '${x['customer']}', total: _num(x['total']), balance: _num(x['balance']), date: '${x['date'] ?? ''}'),
      ],
    );
  }
  final double sales;
  final int invoiceCount;
  final double expenses;
  final double cashIn;
  final double cashOut;
  final List<({String id, String name, double qty})> lowStock;
  final List<({String product, String? batchNo, String expiry, double qty})> expiring;
  final List<({String id, int? no, String customer, double total, double balance, String date})> recent;
  final double receivable;
  final double payable;
  final int products;
  final int customers;
  final int suppliers;
  final List<({String id, String name, double qty, double sales})> topSelling;

  /// The business's today (Pakistan), from MAVIN.pk.
  final String today;
}

class InvoiceRow {
  InvoiceRow({required this.id, required this.no, required this.date, required this.customer, required this.payable, required this.paid, required this.balance, this.fbrNo});
  factory InvoiceRow.fromJson(Map<String, dynamic> j) => InvoiceRow(
        id: '${j['id']}',
        no: j['invoiceNo'] is num ? (j['invoiceNo'] as num).toInt() : null,
        date: '${j['date'] ?? ''}',
        customer: '${j['customer'] ?? 'Walk-in'}',
        payable: _num(j['payable']),
        paid: _num(j['paid']),
        balance: _num(j['balance']),
        fbrNo: _str(j['fbrNo']),
      );
  final String id;
  final int? no;
  final String date;
  final String customer;
  final double payable;
  final double paid;
  final double balance;
  final String? fbrNo;
}

class InvoicePage {
  InvoicePage({required this.rows, required this.nextOffset});
  factory InvoicePage.fromJson(Map<String, dynamic> j) => InvoicePage(
        rows: [for (final x in (j['rows'] as List? ?? const [])) InvoiceRow.fromJson(x as Map<String, dynamic>)],
        nextOffset: j['nextOffset'] is num ? (j['nextOffset'] as num).toInt() : null,
      );
  final List<InvoiceRow> rows;
  final int? nextOffset;
}

class InvoiceItem {
  InvoiceItem({this.productId, required this.product, this.batchNo, required this.qty, required this.packing, required this.bonus, required this.price, required this.discount, required this.tax, required this.total});
  final String? productId;
  final String product;
  final String? batchNo;

  /// In packs; a loose sale is a fraction of a pack.
  final double qty;
  final double packing;
  final double bonus;

  /// Per pack.
  final double price;
  final double discount;
  final double tax;
  final double total;
}

class InvoiceDetail {
  InvoiceDetail({required this.head, this.phone, this.salesman, required this.total, required this.discount, required this.charges, required this.items, this.type = '', this.challanDate, this.printWithoutDate = false, this.can = const {}});
  factory InvoiceDetail.fromJson(Map<String, dynamic> j) => InvoiceDetail(
        head: InvoiceRow.fromJson(j),
        type: '${j['type'] ?? ''}',
        challanDate: _str(j['challanDate']),
        printWithoutDate: j['printWithoutDate'] == true,
        can: {for (final e in (j['can'] as Map? ?? const {}).entries) if (e.value == true) '${e.key}'},
        phone: _str(j['phone']),
        salesman: _str(j['salesman']),
        total: _num(j['total']),
        discount: _num(j['discount']),
        charges: _num(j['charges']),
        items: [
          for (final x in (j['items'] as List? ?? const []))
            InvoiceItem(
              productId: _str((x as Map)['productId']),
              product: '${x['product']}',
              batchNo: _str(x['batchNo']),
              qty: _num(x['qty']),
              packing: _num(x['packing']) > 0 ? _num(x['packing']) : 1,
              bonus: _num(x['bonus']),
              price: _num(x['price']),
              discount: _num(x['discount']),
              tax: _num(x['tax']),
              total: _num(x['total']),
            ),
        ],
      );
  final InvoiceRow head;
  final String type;
  final String? challanDate;
  final bool printWithoutDate;

  /// What this login may do with the invoice (src/server/appInvoiceCan.ts).
  final Set<String> can;
  final String? phone;
  final String? salesman;
  final double total;
  final double discount;
  final double charges;
  final List<InvoiceItem> items;
}
