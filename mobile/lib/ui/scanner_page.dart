import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../core/dist.dart';
import 'theme.dart';

/// What the form did with a code, shown under the camera.
typedef ScanResult = ({String message, bool found});

/// The barcode formats on goods: retail (EAN, UPC), cartons (ITF, Code 128/39) and pharma packs (Data Matrix, QR).
const scanFormats = [
  BarcodeFormat.ean13, BarcodeFormat.ean8, BarcodeFormat.upcA, BarcodeFormat.upcE, BarcodeFormat.code128,
  BarcodeFormat.code39, BarcodeFormat.itf14, BarcodeFormat.qrCode, BarcodeFormat.dataMatrix,
];

/// The camera stays open for one product after another. A code can be typed
/// when the label will not read or the camera is not allowed.
class ScannerPage extends StatefulWidget {
  const ScannerPage({super.key, required this.onCode, this.camera});
  final Future<ScanResult> Function(String code) onCode;

  /// Replaces the camera in tests.
  final Widget Function(void Function(String code) detected)? camera;

  @override
  State<ScannerPage> createState() => _ScannerPageState();
}

class _ScannerPageState extends State<ScannerPage> {
  final _gate = ScanGate();
  final _typed = TextEditingController();
  late final MobileScannerController? _camera = widget.camera == null ? MobileScannerController(formats: scanFormats) : null;
  ScanResult? _last;
  bool _busy = false;

  @override
  void dispose() {
    _camera?.dispose();
    _typed.dispose();
    super.dispose();
  }

  Future<void> _take(String code) async {
    if (_busy || code.trim().isEmpty) return;
    _busy = true;
    final r = await widget.onCode(code.trim());
    _busy = false;
    HapticFeedback.mediumImpact();
    if (mounted) setState(() => _last = r);
  }

  void _detected(String code) {
    // The gate hears every frame, so a code held in view is not counted again.
    if (_gate.accept(code, DateTime.now())) _take(code);
  }

  void _submitTyped() {
    _take(_typed.text);
    _typed.clear();
  }

  @override
  Widget build(BuildContext context) {
    final camera = widget.camera?.call(_detected) ??
        MobileScanner(
          controller: _camera,
          onDetect: (capture) {
            for (final b in capture.barcodes) {
              if (b.rawValue != null) _detected(b.rawValue!);
            }
          },
          errorBuilder: (context, error) => Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text(
                error.errorCode == MobileScannerErrorCode.permissionDenied
                    ? 'The camera is not allowed. Allow it for MAVIN Business in the phone\'s settings, or type the barcode below.'
                    : 'The camera could not start. Type the barcode below.',
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white),
              ),
            ),
          ),
        );
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(title: const Text('Scan barcode'), actions: [
        if (_camera != null) IconButton(tooltip: 'Torch', icon: const Icon(Icons.flashlight_on_outlined), onPressed: _camera.toggleTorch),
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Done')),
      ]),
      body: SafeArea(
        child: Column(children: [
          Expanded(child: camera),
          Container(
            color: Colors.white,
            padding: const EdgeInsets.all(12),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Semantics(
                liveRegion: true,
                child: Row(children: [
                  Icon(_last == null ? Icons.qr_code_scanner_rounded : (_last!.found ? Icons.check_circle_rounded : Icons.help_outline_rounded),
                      color: _last == null ? muted : (_last!.found ? saleGreen : noStock)),
                  const SizedBox(width: 8),
                  Expanded(child: Text(_last?.message ?? 'Point the camera at the barcode.', maxLines: 3, overflow: TextOverflow.ellipsis)),
                ]),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _typed,
                textInputAction: TextInputAction.done,
                decoration: InputDecoration(
                  hintText: 'Or type the barcode',
                  suffixIcon: IconButton(tooltip: 'Add this barcode', icon: const Icon(Icons.keyboard_return_rounded), onPressed: _submitTyped),
                ),
                onSubmitted: (_) => _submitTyped(),
              ),
            ]),
          ),
        ]),
      ),
    );
  }
}
