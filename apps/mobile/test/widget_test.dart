import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:qashflow_mobile/core/api_client.dart';
import 'package:qashflow_mobile/core/i18n.dart';
import 'package:qashflow_mobile/core/session_store.dart';
import 'package:qashflow_mobile/main.dart';

http.Response _jsonOk(dynamic data, {int status = 200}) {
  return http.Response(
    jsonEncode({'success': true, 'data': data}),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
}

MockClient _buildV2MockBackend({
  required List<String> recordedPaths,
}) {
  return MockClient((request) async {
    final path = request.url.path;
    recordedPaths.add('${request.method} $path');

    if (path.endsWith('/geo/detect')) {
      return _jsonOk({
        'country': {'code': 'TN', 'nameAr': 'تونس', 'nameFr': 'Tunisie', 'nameEn': 'Tunisia', 'defaultCurrencyCode': 'TND'},
        'currency': {'code': 'TND', 'symbolAr': 'د.ت', 'symbolLatin': 'TND', 'decimalPlaces': 3, 'ratePerUsd': 3.12},
      });
    }
    if (path.endsWith('/geo/countries')) {
      return _jsonOk([
        {'code': 'TN', 'nameAr': 'تونس', 'nameFr': 'Tunisie', 'nameEn': 'Tunisia', 'defaultCurrencyCode': 'TND'},
        {'code': 'SA', 'nameAr': 'السعودية', 'nameFr': 'Arabie saoudite', 'nameEn': 'Saudi Arabia', 'defaultCurrencyCode': 'SAR'},
      ]);
    }
    if (path.endsWith('/geo/currencies')) {
      return _jsonOk([
        {'code': 'TND', 'nameAr': 'الدينار التونسي', 'nameEn': 'Tunisian Dinar', 'symbolAr': 'د.ت', 'symbolLatin': 'TND', 'decimalPlaces': 3, 'ratePerUsd': 3.12},
        {'code': 'SAR', 'nameAr': 'الريال السعودي', 'nameEn': 'Saudi Riyal', 'symbolAr': 'ر.س', 'symbolLatin': 'SAR', 'decimalPlaces': 2, 'ratePerUsd': 3.75},
        {'code': 'USD', 'nameAr': 'الدولار الأمريكي', 'nameEn': 'US Dollar', 'symbolAr': '\$', 'symbolLatin': 'USD', 'decimalPlaces': 2, 'ratePerUsd': 1.0},
      ]);
    }
    if (path.endsWith('/dashboard/home')) {
      return _jsonOk({
        'profile': {
          'fullName': 'أمينة التونسية',
          'email': 'amina@qashflow.tn',
          'countryCode': 'TN',
          'preferredCurrencyCode': 'TND',
          'languageCode': 'ar',
          'referralCode': 'QFTN2026',
          'currency': {'code': 'TND', 'symbolAr': 'د.ت', 'symbolLatin': 'TND', 'decimalPlaces': 3, 'ratePerUsd': 3.12},
        },
        'wallet': {
          'availableMinor': 2500,
          'availableDisplayFormatted': '78.000 د.ت',
          'pendingMinor': 1000,
          'pendingDisplayFormatted': '31.200 د.ت',
          'reversedMinor': 0,
          'reversedDisplayFormatted': '0.000 د.ت',
          'pointsBalance': 140,
        },
        'kpis': {
          'productEarningsMinor': 2200,
          'serviceEarningsMinor': 300,
          'cpaEarningsMinor': 0,
          'ordersCount': 6,
          'referralsCount': 4,
        },
        'recommendedProducts': [
          {
            'id': 'prod-1',
            'titleAr': 'سماعة بلوتوث احترافية',
            'titleFr': 'Écouteurs Bluetooth Pro',
            'titleEn': 'Pro Bluetooth Earbuds',
            'productType': 'physical',
            'sellerCommissionMinor': 650,
          },
        ],
        'recentTransactions': [
          {
            'id': 'tx-1',
            'txType': 'commission_clear',
            'status': 'completed',
            'amountMinor': 650,
            'description': 'عمولة تسليم طلب COD #QF-1001',
          },
        ],
      });
    }
    if (path.endsWith('/notifications')) {
      return _jsonOk({
        'unreadCount': 1,
        'items': [
          {'id': 'n-1', 'title': 'تمت الموافقة على عمولتك', 'body': 'تم تحويل عمولة الطلب #QF-1001 للرصيد المتاح.'},
        ],
      });
    }
    if (path.endsWith('/catalog/physical')) {
      return _jsonOk([
        {
          'id': 'prod-1',
          'titleAr': 'سماعة بلوتوث احترافية',
          'titleFr': 'Écouteurs Bluetooth Pro',
          'titleEn': 'Pro Bluetooth Earbuds',
          'sellingPriceFormatted': '140.400 د.ت',
          'sellerCommissionFormatted': '20.280 د.ت',
        },
      ]);
    }
    if (path.endsWith('/catalog/digital')) {
      return _jsonOk([
        {
          'id': 'dig-1',
          'titleAr': 'دليل التجارة الإلكترونية الشامل',
          'titleFr': 'Guide E-Commerce Complet',
          'titleEn': 'Complete E-Commerce Guide',
          'sellingPriceFormatted': '46.800 د.ت',
          'sellerCommissionFormatted': '14.040 د.ت',
        },
      ]);
    }
    if (path.endsWith('/catalog/services')) {
      return _jsonOk([
        {
          'id': 'srv-1',
          'titleAr': 'تصميم هوية بصرية كاملة',
          'titleEn': 'Complete Brand Identity Design',
          'sellingPriceFormatted': '249.600 د.ت',
          'affiliateCommissionFormatted': '37.440 د.ت',
        },
      ]);
    }
    if (path.endsWith('/affiliate/links')) {
      return _jsonOk([
        {
          'id': 'lnk-1',
          'targetTitleAr': 'سماعة بلوتوث احترافية',
          'targetTitleEn': 'Pro Bluetooth Earbuds',
          'storefrontPath': '/s/QFTN2026/pro-earbuds',
          'clicksCount': 32,
          'ordersCount': 4,
        },
      ]);
    }
    if (path.endsWith('/orders')) {
      return _jsonOk([
        {
          'id': 'ord-1',
          'orderNumber': 'QF-1001',
          'itemTitle': 'سماعة بلوتوث احترافية',
          'orderType': 'physical',
          'customerName': 'يوسف بن علي',
          'orderStatus': 'delivered',
          'commissionStatus': 'cleared',
        },
      ]);
    }
    if (path.endsWith('/referrals/summary')) {
      return _jsonOk({
        'referralCode': 'QFTN2026',
        'levels': [
          {'level': 1, 'ratePct': 10, 'membersCount': 3},
          {'level': 2, 'ratePct': 5, 'membersCount': 1},
          {'level': 3, 'ratePct': 2, 'membersCount': 0},
        ],
      });
    }
    if (path.endsWith('/referrals/tree')) {
      return _jsonOk({
        'level1': [
          {'displayName': 'مريم المسوّقة', 'countryCode': 'TN', 'verifiedSalesCount': 5},
        ],
        'level2': [],
        'level3': [],
      });
    }
    if (path.endsWith('/cpa/offers')) {
      return _jsonOk({
        'cpaEnabledInCountry': true,
        'offers': [
          {
            'id': 'cpa-1',
            'titleAr': 'تثبيت وتجربة تطبيق مالي',
            'titleEn': 'Install & Try Fintech App',
            'networkName': 'CPAGrip Verified',
            'holdDays': 7,
            'userRewardFormatted': '3.120 د.ت',
          },
        ],
      });
    }
    if (path.endsWith('/payouts/providers')) {
      return _jsonOk({
        'providers': [
          {
            'id': 'prov-d17',
            'displayNameAr': 'بريد تونس D17 (تونس)',
            'displayNameFr': 'La Poste D17 (Tunisie)',
            'displayNameEn': 'D17 Tunisia Post',
          },
          {
            'id': 'prov-flouci',
            'displayNameAr': 'فلوسي Flouci (تونس)',
            'displayNameFr': 'Flouci Wallet (Tunisie)',
            'displayNameEn': 'Flouci Tunisia',
          },
        ],
      });
    }
    if (path.endsWith('/payouts')) {
      return _jsonOk([
        {
          'id': 'wd-1',
          'providerNameAr': 'بريد تونس D17 (تونس)',
          'providerNameEn': 'D17 Tunisia Post',
          'destinationMasked': '22***890',
          'status': 'paid',
          'netPayoutMinor': 1950,
        },
      ]);
    }
    if (path.endsWith('/support/tickets')) {
      return _jsonOk([
        {
          'id': 'tk-1',
          'ticketNumber': 'SUP-2026-01',
          'subject': 'استفسار حول تحويل D17',
          'status': 'answered',
          'adminReply': 'تم تحويل المبلغ بنجاح.',
        },
      ]);
    }

    return _jsonOk({});
  });
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Phase 6 — QashFlow V2 Flutter Client Unit & Widget Verification', () {
    test('1. QashFlowApiClient performs seamless 401 Refresh Token Rotation and retries with new JWT', () async {
      TokenPair? stored = const TokenPair(accessToken: 'expired_access', refreshToken: 'valid_refresh_1');
      int protectedAttempts = 0;
      int refreshCalls = 0;

      final mockHttp = MockClient((request) async {
        if (request.url.path.endsWith('/auth/refresh')) {
          refreshCalls++;
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          expect(body['refreshToken'], 'valid_refresh_1');
          return _jsonOk({
            'accessToken': 'fresh_access_2',
            'refreshToken': 'rotated_refresh_2',
          });
        }
        if (request.url.path.endsWith('/dashboard/home')) {
          protectedAttempts++;
          expect(request.headers['X-Device-Signal'], 'mob_test_device');
          if (request.headers['Authorization'] == 'Bearer expired_access') {
            return http.Response(
              jsonEncode({'success': false, 'error': {'code': 'TOKEN_EXPIRED', 'message': 'Expired'}}),
              401,
              headers: {'content-type': 'application/json'},
            );
          }
          expect(request.headers['Authorization'], 'Bearer fresh_access_2');
          return _jsonOk({'wallet': {'availableMinor': 5000}});
        }
        return http.Response('Not Found', 404);
      });

      final client = QashFlowApiClient(
        baseUrl: 'https://api.qashflow.app/api/v1',
        readTokens: () => stored,
        writeTokens: (pair) async => stored = pair,
        deviceSignal: 'mob_test_device',
        httpClient: mockHttp,
      );

      final result = await client.request('/dashboard/home', auth: true) as Map<String, dynamic>;
      expect(refreshCalls, 1);
      expect(protectedAttempts, 2);
      expect(stored?.accessToken, 'fresh_access_2');
      expect(stored?.refreshToken, 'rotated_refresh_2');
      expect((result['wallet'] as Map<String, dynamic>)['availableMinor'], 5000);
    });

    test('2. Multi-currency formatter formats TND (3 decimals, RTL) and SAR/USD accurately without Google Maps', () {
      final tndAr = formatUsdMinor(
        1000, // $10.00 USD
        currencyCode: 'TND',
        symbolAr: 'د.ت',
        symbolLatin: 'TND',
        decimals: 3,
        ratePerUsd: 3.12,
        lang: 'ar',
      );
      expect(tndAr, '31.200 د.ت');

      final sarEn = formatUsdMinor(
        1000,
        currencyCode: 'SAR',
        symbolAr: 'ر.س',
        symbolLatin: 'SAR',
        decimals: 2,
        ratePerUsd: 3.75,
        lang: 'en',
      );
      expect(sarEn, 'SAR 37.50');
    });

    testWidgets('3. AuthScreen boots in Arabic RTL by default and toggles cleanly to French LTR & English LTR', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final recorded = <String>[];
      final session = AppSession();
      await session.init(httpClient: _buildV2MockBackend(recordedPaths: recorded));

      await tester.pumpWidget(QashFlowApp(session: session));
      await tester.pumpAndSettle();

      // Default Arabic RTL verification
      final dirAr = tester.widget<Directionality>(find.byType(Directionality).first);
      expect(dirAr.textDirection, TextDirection.rtl);
      expect(find.text('منصة التجارة بالعمولة والمكافآت'), findsOneWidget);
      expect(find.text('AR'), findsOneWidget);

      // Switch AR -> FR (LTR)
      await tester.tap(find.text('AR'));
      await tester.pumpAndSettle();
      final dirFr = tester.widget<Directionality>(find.byType(Directionality).first);
      expect(dirFr.textDirection, TextDirection.ltr);
      expect(find.text('E-Commerce & Affiliation'), findsOneWidget);
      expect(find.text('FR'), findsOneWidget);

      // Switch FR -> EN (LTR)
      await tester.tap(find.text('FR'));
      await tester.pumpAndSettle();
      final dirEn = tester.widget<Directionality>(find.byType(Directionality).first);
      expect(dirEn.textDirection, TextDirection.ltr);
      expect(find.text('Social Commerce & Affiliate Platform'), findsOneWidget);
    });

    testWidgets('4. Authenticated MainShell renders all 5 core modules from unified V2 API with zero layout overflow', (tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      SharedPreferences.setMockInitialValues({
        'qf_v2_access': 'valid_access_token',
        'qf_v2_refresh': 'valid_refresh_token',
        'qf_v2_lang': 'ar',
      });
      final recorded = <String>[];
      final session = AppSession();
      await session.init(httpClient: _buildV2MockBackend(recordedPaths: recorded));

      await tester.pumpWidget(QashFlowApp(session: session));
      await tester.pumpAndSettle();

      // Tab 1: Home (4 ledger buckets + recommended products + recent ledger tx)
      expect(find.text('أمينة التونسية'), findsOneWidget);
      expect(find.text('78.000 د.ت'), findsOneWidget);
      expect(find.text('31.200 د.ت'), findsOneWidget);
      expect(find.text('سماعة بلوتوث احترافية'), findsOneWidget);

      // Tab 2: Marketplace (Physical COD + Digital + Services + Links & Orders)
      await tester.tap(find.text('المتجر'));
      await tester.pumpAndSettle();
      expect(find.text('سماعة بلوتوث احترافية'), findsOneWidget);
      expect(find.text('طلب COD'), findsOneWidget);

      // Tab 3: Team (3 Levels) & CPA Offerwall
      await tester.tap(find.text('الفريق وCPA'));
      await tester.pumpAndSettle();
      expect(find.textContaining('L1 (10%)'), findsOneWidget);
      expect(find.textContaining('L2 (5%)'), findsOneWidget);
      expect(find.textContaining('L3 (2%)'), findsOneWidget);
      expect(find.text('مريم المسوّقة'), findsOneWidget);

      // Switch inner tab to CPA Offerwall
      await tester.tap(find.text('مهام CPA'));
      await tester.pumpAndSettle();
      expect(find.text('تثبيت وتجربة تطبيق مالي'), findsOneWidget);

      // Tab 4: Wallet & Country-Based Payouts (Tunisia D17 / Flouci)
      await tester.tap(find.text('المحفظة'));
      await tester.pumpAndSettle();
      expect(find.text('طلب سحب جديد حسب بلدك'), findsOneWidget);
      expect(find.text('بريد تونس D17 (تونس)'), findsWidgets);
      expect(find.textContaining('22***890'), findsOneWidget);

      // Tab 5: Profile, Country/Currency & Support Center
      await tester.tap(find.text('حسابي'));
      await tester.pumpAndSettle();
      expect(find.text('الملف الشخصي والعملة واللغة'), findsOneWidget);
      expect(find.text('مركز الدعم الفني'), findsOneWidget);
      expect(find.textContaining('SUP-2026-01'), findsOneWidget);

      // Verify all key V2 API contracts were exercised
      expect(recorded.any((p) => p.contains('/dashboard/home')), isTrue);
      expect(recorded.any((p) => p.contains('/catalog/physical')), isTrue);
      expect(recorded.any((p) => p.contains('/referrals/summary')), isTrue);
      expect(recorded.any((p) => p.contains('/cpa/offers')), isTrue);
      expect(recorded.any((p) => p.contains('/payouts/providers')), isTrue);
      expect(recorded.any((p) => p.contains('/support/tickets')), isTrue);
    });
  });
}
