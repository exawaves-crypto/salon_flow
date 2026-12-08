/**
 * SalonFlow ERP — Secure Initial Admin Seeding Script
 *
 * Usage:
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
 *   ADMIN_EMAIL=admin@yoursalon.in \
 *   ADMIN_PASSWORD=StrongPassword!123 \
 *   ADMIN_NAME="Salon Owner" \
 *   node scripts/seed-initial-admin.mjs
 *
 * NEVER run this in the browser or expose SUPABASE_SERVICE_ROLE_KEY to Vite.
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || '';
const adminName = (process.env.ADMIN_NAME || 'Salon Admin').trim();

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  process.exit(1);
}

if (!adminEmail || !adminPassword || adminPassword.length < 8) {
  console.error('Error: ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) are required.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  const { data: existingAdmin } = await supabase
    .from('profiles')
    .select('id, email')
    .eq('role', 'ADMIN')
    .limit(1)
    .maybeSingle();

  if (existingAdmin) {
    console.log(`An Admin account already exists (${existingAdmin.email}). Aborting duplicate creation.`);
    process.exit(0);
  }

  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email: adminEmail,
    password: adminPassword,
    email_confirm: true,
    user_metadata: {
      full_name: adminName,
      role: 'ADMIN',
    },
  });

  if (authError || !authData.user) {
    console.error('Failed to create auth user:', authError?.message);
    process.exit(1);
  }

  const { error: profileError } = await supabase.from('profiles').insert({
    id: authData.user.id,
    full_name: adminName,
    email: adminEmail,
    role: 'ADMIN',
    is_active: true,
  });

  if (profileError) {
    await supabase.auth.admin.deleteUser(authData.user.id);
    console.error('Failed to insert admin profile:', profileError.message);
    process.exit(1);
  }

  await supabase.from('audit_logs').insert({
    user_id: authData.user.id,
    user_role: 'ADMIN',
    action: 'INITIAL_ADMIN_CREATED',
    entity_type: 'PROFILE',
    entity_id: authData.user.id,
    new_values: { full_name: adminName, email: adminEmail, role: 'ADMIN' },
  });

  console.log(`Initial Admin created successfully: ${adminEmail} (ID: ${authData.user.id})`);
}

main();
