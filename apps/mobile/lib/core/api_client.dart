import 'dart:convert';
import 'dart:math';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final int statusCode;
  final String code;
  final String message;

  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
  });

  @override
  String toString() => message;
}

class TokenPair {
  final String accessToken;
  final String refreshToken;
  const TokenPair({required this.accessToken, required this.refreshToken});
}

typedef TokenReader = TokenPair? Function();
typedef TokenWriter = Future<void> Function(TokenPair? pair);

/// Unified REST API client for QashFlow Rewards V2 NestJS Backend.
/// - Handles envelope unwrapping ({ success, data, error })
/// - Performs automatic single-flight JWT Refresh Token Rotation on HTTP 401
/// - Attaches non-PII installation device signal & Idempotency-Key headers
class QashFlowApiClient {
  String baseUrl;
  final http.Client _http;
  final TokenReader readTokens;
  final TokenWriter writeTokens;
  final String deviceSignal;

  QashFlowApiClient({
    required this.baseUrl,
    required this.readTokens,
    required this.writeTokens,
    required this.deviceSignal,
    http.Client? httpClient,
  }) : _http = httpClient ?? http.Client();

  static String newIdempotencyKey([String prefix = 'mob']) {
    final r = Random.secure();
    final hex = List.generate(12, (_) => r.nextInt(16).toRadixString(16)).join();
    return '${prefix}_${DateTime.now().millisecondsSinceEpoch}_$hex';
  }

  Uri _uri(String path) {
    final cleanBase = baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl;
    final cleanPath = path.startsWith('/') ? path : '/$path';
    return Uri.parse('$cleanBase$cleanPath');
  }

  Future<dynamic> request(
    String path, {
    String method = 'GET',
    Map<String, dynamic>? body,
    bool auth = false,
    String? idempotencyKey,
  }) async {
    Future<http.Response> send(String? token) {
      final headers = <String, String>{
        'Accept': 'application/json',
        'X-Device-Signal': deviceSignal,
        if (body != null) 'Content-Type': 'application/json',
        if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
        if (idempotencyKey != null && idempotencyKey.isNotEmpty) 'Idempotency-Key': idempotencyKey,
      };
      final uri = _uri(path);
      final encoded = body != null ? jsonEncode(body) : null;

      switch (method.toUpperCase()) {
        case 'POST':
          return _http.post(uri, headers: headers, body: encoded);
        case 'PATCH':
          return _http.patch(uri, headers: headers, body: encoded);
        case 'PUT':
          return _http.put(uri, headers: headers, body: encoded);
        case 'DELETE':
          return _http.delete(uri, headers: headers, body: encoded);
        default:
          return _http.get(uri, headers: headers);
      }
    }

    final current = auth ? readTokens() : null;
    var resp = await send(current?.accessToken);

    // Seamless Refresh Token Rotation on 401 (single-flight: parallel 401s share ONE refresh call,
    // otherwise the second call replays a rotated token and the server revokes the whole session)
    if (auth && resp.statusCode == 401 && current != null && current.refreshToken.isNotEmpty) {
      final latest = readTokens();
      if (latest != null && latest.accessToken != current.accessToken) {
        // Another request already rotated the tokens while this one was in flight
        resp = await send(latest.accessToken);
      } else {
        final refreshed = await _refreshSingleFlight(current.refreshToken);
        if (refreshed != null) {
          resp = await send(refreshed.accessToken);
        }
      }
    }

    Map<String, dynamic> decoded = {};
    if (resp.body.isNotEmpty) {
      try {
        final raw = jsonDecode(resp.body);
        if (raw is Map<String, dynamic>) decoded = raw;
      } catch (_) {
        // Non-JSON response
      }
    }

    if (resp.statusCode < 200 || resp.statusCode >= 300 || decoded['success'] == false) {
      final errObj = decoded['error'] is Map<String, dynamic>
          ? decoded['error'] as Map<String, dynamic>
          : <String, dynamic>{};
      throw ApiException(
        statusCode: resp.statusCode,
        code: (errObj['code'] ?? 'HTTP_${resp.statusCode}').toString(),
        message: (errObj['message'] ?? 'Request failed (HTTP ${resp.statusCode})').toString(),
      );
    }

    return decoded['data'];
  }

  Future<TokenPair?>? _inFlightRefresh;

  Future<TokenPair?> _refreshSingleFlight(String refreshToken) {
    final pending = _inFlightRefresh;
    if (pending != null) return pending;
    final future = () async {
      final refreshed = await _tryRefresh(refreshToken);
      await writeTokens(refreshed);
      return refreshed;
    }();
    _inFlightRefresh = future;
    future.whenComplete(() => _inFlightRefresh = null);
    return future;
  }

  Future<TokenPair?> _tryRefresh(String refreshToken) async {
    try {
      final resp = await _http.post(
        _uri('/auth/refresh'),
        headers: const {'Content-Type': 'application/json', 'Accept': 'application/json'},
        body: jsonEncode({'refreshToken': refreshToken}),
      );
      if (resp.statusCode != 200) return null;
      final map = jsonDecode(resp.body) as Map<String, dynamic>;
      final data = map['data'] as Map<String, dynamic>?;
      final access = data?['accessToken']?.toString() ?? '';
      final refresh = data?['refreshToken']?.toString() ?? '';
      if (access.isEmpty || refresh.isEmpty) return null;
      return TokenPair(accessToken: access, refreshToken: refresh);
    } catch (_) {
      return null;
    }
  }
}
