import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/i18n.dart';
import '../core/session_store.dart';

class WalletTab extends StatefulWidget {
  final AppSession session;
  const WalletTab({super.key, required this.session});

  @override
  State<WalletTab> createState() => _WalletTabState();
}

class _WalletTabState extends State<WalletTab> {
  List<Map<String, dynamic>> _providers = [];
  List<Map<String, dynamic>> _payouts = [];
  String? _selectedProviderId;
  final _amountCtrl = TextEditingController(text: '20');
  final _destCtrl = TextEditingController();
  bool _loading = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _amountCtrl.dispose();
    _destCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await Future.wait([
        widget.session.api.request('/payouts/providers', auth: true),
        widget.session.api.request('/payouts', auth: true),
      ]);
      if (!mounted) return;
      final pMap = res[0] as Map<String, dynamic>? ?? {};
      final provs = List<Map<String, dynamic>>.from(pMap['providers'] as List? ?? []);
      setState(() {
        _providers = provs;
        _payouts = List<Map<String, dynamic>>.from(res[1] as List? ?? []);
        if (_selectedProviderId == null && provs.isNotEmpty) {
          _selectedProviderId = provs.first['id'].toString();
        }
      });
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _requestPayout() async {
    if (_selectedProviderId == null) return;
    setState(() => _submitting = true);
    try {
      final amtMinor = ((double.tryParse(_amountCtrl.text) ?? 0) * 100).round();
      await widget.session.api.request(
        '/payouts/request',
        method: 'POST',
        auth: true,
        idempotencyKey: QashFlowApiClient.newIdempotencyKey('mob_wd'),
        body: {
          'paymentProviderId': _selectedProviderId,
          'amountMinor': amtMinor,
          'destination': _destCtrl.text.trim(),
        },
      );
      _destCtrl.clear();
      await _load();
      await widget.session.refreshHome();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppStrings(widget.session.lang).tr(
              'تم تسجيل طلب السحب وحجز الرصيد في الدفتر المزدوج',
              'Demande de retrait enregistrée',
              'Withdrawal request submitted & held in ledger',
            ),
          ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings(widget.session.lang);
    final wallet = widget.session.wallet;

    if (_loading) return const Center(child: CircularProgressIndicator());

    return RefreshIndicator(
      onRefresh: () async {
        await widget.session.refreshHome();
        await _load();
      },
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(color: AppColors.navy, borderRadius: BorderRadius.circular(20)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(s.available, style: const TextStyle(color: AppColors.borderIce, fontSize: 12)),
                const SizedBox(height: 6),
                Text(
                  (wallet['availableDisplayFormatted'] ?? '0').toString(),
                  style: const TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 4),
                Text(
                  '${s.pending}: ${wallet['pendingDisplayFormatted'] ?? '0'}',
                  style: const TextStyle(color: Color(0xFFFDE68A), fontSize: 12, fontWeight: FontWeight.bold),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Card(
            color: Colors.white,
            elevation: 0,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
              side: const BorderSide(color: Color(0xFFE2E8F0)),
            ),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    s.tr('طلب سحب جديد حسب بلدك', 'Nouvelle demande de retrait', 'Request Withdrawal'),
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
                  ),
                  const SizedBox(height: 12),
                  if (_providers.isNotEmpty)
                    DropdownButtonFormField<String>(
                      key: ValueKey('prov_${widget.session.lang}_$_selectedProviderId'),
                      isExpanded: true,
                      initialValue: _providers.any((p) => p['id'] == _selectedProviderId)
                          ? _selectedProviderId
                          : _providers.first['id'].toString(),
                      decoration: InputDecoration(
                        labelText: s.tr('وسيلة السحب', 'Méthode', 'Payout Provider'),
                        border: const OutlineInputBorder(),
                      ),
                      items: _providers.map((p) {
                        final label = widget.session.lang == 'ar'
                            ? p['displayNameAr']
                            : widget.session.lang == 'fr'
                                ? p['displayNameFr']
                                : p['displayNameEn'];
                        return DropdownMenuItem<String>(
                          value: p['id'].toString(),
                          child: Text(label.toString(), overflow: TextOverflow.ellipsis),
                        );
                      }).toList(),
                      onChanged: (v) => setState(() => _selectedProviderId = v),
                    ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _amountCtrl,
                    textDirection: TextDirection.ltr,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(
                      labelText: s.tr('المبلغ (USD الأساسي)', 'Montant (USD)', 'Amount (USD Base)'),
                      border: const OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _destCtrl,
                    textDirection: TextDirection.ltr,
                    decoration: InputDecoration(
                      labelText: s.tr('وجهة التحويل (D17 / Flouci / RIB / IBAN)', 'Compte / IBAN', 'Destination'),
                      border: const OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 14),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.trustBlue,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    onPressed: _submitting ? null : _requestPayout,
                    child: _submitting
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : Text(s.tr('تأكيد طلب السحب', 'Confirmer le retrait', 'Submit Withdrawal')),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            s.tr('سجل السحوبات', 'Historique retraits', 'Withdrawal History'),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.navy),
          ),
          const SizedBox(height: 8),
          if (_payouts.isEmpty)
            Text(
              s.tr('لا توجد طلبات سحب بعد.', 'Aucun retrait.', 'No withdrawals yet.'),
              style: const TextStyle(fontSize: 12, color: Colors.black54),
            )
          else
            ..._payouts.map(
              (p) => Card(
                color: Colors.white,
                elevation: 0,
                child: ListTile(
                  dense: true,
                  title: Text(
                    (widget.session.lang == 'ar' ? p['providerNameAr'] : p['providerNameEn']).toString(),
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                  ),
                  subtitle: Text('${p['destinationMasked']} · ${p['status']}', style: const TextStyle(fontSize: 11)),
                  trailing: Text(
                    '\$${(((p['netPayoutMinor'] as num?)?.toInt() ?? 0) / 100).toStringAsFixed(2)}',
                    style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.navy),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
