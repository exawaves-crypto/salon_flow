import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

interface ManageOwnAccountPayload {
  action?: 'change_own_password' | 'change_own_email';
  current_password?: string;
  new_password?: string;
  confirm_password?: string;
  new_email?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

    const { data: callerProfile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, full_name, email, role, is_active, account_status, requires_admin_reactivation')
      .eq('id', caller.id)
      .single();

    if (
      profileError ||
      !callerProfile ||
      !callerProfile.is_active ||
      callerProfile.requires_admin_reactivation ||
      callerProfile.account_status !== 'ACTIVE'
    ) {
      return jsonResponse({ error: 'Forbidden: active account required' }, 403);
    }

    let body: ManageOwnAccountPayload;
    try {
      body = (await req.json()) as ManageOwnAccountPayload;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const action = body.action;
    if (action !== 'change_own_password' && action !== 'change_own_email') {
      return jsonResponse({ error: 'Invalid action. Use change_own_password or change_own_email.' }, 400);
    }

    const currentPassword = body.current_password ?? '';
    if (!currentPassword) {
      return jsonResponse({ error: 'Current password is required.' }, 400);
    }

    // Verify caller's current password using an isolated auth client without persisting session
    const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const verifyEmail = (caller.email || callerProfile.email || '').trim().toLowerCase();
    const { data: verifyData, error: verifyError } = await verifyClient.auth.signInWithPassword({
      email: verifyEmail,
      password: currentPassword,
    });

    if (verifyError || !verifyData.user || verifyData.user.id !== caller.id) {
      return jsonResponse({ error: 'Current password is incorrect.' }, 400);
    }

    if (action === 'change_own_password') {
      const newPassword = body.new_password ?? '';
      const confirmPassword = body.confirm_password ?? '';

      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400);
      }
      if (newPassword !== confirmPassword) {
        return jsonResponse({ error: 'New password and confirmation do not match.' }, 400);
      }
      if (newPassword === currentPassword) {
        return jsonResponse({ error: 'New password must be different from your current password.' }, 400);
      }

      const { error: updateAuthErr } = await adminClient.auth.admin.updateUserById(caller.id, {
        password: newPassword,
      });

      if (updateAuthErr) {
        return jsonResponse({ error: updateAuthErr.message || 'Failed to update password.' }, 400);
      }

      await adminClient
        .from('profiles')
        .update({ must_change_password: false })
        .eq('id', caller.id);

      await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: callerProfile.role,
        action: 'OWN_PASSWORD_CHANGED',
        entity_type: 'PROFILE',
        entity_id: caller.id,
        metadata: {
          account_email: verifyEmail,
          staff_name: callerProfile.full_name,
          full_name: callerProfile.full_name,
          method: 'IN_APP_SELF_SERVICE',
        },
      });

      return jsonResponse({
        success: true,
        message: 'Password updated successfully.',
      });
    }

    // action === 'change_own_email'
    const newEmail = (body.new_email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail)) {
      return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
    }

    if (newEmail === callerProfile.email.trim().toLowerCase()) {
      return jsonResponse({ error: 'New email must be different from your current email.' }, 400);
    }

    // Check uniqueness across profiles
    const { data: existingProfile } = await adminClient
      .from('profiles')
      .select('id')
      .ilike('email', newEmail)
      .neq('id', caller.id)
      .maybeSingle();

    if (existingProfile) {
      return jsonResponse({ error: 'This email address is already used by another user.' }, 409);
    }

    // Check uniqueness across staff_profiles (excluding record linked to caller)
    const { data: existingStaff } = await adminClient
      .from('staff_profiles')
      .select('id, profile_id')
      .ilike('email', newEmail)
      .maybeSingle();

    if (existingStaff && existingStaff.profile_id !== caller.id) {
      return jsonResponse({ error: 'This email address is already assigned to another staff member.' }, 409);
    }

    // Update Auth email directly with email_confirm: true so no confirmation email is sent
    const { error: updateEmailAuthErr } = await adminClient.auth.admin.updateUserById(caller.id, {
      email: newEmail,
      email_confirm: true,
    });

    if (updateEmailAuthErr) {
      const msg = updateEmailAuthErr.message?.toLowerCase().includes('already')
        ? 'This email address is already registered.'
        : updateEmailAuthErr.message || 'Failed to update email address.';
      return jsonResponse({ error: msg }, 400);
    }

    const oldEmail = callerProfile.email;

    const { error: updateProfileErr } = await adminClient
      .from('profiles')
      .update({ email: newEmail })
      .eq('id', caller.id);

    if (updateProfileErr) {
      // Attempt rollback in auth so records remain consistent
      await adminClient.auth.admin.updateUserById(caller.id, {
        email: oldEmail,
        email_confirm: true,
      });
      return jsonResponse({ error: 'Failed to synchronize profile email.' }, 500);
    }

    await adminClient
      .from('staff_profiles')
      .update({ email: newEmail })
      .eq('profile_id', caller.id);

    await adminClient.from('audit_logs').insert({
      user_id: caller.id,
      user_role: callerProfile.role,
      action: 'OWN_EMAIL_CHANGED',
      entity_type: 'PROFILE',
      entity_id: caller.id,
      old_values: { email: oldEmail },
      new_values: { email: newEmail },
      metadata: {
        staff_name: callerProfile.full_name,
        full_name: callerProfile.full_name,
        email_confirmation_sent: false,
      },
    });

    return jsonResponse({
      success: true,
      email: newEmail,
      message: 'Email address updated directly without email verification links.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ error: message }, 500);
  }
});
