import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:webview_flutter/webview_flutter.dart';

/// Brand green used across DengiTree.
const _brandGreen = Color(0xFF34611D);
const _brandBg = Color(0xFFF1F6ED);

/// Live / fallback hosted app.
const _hostedAppUrl = 'https://dengitree.web.app';

/// Local Vite dev server (run `npm run dev` from the repo root).
const _localDevPort = 5173;

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: _brandGreen,
      statusBarIconBrightness: Brightness.light,
      statusBarBrightness: Brightness.dark,
      systemNavigationBarColor: Colors.white,
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
  );
  SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);
  runApp(const DengiTreeApp());
}

String resolveAppUrl() {
  // Release / profile builds always hit hosting.
  if (kReleaseMode) return _hostedAppUrl;

  // Debug: prefer local Vite so you can iterate on the React UI.
  if (Platform.isAndroid) {
    // Android emulator reaches the host machine via 10.0.2.2
    return 'http://10.0.2.2:$_localDevPort';
  }
  // iOS simulator can use localhost
  return 'http://127.0.0.1:$_localDevPort';
}

class DengiTreeApp extends StatelessWidget {
  const DengiTreeApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'DengiTree',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: _brandGreen,
          primary: _brandGreen,
          surface: _brandBg,
        ),
        useMaterial3: true,
        appBarTheme: const AppBarTheme(
          backgroundColor: _brandGreen,
          foregroundColor: Colors.white,
          elevation: 0,
          centerTitle: true,
        ),
      ),
      home: const DengiTreeShell(),
    );
  }
}

class DengiTreeShell extends StatefulWidget {
  const DengiTreeShell({super.key});

  @override
  State<DengiTreeShell> createState() => _DengiTreeShellState();
}

class _DengiTreeShellState extends State<DengiTreeShell> {
  late final WebViewController _controller;
  late final String _startUrl;
  var _loading = true;
  var _progress = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _startUrl = resolveAppUrl();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(_brandBg)
      ..setNavigationDelegate(
        NavigationDelegate(
          onProgress: (progress) {
            if (!mounted) return;
            setState(() => _progress = progress);
          },
          onPageStarted: (_) {
            if (!mounted) return;
            setState(() {
              _loading = true;
              _error = null;
            });
          },
          onPageFinished: (_) {
            if (!mounted) return;
            setState(() => _loading = false);
          },
          onWebResourceError: (error) {
            if (!mounted) return;
            setState(() {
              _loading = false;
              _error = error.description;
            });
          },
        ),
      )
      ..loadRequest(Uri.parse(_startUrl));
  }

  Future<void> _reload({bool useHosted = false}) async {
    setState(() {
      _error = null;
      _loading = true;
    });
    final url = useHosted ? _hostedAppUrl : _startUrl;
    await _controller.loadRequest(Uri.parse(url));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _brandBg,
      body: SafeArea(
        top: true,
        bottom: true,
        child: Stack(
          children: [
            if (_error == null)
              WebViewWidget(controller: _controller)
            else
              _ErrorPane(
                message: _error!,
                localUrl: _startUrl,
                onRetryLocal: () => _reload(),
                onOpenHosted: () => _reload(useHosted: true),
              ),
            if (_loading && _error == null)
              const ColoredBox(
                color: _brandBg,
                child: Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      CircularProgressIndicator(color: _brandGreen),
                      SizedBox(height: 16),
                      Text(
                        'Loading DengiTree…',
                        style: TextStyle(
                          color: _brandGreen,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (_loading && _progress > 0 && _progress < 100)
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                child: LinearProgressIndicator(
                  value: _progress / 100,
                  minHeight: 2,
                  color: _brandGreen,
                  backgroundColor: Colors.transparent,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ErrorPane extends StatelessWidget {
  const _ErrorPane({
    required this.message,
    required this.localUrl,
    required this.onRetryLocal,
    required this.onOpenHosted,
  });

  final String message;
  final String localUrl;
  final VoidCallback onRetryLocal;
  final VoidCallback onOpenHosted;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.wifi_off_rounded, size: 48, color: _brandGreen),
              const SizedBox(height: 16),
              const Text(
                'Could not load DengiTree',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: Color(0xFF1A2B10),
                ),
              ),
              const SizedBox(height: 8),
              Text(
                message,
                textAlign: TextAlign.center,
                style: const TextStyle(color: Color(0xFF4A5840)),
              ),
              const SizedBox(height: 12),
              Text(
                'For local debug, keep Vite running:\n'
                'npm run dev\n\n'
                'Then retry $localUrl',
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 13,
                  color: Color(0xFF5C6456),
                  height: 1.45,
                ),
              ),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: onRetryLocal,
                style: FilledButton.styleFrom(backgroundColor: _brandGreen),
                child: const Text('Retry local'),
              ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: onOpenHosted,
                child: const Text('Open hosted app instead'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
