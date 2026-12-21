import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class MarketplaceTab extends StatefulWidget {
  final AppSession session;
  const MarketplaceTab({super.key, required this.session});

  @override
  State<MarketplaceTab> createState() => _MarketplaceTabState();
}

class _MarketplaceTabState extends State<MarketplaceTab> with SingleTickerProviderStateMixin {
  late final TabController _tabs;
  List<Map<String, dynamic>> _physical = [];
  List<Map<String, dynamic>> _digital = [];
  List<Map<String, dynamic>> _services = [];
  List<Map<String, dynamic>> _links = [];
  List<Map<String, dynamic>> _orders = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 4, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final cc = widget.session.activeCountryCode;
      final cur = (widget.session.activeCurrency['code'] ?? 'USD').toString();
      final lang = widget.session.lang;
      final res = await Future.wait([
        widget.session.api.request('/catalog/physical?country=$cc&currency=$cur&lang=$lang'),
        widget.session.api.request('/catalog/digital?country=$cc&currency=$cur&lang=$lang'),
        widget.session.api.request('/catalog/services?country=$cc&currency=$cur&lang=$lang'),
        widget.session.api.request('/affiliate/links', auth: true),
        widget.session.api.request('/orders', auth: true),
      ]);
      if (!mounted) return;
      setState(() {
        _physical = List<Map<String, dynamic>>.from(res[0] as List? ?? []);
        _digital = List<Map<String, dynamic>>.from(res[1] as List? ?? []);
        _services = List<Map<String, dynamic>>.from(res[2] as List? ?? []);
        _links = List<Map<String, dynamic>>.from(res[3] as List? ?? []);
        _orders = List<Map<String, dynamic>>.from(res[4] as List? ?? []);
      });
    } catch (_) {
      // keep existing state
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _createLink(String targetType, String targetId) async {
    try {
      final data = await widget.session.api.request(
        '/affiliate/links',
        method: 'POST',
        auth: true,
        body: targetType == 'product'
            ? {'targetType': 'product', 'productId': targetId}
            : {'targetType': 'service', 'serviceId': targetId},
      ) as Map<String, dynamic>;
      final path = (data['storefrontPath'] ?? '').toString();
      await Clipboard.setData(ClipboardData(text: path));
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('${AppStrings(widget.session.lang).tr('تم نسخ رابط البيع:', 'Lien copié :', 'Sales link copied:')} $path')),
      );
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _openCodOrderSheet(Map<String, dynamic> product) async {
    final s = AppStrings(widget.session.lang);
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final cityCtrl = TextEditingController();
    final addrCtrl = TextEditingController();

    final submitted = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(ctx).viewInsets.bottom + 20),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                s.tr('تسجيل طلب عميل (COD)', 'Commande Client COD', 'Submit Customer COD Order'),
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: AppColors.navy),
              ),
              const SizedBox(height: 6),
              Text(
                (product['titleAr'] ?? product['titleEn']).toString(),
                style: const TextStyle(fontSize: 12, color: AppColors.trustBlue, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: nameCtrl,
                decoration: InputDecoration(labelText: s.tr('اسم العميل', 'Nom client', 'Customer Name'), border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: phoneCtrl,
                textDirection: TextDirection.ltr,
                keyboardType: TextInputType.phone,
                decoration: InputDecoration(labelText: s.tr('رقم الهاتف', 'Téléphone', 'Phone'), border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: cityCtrl,
                decoration: InputDecoration(labelText: s.tr('المدينة', 'Ville', 'City'), border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: addrCtrl,
                decoration: InputDecoration(labelText: s.tr('العنوان بالتفصيل', 'Adresse', 'Address'), border: const OutlineInputBorder()),
              ),
              const SizedBox(height: 14),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: AppColors.navy),
                onPressed: () async {
                  try {
                    await widget.session.api.request(
                      '/orders/physical',
                      method: 'POST',
                      auth: true,
                      idempotencyKey: QashFlowApiClient.newIdempotencyKey('mob_cod'),
                      body: {
                        'productId': product['id'],
                        'quantity': 1,
                        'countryCode': widget.session.activeCountryCode,
                        'customerName': nameCtrl.text,
                        'customerPhone': phoneCtrl.text,
                        'customerCity': cityCtrl.text,
                        'customerAddress': addrCtrl.text,
                        'asMarketerForCustomer': true,
                      },
                    );
                    if (ctx.mounted) Navigator.pop(ctx, true);
                  } catch (e) {
                    if (ctx.mounted) {
                      ScaffoldMessenger.of(ctx).showSnackBar(SnackBar(content: Text(e.toString())));
                    }
                  }
                },
                child: Text(s.tr('تأكيد الطلب (COD)', 'Confirmer COD', 'Confirm COD Order')),
              ),
            ],
          ),
        ),
      ),
    );

    nameCtrl.dispose();
    phoneCtrl.dispose();
    cityCtrl.dispose();
    addrCtrl.dispose();

    if (submitted == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(s.tr('تم تسجيل الطلب بنجاح — العمولة تُضاف بعد التسليم', 'Commande COD enregistrée', 'COD order recorded'))),
      );
      await _load();
      await widget.session.refreshHome();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    return Column(
      children: [
        Material(
          color: Colors.white,
          child: TabBar(
            controller: _tabs,
            isScrollable: true,
            labelColor: AppColors.navy,
            indicatorColor: AppColors.trustBlue,
            tabs: [
              Tab(text: s.tr('ملموسة COD', 'Physiques', 'Physical')),
              Tab(text: s.tr('رقمية', 'Numériques', 'Digital')),
              Tab(text: s.tr('الخدمات', 'Services', 'Services')),
              Tab(text: s.tr('روابطي والطلبات', 'Liens & Suivi', 'Links & Orders')),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabs,
                  children: [
                    _buildProductList(_physical, isPhysical: true),
                    _buildProductList(_digital, isPhysical: false),
                    _buildServicesList(),
                    _buildLinksAndOrders(),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildProductList(List<Map<String, dynamic>> items, {required bool isPhysical}) {
    final s = AppStrings(widget.session.lang);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        padding: const EdgeInsets.all(14),
        itemCount: items.length,
        itemBuilder: (ctx, i) {
          final p = items[i];
          final title = widget.session.lang == 'ar'
              ? p['titleAr']
              : widget.session.lang == 'fr'
                  ? p['titleFr']
                  : p['titleEn'];
          return Card(
            color: Colors.white,
            elevation: 0,
            margin: const EdgeInsets.only(bottom: 12),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: const BorderSide(color: Color(0xFFE2E8F0)),
            ),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title.toString(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy)),
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: Text(
                          '${s.tr('السعر:', 'Prix:', 'Price:')} ${p['sellingPriceFormatted'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          '${s.tr('عمولتك:', 'Comm:', 'Earn:')} ${p['sellerCommissionFormatted'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.emerald, fontSize: 13),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(backgroundColor: AppColors.navy),
                          onPressed: () => _createLink('product', p['id'].toString()),
                          icon: const Icon(Icons.link, size: 16),
                          label: Text(
                            s.tr('رابط بيع', 'Lien', 'Sales Link'),
                            style: const TextStyle(fontSize: 12),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                      if (isPhysical) ...[
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: () => _openCodOrderSheet(p),
                            icon: const Icon(Icons.local_shipping_outlined, size: 16),
                            label: Text(
                              s.tr('طلب COD', 'Ordre COD', 'COD Order'),
                              style: const TextStyle(fontSize: 12),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildServicesList() {
    final s = AppStrings(widget.session.lang);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        padding: const EdgeInsets.all(14),
        itemCount: _services.length,
        itemBuilder: (ctx, i) {
          final sv = _services[i];
          final title = widget.session.lang == 'ar' ? sv['titleAr'] : sv['titleEn'];
          return Card(
            color: Colors.white,
            elevation: 0,
            margin: const EdgeInsets.only(bottom: 12),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: const BorderSide(color: Color(0xFFE2E8F0)),
            ),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title.toString(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy)),
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: Text(
                          '${sv['sellingPriceFormatted'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          '${s.tr('عمولتك:', 'Comm:', 'Earn:')} ${sv['affiliateCommissionFormatted'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.emerald),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(backgroundColor: AppColors.trustBlue),
                      onPressed: () => _createLink('service', sv['id'].toString()),
                      icon: const Icon(Icons.link, size: 16),
                      label: Text(s.tr('إنشاء رابط تسويق الخدمة', 'Créer lien service', 'Create Service Link')),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildLinksAndOrders() {
    final s = AppStrings(widget.session.lang);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Text(s.tr('روابط التسويق الخاصة بك', 'Mes liens d’affiliation', 'My Affiliate Links'),
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.navy)),
          const SizedBox(height: 8),
          if (_links.isEmpty)
            Text(s.tr('لا توجد روابط بعد.', 'Aucun lien.', 'No links yet.'), style: const TextStyle(fontSize: 12, color: Colors.black54))
          else
            ..._links.map(
              (l) => Card(
                color: Colors.white,
                elevation: 0,
                child: ListTile(
                  dense: true,
                  title: Text((l['targetTitleAr'] ?? l['targetTitleEn']).toString(), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                  subtitle: Text('${l['storefrontPath']} · ${l['clicksCount']} clicks · ${l['ordersCount']} orders', style: const TextStyle(fontSize: 11)),
                  trailing: IconButton(
                    icon: const Icon(Icons.copy, size: 18),
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: (l['storefrontPath'] ?? '').toString()));
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${l['storefrontPath']}')));
                    },
                  ),
                ),
              ),
            ),
          const SizedBox(height: 16),
          Text(s.tr('تتبع الطلبات والعمولات', 'Suivi Commandes', 'Orders & Shipment Tracking'),
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.navy)),
          const SizedBox(height: 8),
          if (_orders.isEmpty)
            Text(s.tr('لا توجد طلبات مسجلة بعد.', 'Aucune commande.', 'No orders yet.'), style: const TextStyle(fontSize: 12, color: Colors.black54))
          else
            ..._orders.map(
              (o) => Card(
                color: Colors.white,
                elevation: 0,
                child: ListTile(
                  dense: true,
                  title: Text('${o['orderNumber']} · ${o['itemTitle'] ?? o['orderType']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                  subtitle: Text('${o['customerName']} · ${o['orderStatus']} · Comm: ${o['commissionStatus']}', style: const TextStyle(fontSize: 11)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
