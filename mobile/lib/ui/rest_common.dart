import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/api.dart';
import 'theme.dart';

/// Pieces the restaurant screens share.

/// Table states in the website's words; the word is always shown with the colour.
const tableStates = {
  'available': ('Available', Color(0xFF047857)),
  'reserved': ('Reserved', Color(0xFF6D28D9)),
  'occupied': ('Occupied', Color(0xFFB45309)),
  'order_placed': ('Order placed', Color(0xFFC2410C)),
  'preparing': ('Preparing', Color(0xFF0369A1)),
  'ready': ('Ready to serve', Color(0xFF0F766E)),
  'bill_requested': ('Bill requested', Color(0xFFBE123C)),
};

const kitchenStates = {
  'new': ('Not sent', Color(0xFF0369A1)),
  'sent': ('Waiting', Color(0xFFB45309)),
  'preparing': ('Preparing', Color(0xFFC2410C)),
  'ready': ('Ready', Color(0xFF047857)),
  'served': ('Served', Color(0xFF525252)),
  'cancelled': ('Cancelled', Color(0xFFBE123C)),
};

int minutesSince(Object? iso) {
  final at = DateTime.tryParse('${iso ?? ''}');
  return at == null ? 0 : DateTime.now().difference(at).inMinutes.clamp(0, 100000);
}

/// "12 min", "3 h", "2 d": a ticket left open for long stays short.
String waited(int minutes) => minutes < 100 ? '$minutes min' : minutes < 2880 ? '${minutes ~/ 60} h' : '${minutes ~/ 1440} d';

void say(BuildContext context, String text) => ScaffoldMessenger.of(context)
  ..hideCurrentSnackBar()
  ..showSnackBar(SnackBar(content: Text(text)));

/// A question before something that cannot be undone, with the reason typed if [reason].
/// Returns the reason (empty when not asked), or null when the answer was no.
Future<String?> confirmDo(BuildContext context, String title, {String? detail, required String yes, bool reason = false}) =>
    showDialog<String>(context: context, builder: (_) => _Confirm(title: title, detail: detail, yes: yes, reason: reason));

class _Confirm extends StatefulWidget {
  const _Confirm({required this.title, required this.detail, required this.yes, required this.reason});
  final String title, yes;
  final String? detail;
  final bool reason;
  @override
  State<_Confirm> createState() => _ConfirmState();
}

class _ConfirmState extends State<_Confirm> {
  final _reason = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (widget.detail != null) Text(widget.detail!),
          if (widget.reason) TextField(controller: _reason, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: InputDecoration(labelText: 'Reason', errorText: _error)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Back')),
          TextButton(
            style: TextButton.styleFrom(foregroundColor: noStock),
            onPressed: () {
              final text = _reason.text.trim();
              if (widget.reason && text.isEmpty) return setState(() => _error = 'Give the reason.');
              Navigator.pop(context, text);
            },
            child: Text(widget.yes),
          ),
        ],
      );
}

/// Loads a screen's data, keeps showing the last answer while it refreshes, and
/// asks again every [every] while the screen is the one being looked at.
mixin LiveData<T extends StatefulWidget> on State<T> {
  Map<String, dynamic>? data;
  ApiException? failed;
  Timer? _timer;
  bool _loading = false;

  Duration? get every => null;
  Future<Map<String, dynamic>> fetch();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => reload());
    final period = every;
    if (period != null) {
      _timer = Timer.periodic(period, (_) {
        final life = WidgetsBinding.instance.lifecycleState;
        if (!mounted || (life != null && life != AppLifecycleState.resumed)) return;
        if ((ModalRoute.of(context)?.isCurrent ?? true) && Visibility.of(context)) reload();
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> reload() async {
    if (_loading || !mounted) return;
    _loading = true;
    try {
      final r = await fetch();
      if (mounted) {
        setState(() {
          data = r;
          failed = null;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => failed = e);
    } finally {
      _loading = false;
    }
  }
}
