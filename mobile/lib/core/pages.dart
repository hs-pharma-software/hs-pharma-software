import 'api.dart';
import 'doc_id.dart';
import 'local_store.dart';

/// Pages described by MAVIN.pk and drawn by the app (src/server/appScreens).
const screenPath = '/api/app/screen/';

Future<Map<String, dynamic>> screenGet(Api api, String page, Map<String, String> params) => api.get(screenPath, {...params, 'page': page});

/// One press of an action. A form's values and id are kept until an answer
/// comes, so sending them again changes nothing twice.
class PageSend {
  PageSend(this.store, this.api, this.page, this.op, this.args);
  final LocalStore store;
  final Api api;
  final String page, op;
  final Map<String, dynamic> args;

  late final String name = 'page.${'$page.$op.${args.values.join('.')}'.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_')}';

  /// The values sent with no answer, or null.
  Future<Map<String, dynamic>?> unfinished() async => (await store.read(name))?['values'] as Map<String, dynamic>?;

  /// Throws [ApiException]. When the outcome is unknown the request is kept.
  Future<Map<String, dynamic>> send([Map<String, dynamic> values = const {}]) async {
    final kept = await store.read(name);
    final body = kept ?? {'page': page, 'op': op, 'args': args, 'values': values, 'clientId': newDocId()};
    await store.write(name, body);
    try {
      final r = await api.post(screenPath, body);
      await store.delete(name);
      return r;
    } on ApiException catch (e) {
      final status = e.status;
      if (!e.offline && status != null && status != 401 && status < 500) await store.delete(name);
      rethrow;
    }
  }
}
