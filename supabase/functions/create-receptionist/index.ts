import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

interface CreateReceptionistPayload {
  full_name?: string;
  email?: string;
  password?: string;
  phone?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return jsonResponse({ error: 'Missing Supabase environment configuration' }, 500);
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing authorization header' }, 401);
    }

    // Verify caller identity using caller JWT
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user: caller },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !caller) {
      return jsonResponse({ error: 'Unauthorized: invalid or expired session' }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify caller is an active ADMIN
    const { data: callerProfile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', caller.id)
      .single();

    if (profileError || !callerProfile || callerProfile.role !== 'ADMIN' || !callerProfile.is_active) {
      return jsonResponse({ error: 'Forbidden: active Admin role required' }, 403);
    }

    let body: CreateReceptionistPayload;
    try {
      body = (await req.json()) as CreateReceptionistPayload;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const fullName = (body.full_name ?? '').trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    const phone = (body.phone ?? '').trim() || null;

    if (fullName.length < 2) {
      return jsonResponse({ error: 'Full name must be at least 2 characters.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'Valid email address is required.' }, 400);
    }
    if (password.length < 8) {
      return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);
    }

    // Create Auth user with confirmed email
    const { data: createdAuth, error: createAuthError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role: 'RECEPTIONIST',
      },
    });

    if (createAuthError || !createdAuth.user) {
      return jsonResponse(
        { error: createAuthError?.message ?? 'Failed to create receptionist auth account' },
        400,
      );
    }

    const newUserId = createdAuth.user.id;

    // Create Profile row
    const { data: newProfile, error: insertProfileError } = await adminClient
      .from('profiles')
      .insert({
        id: newUserId,
        full_name: fullName,
        email,
        phone,
        role: 'RECEPTIONIST',
        is_active: true,
      })
      .select('*')
      .single();

    if (insertProfileError) {
      // Roll back auth user so orphaned accounts aren't left behind
      await adminClient.auth.admin.deleteUser(newUserId);
      return jsonResponse({ error: insertProfileError.message }, 400);
    }

    // Record immutable audit log
    const { error: auditErr } = await adminClient.from('audit_logs').insert({
      user_id: caller.id,
      user_role: 'ADMIN',
      action: 'USER_CREATED',
      entity_type: 'PROFILE',
      entity_id: newUserId,
      old_values: null,
      new_values: {
        id: newProfile.id,
        full_name: newProfile.full_name,
        email: newProfile.email,
        phone: newProfile.phone,
        role: newProfile.role,
        is_active: newProfile.is_active,
      },
    });
    if (auditErr) {
      console.error('Failed to log USER_CREATED audit event:', auditErr.message);
    }

    return jsonResponse({ profile: newProfile }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ error: message }, 500);
  }
});
