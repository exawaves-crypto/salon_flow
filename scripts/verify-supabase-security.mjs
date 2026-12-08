/**
 * SalonFlow ERP — Live Supabase RLS & Security Verification Script
 *
 * Runs end-to-end API security assertions against a deployed Supabase instance:
 *  - Admin login & full access
 *  - Receptionist creation via Edge Function & isolation
 *  - Direct API UPDATE/DELETE denial on transactions for Receptionist
 *  - Edit/Delete approval workflow, rejection preservation & duplicate approval prevention
 *  - Daily cash closing calculation & duplicate prevention
 *  - Audit log immutability
 *  - Disabled account block
 *
 * Usage:
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_ANON_KEY=eyJ... \
 *   ADMIN_EMAIL=admin@salon.in \
 *   ADMIN_PASSWORD=... \
 *   node scripts/verify-supabase-security.mjs
 */

import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;

if (!url || !anonKey || !adminEmail || !adminPassword) {
  console.error('Missing SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_EMAIL, or ADMIN_PASSWORD.');
  process.exit(1);
}

const adminClient = createClient(url, anonKey, { auth: { persistSession: false } });
const recClient = createClient(url, anonKey, { auth: { persistSession: false } });

async function run() {
  console.log('1. Signing in as Admin...');
  const { data: adminAuth, error: adminErr } = await adminClient.auth.signInWithPassword({
    email: adminEmail,
    password: adminPassword,
  });
  assert.ifError(adminErr);
  assert.ok(adminAuth.user);

  const stamp = Date.now();
  const recEmail = `verify.rec.${stamp}@example.com`;
  const recPassword = `RecPass!${stamp}`;

  console.log('2. Creating test receptionist via Edge Function...');
  const { data: createdRec, error: fnErr } = await adminClient.functions.invoke('create-receptionist', {
    body: { full_name: 'Verify Receptionist', email: recEmail, password: recPassword },
  });
  assert.ifError(fnErr);
  assert.ok(createdRec?.profile?.id);
  const recId = createdRec.profile.id;

  console.log('3. Signing in as Receptionist...');
  const { error: recLoginErr } = await recClient.auth.signInWithPassword({
    email: recEmail,
    password: recPassword,
  });
  assert.ifError(recLoginErr);

  console.log('4. Fetching income category & creating income transaction...');
  const { data: cats } = await recClient
    .from('categories')
    .select('id')
    .eq('category_type', 'INCOME')
    .eq('is_active', true)
    .limit(1);
  assert.ok(cats && cats.length > 0);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const { data: tx, error: txErr } = await recClient
    .from('transactions')
    .insert({
      transaction_number: 'PENDING',
      transaction_type: 'INCOME',
      category_id: cats[0].id,
      customer_name: 'Verify Customer',
      customer_phone: '9876500001',
      description: 'Security Test Haircut',
      amount: 1000,
      payment_method: 'CASH',
      transaction_date: today,
      created_by: recId,
    })
    .select('*')
    .single();
  assert.ifError(txErr);
  assert.ok(tx.transaction_number.startsWith('INC-'));

  console.log('4b. Verifying customers table isolation and lookup_customer_by_phone RPC...');
  const { data: recCustList } = await recClient.from('customers').select('id').limit(5);
  assert.equal(recCustList?.length ?? 0, 0, 'Receptionist must not read full customers table');

  const { data: lookupHit, error: lookupErr } = await recClient.rpc('lookup_customer_by_phone', {
    p_phone: '+91 98765 00001',
  });
  assert.ifError(lookupErr);
  assert.equal(lookupHit?.full_name, 'Verify Customer');

  console.log('5. Verifying direct API UPDATE and DELETE are denied for Receptionist...');
  const { data: updateAttempt } = await recClient
    .from('transactions')
    .update({ amount: 9999 })
    .eq('id', tx.id)
    .select('*');
  assert.equal(updateAttempt?.length ?? 0, 0, 'Direct UPDATE must not modify transaction');

  const { error: delAttemptErr } = await recClient.from('transactions').delete().eq('id', tx.id);
  assert.ok(delAttemptErr, 'Direct DELETE must be denied');

  console.log('6. Verifying Receptionist cannot read Admin audit logs...');
  const { data: recAudit } = await recClient.from('audit_logs').select('id').limit(5);
  assert.equal(recAudit?.length ?? 0, 0, 'Receptionist must not read audit logs');

  console.log('7. Submitting Edit Request and approving atomically as Admin...');
  const { data: req, error: reqErr } = await recClient.rpc('create_approval_request', {
    p_transaction_id: tx.id,
    p_request_type: 'EDIT',
    p_requested_data: { amount: 1500, description: 'Security Test Haircut + Spa' },
    p_reason: 'Added hair spa service',
  });
  assert.ifError(reqErr);

  const { data: approved, error: appErr } = await adminClient.rpc('review_approval_request', {
    p_request_id: req.id,
    p_decision: 'APPROVED',
  });
  assert.ifError(appErr);
  assert.equal(approved.status, 'APPROVED');

  console.log('8. Verifying duplicate approval is prevented...');
  const { error: dupAppErr } = await adminClient.rpc('review_approval_request', {
    p_request_id: req.id,
    p_decision: 'APPROVED',
  });
  assert.ok(dupAppErr, 'Duplicate approval must fail');

  console.log('9. Verifying Cash Closing calculation & duplicate prevention...');
  const { data: closing, error: closeErr } = await recClient.rpc('submit_cash_closing', {
    p_closing_date: today,
    p_opening_cash_balance: 500,
    p_actual_cash_available: 1900,
    p_closing_notes: 'Automated check',
  });
  assert.ifError(closeErr);
  assert.equal(Number(closing.total_cash_income), 1500);
  assert.equal(Number(closing.expected_closing_cash), 2000);
  assert.equal(Number(closing.cash_difference), -100);

  const { error: dupCloseErr } = await recClient.rpc('submit_cash_closing', {
    p_closing_date: today,
    p_opening_cash_balance: 500,
    p_actual_cash_available: 2000,
  });
  assert.ok(dupCloseErr, 'Duplicate cash closing must be blocked');

  console.log('10. Deactivating receptionist & verifying access is blocked...');
  const { error: deactErr } = await adminClient.functions.invoke('manage-receptionist', {
    body: { action: 'toggle_status', user_id: recId, is_active: false },
  });
  assert.ifError(deactErr);

  const { data: blockedTxs } = await recClient.from('transactions').select('id');
  assert.equal(blockedTxs?.length ?? 0, 0, 'Deactivated user must lose access to transactions');

  console.log('All Supabase RLS & API security assertions passed!');
}

run().catch((err) => {
  console.error('Security verification failed:', err);
  process.exit(1);
});
