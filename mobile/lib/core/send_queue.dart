import 'api.dart';
import 'local_store.dart';

/// A document typed on this phone and not yet confirmed by MAVIN.pk.
abstract interface class Sendable {
  /// Made on the phone: sending it again can never post it twice.
  String get clientId;
  Map<String, dynamic> toJson();

  /// The body for /api/app/dist.
  Map<String, dynamic> get request;
}

/// pending: not yet confirmed by MAVIN.pk. failed / conflict: refused, nothing was saved there. synced: posted.
enum SendState { pending, failed, conflict, synced }

class Queued<D extends Sendable> {
  Queued({required this.draft, required this.at, this.state = SendState.pending, this.error, this.docNo, this.total, this.docId, this.note});
  final D draft;
  final DateTime at;
  SendState state;
  String? error;
  int? docNo;
  double? total;
  String? docId;

  /// Saved there, but something is left to do (a booking kept as a draft).
  String? note;

  Map<String, dynamic> toJson() =>
      {'draft': draft.toJson(), 'at': at.toIso8601String(), 'state': state.name, 'error': error, 'docNo': docNo, 'total': total, 'docId': docId, 'note': note};
}

/// Documents waiting on this phone, sent in the order they were saved.
class SendQueue<D extends Sendable> {
  SendQueue(this.store, this.api, this.name, this.read);
  final LocalStore store;
  final Api api;
  final String name;
  final D Function(Map<String, dynamic>) read;
  Future<List<Queued<D>>>? _loaded;
  Future<void>? _sending;

  static const _keepSynced = 20;

  Queued<D> _kept(Map<String, dynamic> j) => Queued<D>(
        draft: read(j['draft'] as Map<String, dynamic>),
        at: DateTime.tryParse('${j['at']}') ?? DateTime.now(),
        state: SendState.values.asNameMap()['${j['state']}'] ?? SendState.pending,
        error: j['error'] as String?,
        docNo: (j['docNo'] as num?)?.toInt(),
        total: (j['total'] as num?)?.toDouble(),
        docId: j['docId'] as String?,
        note: j['note'] as String?,
      );

  Future<List<Queued<D>>> items() => _loaded ??= store.read(name).then((kept) => [
        for (final x in (kept?['items'] as List? ?? const [])) _kept(x as Map<String, dynamic>),
      ]);

  Future<void> _save() async => store.write(name, {'items': [for (final x in await items()) x.toJson()]});

  Future<Queued<D>> add(D draft) async {
    final all = await items();
    all.removeWhere((x) => x.draft.clientId == draft.clientId);
    final q = Queued<D>(draft: read(draft.toJson()), at: DateTime.now());
    all.add(q);
    await _save();
    return q;
  }

  Future<void> remove(Queued<D> q) async {
    (await items()).remove(q);
    await _save();
  }

  Future<void> retry(Queued<D> q) async {
    q.state = SendState.pending;
    q.error = null;
    await _save();
    await send();
  }

  /// Sends what is pending. Only one run at a time.
  Future<void> send() => _sending ??= _send().whenComplete(() => _sending = null);

  Future<void> _send() async {
    final all = await items();
    for (final q in [...all]) {
      if (q.state != SendState.pending) continue;
      try {
        final r = await api.post('/api/app/dist/', q.draft.request);
        q.state = SendState.synced;
        q.docNo = (r['no'] as num?)?.toInt();
        q.total = (r['total'] as num?)?.toDouble();
        q.docId = r['id'] as String?;
        q.note = r['submitError'] as String?;
        q.error = null;
      } on ApiException catch (e) {
        // No answer, a server fault or an ended session: it may or may not have arrived, so it stays pending.
        final status = e.status;
        if (e.offline || status == null || status == 401 || status >= 500) {
          q.error = e.message;
          await _save();
          return;
        }
        q.state = status == 409 ? SendState.conflict : SendState.failed;
        q.error = e.message;
      }
      await _save();
    }
    final done = all.where((x) => x.state == SendState.synced).toList();
    if (done.length > _keepSynced) {
      for (final x in done.take(done.length - _keepSynced)) {
        all.remove(x);
      }
      await _save();
    }
  }
}
