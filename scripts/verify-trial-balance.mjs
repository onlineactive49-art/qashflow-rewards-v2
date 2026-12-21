#!/usr/bin/env node
/**
 * QashFlow Rewards V2.0 — Financial Ledger Integrity & Trial Balance Verifier
 * Run manually or on hourly cron to prove zero accounting drift:
 *   1. Global Trial Balance: SUM(debit) === SUM(credit) across all ledger_entries
 *   2. Per-Transaction Balance: Every transaction_id nets to 0
 *   3. Wallet Materialization Parity: wallets cached balances === live ledger_accounts balances
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '../apps/api/package.json'));
const dotenv = require('dotenv');
const { Client } = require('pg');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const databaseUrl =
  process.env.DATABASE_URL ||
  'postgresql://qashflow:qashflow_dev_password@127.0.0.1:5432/qashflow_v2';

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  const globalRes = await client.query(`
    SELECT
      COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END), 0)::text AS debits,
      COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0)::text AS credits,
      COUNT(*)::int AS entries_count
    FROM ledger_entries
  `);

  const debits = BigInt(globalRes.rows[0].debits);
  const credits = BigInt(globalRes.rows[0].credits);
  const globalDelta = debits - credits;

  const unbalancedTxRes = await client.query(`
    SELECT transaction_id,
      SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE -amount_minor END) AS delta
    FROM ledger_entries
    GROUP BY transaction_id
    HAVING SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE -amount_minor END) <> 0
  `);

  const walletDriftRes = await client.query(`
    SELECT w.user_id,
      w.available_balance_minor,
      COALESCE(la_av.balance_minor, 0) AS ledger_available,
      w.pending_balance_minor,
      COALESCE(la_pe.balance_minor, 0) AS ledger_pending,
      w.points_balance,
      COALESCE(la_pt.balance_minor, 0) AS ledger_points
    FROM wallets w
    LEFT JOIN ledger_accounts la_av
      ON la_av.owner_type = 'user' AND la_av.owner_id = w.user_id AND la_av.bucket = 'available' AND la_av.currency_code = w.currency_code
    LEFT JOIN ledger_accounts la_pe
      ON la_pe.owner_type = 'user' AND la_pe.owner_id = w.user_id AND la_pe.bucket = 'pending' AND la_pe.currency_code = w.currency_code
    LEFT JOIN ledger_accounts la_pt
      ON la_pt.owner_type = 'user' AND la_pt.owner_id = w.user_id AND la_pt.bucket = 'points' AND la_pt.currency_code = w.currency_code
    WHERE w.available_balance_minor <> COALESCE(la_av.balance_minor, 0)
       OR w.pending_balance_minor <> COALESCE(la_pe.balance_minor, 0)
       OR w.points_balance <> COALESCE(la_pt.balance_minor, 0)
  `);

  const accountEntryDriftRes = await client.query(`
    SELECT la.id, la.code, la.balance_minor
    FROM ledger_accounts la
    LEFT JOIN (
      SELECT ledger_account_id,
        SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END) AS debits,
        SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END) AS credits
      FROM ledger_entries
      GROUP BY ledger_account_id
    ) le ON le.ledger_account_id = la.id
    WHERE la.balance_minor <> CASE
      WHEN la.account_type IN ('asset', 'expense') THEN COALESCE(le.debits, 0) - COALESCE(le.credits, 0)
      ELSE COALESCE(le.credits, 0) - COALESCE(le.debits, 0)
    END
  `);

  const report = {
    checkedAt: new Date().toISOString(),
    entriesCount: globalRes.rows[0].entries_count,
    totalDebitsMinor: debits.toString(),
    totalCreditsMinor: credits.toString(),
    globalDeltaMinor: globalDelta.toString(),
    unbalancedTransactions: unbalancedTxRes.rowCount,
    walletMaterializationDrifts: walletDriftRes.rowCount,
    accountEntryReconciliationDrifts: accountEntryDriftRes.rowCount,
    status:
      globalDelta === 0n &&
      unbalancedTxRes.rowCount === 0 &&
      walletDriftRes.rowCount === 0 &&
      accountEntryDriftRes.rowCount === 0
        ? 'PASS'
        : 'FAIL',
  };

  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'PASS') {
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
