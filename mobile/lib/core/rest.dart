import 'api.dart';
import 'doc_id.dart';
import 'local_store.dart';

/// The restaurant's daily work (the server: src/server/appRest.ts).
const restPath = '/api/app/restaurant/';

const orderTypeLabel = {'dine_in': 'Dine-in', 'takeaway': 'Takeaway', 'delivery': 'Delivery'};
const restMethods = {'cash': 'Cash', 'card': 'Card', 'bank': 'Bank transfer', 'digital': 'JazzCash / Easypaisa / Raast'};

Future<Map<String, dynamic>> restGet(Api api, String what, [Map<String, String> more = const {}]) => api.get(restPath, {'what': what, ...more});

Future<Map<String, dynamic>> restPost(Api api, String action, Map<String, dynamic> body) => api.post(restPath, {'action': action, ...body});

List<Map<String, dynamic>> maps(Object? x) => ((x ?? const []) as List).cast<Map<String, dynamic>>();

/// A dish or deal chosen on this phone and not yet on MAVIN.pk.
class CartLine {
  CartLine({String? id, this.menuItemId, this.dealId, required this.name, required this.price, this.qty = 1, this.variant, this.modifiers = const [], this.notes = '', this.sent = false})
      : id = id ?? newDocId();

  /// The line's id on MAVIN.pk too, so sending it again adds nothing.
  final String id;
  final String? menuItemId, dealId, variant;
  final String name, notes;
  final double price;
  final List<String> modifiers;
  int qty;

  /// Sent once with no answer: it may already be saved, so it is sent again as it is.
  bool sent;

  double get total => price * qty;

  Map<String, dynamic> toJson() => {
        'id': id, 'menuItemId': ?menuItemId, 'dealId': ?dealId, 'name': name, 'price': price, 'qty': qty,
        'variant': ?variant, 'modifiers': modifiers, 'notes': notes, 'sent': sent,
      };

  /// What the server takes.
  Map<String, dynamic> toInput() => {
        'id': id, 'menuItemId': ?menuItemId, 'dealId': ?dealId, 'qty': qty,
        'variant': ?variant, if (modifiers.isNotEmpty) 'modifiers': modifiers, if (notes.isNotEmpty) 'notes': notes,
      };

  factory CartLine.fromJson(Map<String, dynamic> j) => CartLine(
        id: j['id'] as String,
        menuItemId: j['menuItemId'] as String?,
        dealId: j['dealId'] as String?,
        name: '${j['name']}',
        price: (j['price'] as num).toDouble(),
        qty: (j['qty'] as num).toInt(),
        variant: j['variant'] as String?,
        modifiers: ((j['modifiers'] ?? const []) as List).cast<String>(),
        notes: '${j['notes'] ?? ''}',
        sent: j['sent'] == true,
      );
}

/// Where an order is being taken: a table, an open order, or a new takeaway / delivery.
class OrderPlace {
  const OrderPlace({required this.type, this.tableId, this.tableName, this.orderId});
  final String type;
  final String? tableId, tableName, orderId;

  /// A table keeps one unsent list whether or not its order exists yet.
  String get key => tableId != null ? 'table.$tableId' : orderId != null ? 'order.$orderId' : 'new.$type';

  OrderPlace at(String orderId) => OrderPlace(type: type, tableId: tableId, tableName: tableName, orderId: orderId);
}

/// The unsent dishes of one place, kept on the phone until MAVIN.pk has them.
class Cart {
  Cart(this.store, this.key);
  final LocalStore store;
  final String key;
  final List<CartLine> lines = [];

  /// The id a new takeaway or delivery order will have.
  String orderClientId = newDocId();

  String get _name => 'rest.cart.$key';
  int get count => lines.fold(0, (s, l) => s + l.qty);
  double get total => lines.fold(0.0, (s, l) => s + l.total);

  Future<Cart> load() async {
    final kept = await store.read(_name);
    if (kept != null) {
      orderClientId = '${kept['orderClientId']}';
      lines
        ..clear()
        ..addAll(maps(kept['lines']).map(CartLine.fromJson));
    }
    return this;
  }

  Future<void> save() => lines.isEmpty ? store.delete(_name) : store.write(_name, {'orderClientId': orderClientId, 'lines': [for (final l in lines) l.toJson()]});

  /// Adds one more of the same dish, or a new line. A line already sent once is left alone.
  void add(CartLine line) {
    final same = lines.where((l) => !l.sent && l.menuItemId == line.menuItemId && l.dealId == line.dealId && l.variant == line.variant && l.notes == line.notes && l.modifiers.join('|') == line.modifiers.join('|'));
    if (same.isEmpty) {
      lines.add(line);
    } else {
      same.first.qty += line.qty;
    }
  }

  /// Puts the dishes on the order (creating it if needed). Throws [ApiException];
  /// when the answer is lost the lines stay, marked as perhaps saved.
  Future<Map<String, dynamic>> send(Api api, OrderPlace place, {required bool kitchen}) async {
    final sending = [...lines];
    for (final l in sending) {
      l.sent = true;
    }
    await save();
    try {
      final r = await restPost(api, 'save', {
        'input': {
          'orderId': ?place.orderId,
          if (place.orderId == null) 'order': {'id': orderClientId, 'type': place.type, 'tableId': ?place.tableId},
          'lines': [for (final l in sending) l.toInput()],
          'send': kitchen,
        },
      });
      lines.removeWhere(sending.contains);
      orderClientId = newDocId();
      await save();
      return r;
    } on ApiException catch (e) {
      // A refusal saved nothing: the lines can be changed again.
      final status = e.status;
      if (!e.offline && status != null && status < 500) {
        for (final l in sending) {
          l.sent = false;
        }
        await save();
      }
      rethrow;
    }
  }
}
