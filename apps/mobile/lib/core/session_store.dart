import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'api_client.dart';

const String kDefaultApiBaseUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://10.0.2.2:4000/api/v1',
);

class AppSession extends ChangeNotifier {
  static const _kAccess = 'qf_v2_access';
  static const _kRefresh = 'qf_v2_refresh';
  static const _kLang = 'qf_v2_lang';
  static const _kBaseUrl = 'qf_v2_api_url';
  static const _kDevice = 'qf_v2_device_sig';

  SharedPreferences? _prefs;
  TokenPair? _tokens;
  late QashFlowApiClient api;

  String lang = 'ar';
  String detectedCountry = 'TN';
  bool initialized = false;
  bool loadingHome = false;

  List<Map<String, dynamic>> countries = [];
  List<Map<String, dynamic>> currencies = [];
  Map<String, dynamic>? homeData;
  List<Map<String, dynamic>> notifications = [];
  int unreadNotifications = 0;

  bool get isAuthenticated => _tokens != null && _tokens!.accessToken.isNotEmpty && homeData != null;

  Map<String, dynamic> get profile => (homeData?['profile'] as Map<String, dynamic>?) ?? {};
  Map<String, dynamic> get wallet => (homeData?['wallet'] as Map<String, dynamic>?) ?? {};
  Map<String, dynamic> get kpis => (homeData?['kpis'] as Map<String, dynamic>?) ?? {};
  Map<String, dynamic> get activeCurrency => (profile['currency'] as Map<String, dynamic>?) ?? {
        'code': 'TND',
        'symbolAr': 'د.ت',
        'symbolLatin': 'TND',
        'decimalPlaces': 3,
        'ratePerUsd': 3.12,
      };
  String get activeCountryCode => (profile['countryCode'] ?? detectedCountry).toString();

  Future<void> init({http.Client? httpClient, bool skipRemoteFetch = false}) async {
    _prefs = await SharedPreferences.getInstance();
    lang = _prefs?.getString(_kLang) ?? 'ar';
    final savedBase = _prefs?.getString(_kBaseUrl) ?? kDefaultApiBaseUrl;
    var devSig = _prefs?.getString(_kDevice);
    if (devSig == null || devSig.isEmpty) {
      final r = Random.secure();
      devSig = 'mob_${List.generate(16, (_) => r.nextInt(16).toRadixString(16)).join()}';
      await _prefs?.setString(_kDevice, devSig);
    }

    final acc = _prefs?.getString(_kAccess);
    final ref = _prefs?.getString(_kRefresh);
    if (acc != null && acc.isNotEmpty && ref != null && ref.isNotEmpty) {
      _tokens = TokenPair(accessToken: acc, refreshToken: ref);
    }

    api = QashFlowApiClient(
      baseUrl: savedBase,
      readTokens: () => _tokens,
      writeTokens: _saveTokens,
      deviceSignal: devSig,
      httpClient: httpClient,
    );

    if (!skipRemoteFetch) {
      await loadGeo();
      if (_tokens != null) {
        await refreshHome();
      }
    }

    initialized = true;
    notifyListeners();
  }

  Future<void> _saveTokens(TokenPair? pair) async {
    _tokens = pair;
    if (pair == null) {
      await _prefs?.remove(_kAccess);
      await _prefs?.remove(_kRefresh);
      homeData = null;
    } else {
      await _prefs?.setString(_kAccess, pair.accessToken);
      await _prefs?.setString(_kRefresh, pair.refreshToken);
    }
    notifyListeners();
  }

  Future<void> setLanguage(String nextLang) async {
    lang = nextLang;
    await _prefs?.setString(_kLang, nextLang);
    notifyListeners();
  }

  Future<void> setApiBaseUrl(String nextUrl) async {
    final trimmed = nextUrl.trim();
    if (trimmed.isEmpty) return;
    api.baseUrl = trimmed;
    await _prefs?.setString(_kBaseUrl, trimmed);
    await loadGeo();
    notifyListeners();
  }

  Future<void> loadGeo() async {
    try {
      final results = await Future.wait([
        api.request('/geo/detect'),
        api.request('/geo/countries'),
        api.request('/geo/currencies'),
      ]);
      final det = results[0] as Map<String, dynamic>?;
      final cObj = det?['country'] as Map<String, dynamic>?;
      if (cObj?['code'] != null) detectedCountry = cObj!['code'].toString();
      countries = List<Map<String, dynamic>>.from(results[1] as List? ?? []);
      currencies = List<Map<String, dynamic>>.from(results[2] as List? ?? []);
      notifyListeners();
    } catch (_) {
      // Offline / unreachable endpoint handled gracefully in UI
    }
  }

  Future<void> login({required String email, required String password}) async {
    final data = await api.request(
      '/auth/login',
      method: 'POST',
      body: {'email': email.trim(), 'password': password},
    ) as Map<String, dynamic>;
    await _saveTokens(
      TokenPair(
        accessToken: data['accessToken'].toString(),
        refreshToken: data['refreshToken'].toString(),
      ),
    );
    await refreshHome();
  }

  Future<void> register({
    required String fullName,
    required String email,
    required String password,
    required String countryCode,
    String? referralCode,
  }) async {
    final data = await api.request(
      '/auth/register',
      method: 'POST',
      body: {
        'fullName': fullName.trim(),
        'email': email.trim(),
        'password': password,
        'languageCode': lang,
        'countryCode': countryCode,
        if (referralCode != null && referralCode.trim().isNotEmpty)
          'referralCode': referralCode.trim().toUpperCase(),
      },
    ) as Map<String, dynamic>;
    await _saveTokens(
      TokenPair(
        accessToken: data['accessToken'].toString(),
        refreshToken: data['refreshToken'].toString(),
      ),
    );
    await refreshHome();
  }

  Future<void> refreshHome() async {
    if (_tokens == null) return;
    loadingHome = true;
    notifyListeners();
    try {
      final h = await api.request('/dashboard/home', auth: true) as Map<String, dynamic>;
      homeData = h;
      final profLang = (h['profile'] as Map<String, dynamic>?)?['languageCode']?.toString();
      if (profLang != null && ['ar', 'fr', 'en'].contains(profLang)) {
        lang = profLang;
        await _prefs?.setString(_kLang, lang);
      }
      try {
        final nt = await api.request('/notifications', auth: true) as Map<String, dynamic>;
        unreadNotifications = (nt['unreadCount'] as num?)?.toInt() ?? 0;
        notifications = List<Map<String, dynamic>>.from(nt['items'] as List? ?? []);
      } catch (_) {}
    } catch (_) {
      if (_tokens == null) homeData = null;
    } finally {
      loadingHome = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    final ref = _tokens?.refreshToken;
    if (ref != null && ref.isNotEmpty) {
      await api.request('/auth/logout', method: 'POST', body: {'refreshToken': ref}).catchError((_) {});
    }
    await _saveTokens(null);
  }
}
