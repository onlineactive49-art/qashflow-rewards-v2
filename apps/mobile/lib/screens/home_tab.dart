import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class HomeTab extends StatelessWidget {
  final AppSession session;
  final VoidCallback onOpenMarket;
  const HomeTab({super.key, required this.session, required this.onOpenMarket});

  String _fmt(int minor) {
    final c = session.activeCurrency;
    return formatUsdMinor(
      minor,
      currencyCode: (c['code'] ?? 'USD').toString(),
      symbolAr: (c['symbolAr'] ?? '\$').toString(),
      symbolLatin: (c['symbolLatin'] ?? 'USD').toString(),
      decimals: (c['decimalPlaces'] as num?)?.toInt() ?? 2,
      ratePerUsd: (c['ratePerUsd'] as num?)?.toDouble() ?? 1.0,
      lang: session.lang,
    );
  }

  void _showNotifications(BuildContext context) {
    final s = AppStrings(session.lang);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  s.tr('الإشعارات', 'Notifications', 'Notifications'),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: AppColors.navy),
                ),
                if (session.unreadNotifications > 0)
                  TextButton(
                    onPressed: () async {
                      await session.api.request('/notifications/read-all', method: 'POST', auth: true);
                      await session.refreshHome();
                      if (ctx.mounted) Navigator.pop(ctx);
                    },
                    child: Text(s.tr('قراءة الكل', 'Tout lire', 'Mark all read')),
                  ),
              ],
            ),
            const Divider(),
            if (session.notifications.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Text(
                  s.tr('لا توجد إشعارات حالياً.', 'Aucune notification.', 'No notifications yet.'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.black54, fontSize: 13),
                ),
              )
            else
              ...session.notifications.take(8).map(
                (n) => ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: Text(
                    (n['title'] ?? '').toString(),
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: AppColors.navy),
                  ),
                  subtitle: Text((n['body'] ?? '').toString(), style: const TextStyle(fontSize: 12)),
                ),
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(session.lang);
    final wallet = session.wallet;
    final kpis = session.kpis;
    final profile = session.profile;
    final txs = List<Map<String, dynamic>>.from(session.homeData?['recentTransactions'] as List? ?? []);
    final recs = List<Map<String, dynamic>>.from(session.homeData?['recommendedProducts'] as List? ?? []);

    return RefreshIndicator(
      onRefresh: session.refreshHome,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Header greeting + Notification bell
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      (profile['fullName'] ?? s.brand).toString(),
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppColors.navy),
                    ),
                    Text(
                      '${session.activeCountryCode} · ${session.activeCurrency['code']} · ${profile['referralCode'] ?? ''}',
                      style: const TextStyle(fontSize: 12, color: Colors.black54),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: () {
                  final code = (profile['referralCode'] ?? '').toString();
                  Clipboard.setData(ClipboardData(text: code));
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(code)));
                },
                icon: const Icon(Icons.copy_rounded, color: AppColors.trustBlue, size: 20),
              ),
              Stack(
                children: [
                  IconButton(
                    onPressed: () => _showNotifications(context),
                    icon: const Icon(Icons.notifications_outlined, color: AppColors.navy),
                  ),
                  if (session.unreadNotifications > 0)
                    Positioned(
                      right: 6,
                      top: 6,
                      child: CircleAvatar(
                        radius: 8,
                        backgroundColor: AppColors.crimson,
                        child: Text(
                          '${session.unreadNotifications}',
                          style: const TextStyle(fontSize: 10, color: Colors.white, fontWeight: FontWeight.bold),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 14),

          // Primary Available Balance Fintech Card
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: AppColors.navy,
              borderRadius: BorderRadius.circular(22),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(s.available, style: const TextStyle(color: AppColors.borderIce, fontSize: 12)),
                const SizedBox(height: 6),
                Text(
                  (wallet['availableDisplayFormatted'] ?? _fmt((wallet['availableMinor'] as num?)?.toInt() ?? 0))
                      .toString(),
                  style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 4),
                Text(
                  '\$${(((wallet['availableMinor'] as num?)?.toInt() ?? 0) / 100).toStringAsFixed(2)} USD',
                  textDirection: TextDirection.ltr,
                  style: TextStyle(color: AppColors.borderIce.withValues(alpha: 0.8), fontSize: 12),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // Remaining 3 Ledger Buckets
          Row(
            children: [
              Expanded(
                child: _MetricTile(
                  label: s.pending,
                  value: (wallet['pendingDisplayFormatted'] ?? _fmt(0)).toString(),
                  color: AppColors.amber,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _MetricTile(
                  label: s.reversed,
                  value: (wallet['reversedDisplayFormatted'] ?? _fmt(0)).toString(),
                  color: AppColors.crimson,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _MetricTile(
                  label: s.points,
                  value: '${(wallet['pointsBalance'] as num?)?.toInt() ?? 0}',
                  color: AppColors.trustBlue,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),

          // Channel Earnings Breakdown
          GridView.count(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisCount: 2,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            childAspectRatio: 2.3,
            children: [
              _MetricTile(
                label: s.tr('أرباح المنتجات', 'Gains Produits', 'Product Earnings'),
                value: _fmt((kpis['productEarningsMinor'] as num?)?.toInt() ?? 0),
                color: AppColors.emerald,
              ),
              _MetricTile(
                label: s.tr('أرباح الخدمات', 'Gains Services', 'Service Earnings'),
                value: _fmt((kpis['serviceEarningsMinor'] as num?)?.toInt() ?? 0),
                color: AppColors.trustBlue,
              ),
              _MetricTile(
                label: s.tr('الطلبات المسجلة', 'Commandes', 'Orders'),
                value: '${(kpis['ordersCount'] as num?)?.toInt() ?? 0}',
                color: AppColors.navy,
              ),
              _MetricTile(
                label: s.tr('أعضاء الفريق', 'Équipe', 'Team Referrals'),
                value: '${(kpis['referralsCount'] as num?)?.toInt() ?? 0}',
                color: AppColors.navy,
              ),
            ],
          ),

          if (recs.isNotEmpty) ...[
            const SizedBox(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    s.tr('منتجات مقترحة للتسويق', 'Produits recommandés', 'Recommended Products'),
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                TextButton(
                  onPressed: onOpenMarket,
                  child: Text(s.tr('عرض الكل', 'Voir tout', 'View All')),
                ),
              ],
            ),
            ...recs.map((p) {
              final title = session.lang == 'ar'
                  ? p['titleAr']
                  : session.lang == 'fr'
                      ? p['titleFr']
                      : p['titleEn'];
              final comm = (p['sellerCommissionMinor'] as num?)?.toInt() ?? 0;
              return Card(
                color: Colors.white,
                elevation: 0,
                margin: const EdgeInsets.only(bottom: 8),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                  side: const BorderSide(color: Color(0xFFE2E8F0)),
                ),
                child: ListTile(
                  onTap: onOpenMarket,
                  title: Text(title.toString(), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                  subtitle: Text(
                    p['productType'] == 'digital' ? 'Digital Asset' : 'Physical COD',
                    style: const TextStyle(fontSize: 11, color: AppColors.trustBlue),
                  ),
                  trailing: Text(
                    '+${_fmt(comm)}',
                    style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.emerald, fontSize: 13),
                  ),
                ),
              );
            }),
          ],

          const SizedBox(height: 16),
          Text(
            s.tr('آخر المعاملات المحاسبية', 'Dernières transactions', 'Recent Ledger Transactions'),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
          ),
          const SizedBox(height: 8),
          if (txs.isEmpty)
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Text(
                s.tr('لا توجد معاملات مسجلة بعد.', 'Aucune transaction.', 'No ledger transactions yet.'),
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.black54, fontSize: 12),
              ),
            )
          else
            ...txs.map((tx) {
              final amt = (tx['amountMinor'] as num?)?.toInt() ?? 0;
              return Card(
                color: Colors.white,
                elevation: 0,
                margin: const EdgeInsets.only(bottom: 6),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                  side: const BorderSide(color: Color(0xFFE2E8F0)),
                ),
                child: ListTile(
                  dense: true,
                  title: Text(
                    (tx['description'] ?? '').toString(),
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                  ),
                  subtitle: Text('${tx['txType']} · ${tx['status']}', style: const TextStyle(fontSize: 11)),
                  trailing: Text(
                    _fmt(amt),
                    style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.trustBlue, fontSize: 12),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }
}

class _MetricTile extends StatelessWidget {
  final String label;
  final String value;
  final Color color;
  const _MetricTile({required this.label, required this.value, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(label, style: const TextStyle(fontSize: 11, color: Colors.black54), maxLines: 1, overflow: TextOverflow.ellipsis),
          const SizedBox(height: 4),
          Text(value, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: color), maxLines: 1, overflow: TextOverflow.ellipsis),
        ],
      ),
    );
  }
}
